//! Artifact transfer and path-escape hardening for deployment outputs.

use super::*;

/// Reject symlinks that would resolve outside `root` after an artifact is
/// extracted or copied. Protects static output, remote artifacts, and
/// KERN bundles from path escape through links (including dangling ones).
pub(super) async fn sanitize_tree_links(root: &std::path::Path) -> anyhow::Result<()> {
    let root = root.to_path_buf();
    tokio::task::spawn_blocking(move || sanitize_tree_links_blocking(&root)).await??;
    Ok(())
}

pub(super) fn sanitize_tree_links_blocking(root: &std::path::Path) -> anyhow::Result<()> {
    use std::path::Component;
    let Ok(canon_root) = std::fs::canonicalize(root) else {
        return Ok(());
    };
    fn normalize(base: &std::path::Path, target: &std::path::Path) -> Option<std::path::PathBuf> {
        let mut out = std::path::PathBuf::new();
        for c in base.join(target).components() {
            match c {
                Component::Prefix(p) => out.push(p.as_os_str()),
                Component::RootDir => out.push("/"),
                Component::CurDir => {}
                Component::ParentDir => {
                    if !out.pop() {
                        return None;
                    }
                }
                Component::Normal(s) => out.push(s),
            }
        }
        Some(out)
    }
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let path = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                let link = std::fs::read_link(&path)?;
                let parent = path.parent().unwrap_or(root);
                let parent_real =
                    std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
                let escaped = link.is_absolute()
                    || normalize(&parent_real, &link)
                        .is_none_or(|resolved| !resolved.starts_with(&canon_root))
                    || std::fs::canonicalize(&path)
                        .map(|canon| !canon.starts_with(&canon_root))
                        .unwrap_or(false);
                if escaped {
                    anyhow::bail!(
                        "artifact contains a symlink escaping its directory: {} -> {}",
                        path.strip_prefix(root).unwrap_or(&path).display(),
                        link.display()
                    );
                }
            } else if meta.is_dir() {
                stack.push(path);
            }
        }
    }
    Ok(())
}

/// Tar a directory for `docker build` context. `.git` is excluded.
// jarvis: .dockerignore not honored — ceiling until a real ignore parser.
pub(super) async fn tar_context(dir: &std::path::Path) -> anyhow::Result<Vec<u8>> {
    let out = tokio::process::Command::new("tar")
        .args([
            "--exclude=./.git",
            "--exclude=./.env",
            "--exclude=./.env.*",
            "--exclude=*/.env",
            "--exclude=*/.env.*",
            "-cf",
            "-",
            "-C",
        ])
        .arg(dir)
        .arg(".")
        .output()
        .await?;
    if !out.status.success() {
        anyhow::bail!(
            "tar context failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    Ok(out.stdout)
}

/// Recursive byte total of a directory (usage metering).
pub(super) fn walkdir_size(dir: &std::path::Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = std::fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if let Ok(m) = e.metadata() {
                    if m.is_dir() {
                        stack.push(p);
                    } else {
                        total += m.len();
                    }
                }
            }
        }
    }
    total
}

/// Repo-relative path check for dockerfile_path — no absolute, no `..`.
pub(super) fn safe_rel_path(p: &str) -> bool {
    use std::path::Component;
    !p.is_empty()
        && std::path::Path::new(p)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// Pull `path` from a (possibly exited) container over the archive API
/// and unpack the tar into `dest` — docker returns it as `<leaf>/…`.
pub(super) async fn download_container_dir(
    docker: &bollard::Docker,
    container: &str,
    path: &str,
    dest: &std::path::Path,
) -> anyhow::Result<()> {
    let mut stream = docker.download_from_container(
        container,
        Some(DownloadFromContainerOptions {
            path: path.to_string(),
        }),
    );
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        bytes.extend_from_slice(&chunk?);
    }
    let tmp = dest.join(".dl");
    tokio::fs::create_dir_all(&tmp).await?;
    let tar = tmp.with_extension("tar");
    tokio::fs::write(&tar, &bytes).await?;
    let out = tokio::process::Command::new("tar")
        .arg("-xf")
        .arg(&tar)
        .arg("-C")
        .arg(&tmp)
        .output()
        .await?;
    let _ = tokio::fs::remove_file(&tar).await;
    if !out.status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        anyhow::bail!(
            "container archive extract failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    // Flatten `<leaf>/…` onto dest.
    let leaf = path.rsplit('/').next().unwrap_or(path);
    let cp = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(format!(
            "cp -a '{}/{}/.' '{}/'",
            tmp.display(),
            leaf,
            dest.display()
        ))
        .output()
        .await?;
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    if !cp.status.success() {
        anyhow::bail!(
            "container archive copy failed: {}",
            String::from_utf8_lossy(&cp.stderr)
        );
    }
    sanitize_tree_links(dest).await?;
    Ok(())
}

/// Remote static: pull the exited build container's /out as a tar stream
/// and unpack it into `dest` (runs before the container is removed).
pub(super) async fn download_static_out(
    docker: &bollard::Docker,
    container: &str,
    dest: &std::path::Path,
) -> anyhow::Result<()> {
    let mut stream = docker.download_from_container(
        container,
        Some(DownloadFromContainerOptions {
            path: "/app/.runway-out".to_string(),
        }),
    );
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        bytes.extend_from_slice(&chunk?);
    }
    let parent = dest.parent().unwrap_or_else(|| std::path::Path::new("."));
    let tmp = parent.join(format!(".out-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&tmp).await?;
    let tar = tmp.with_extension("tar");
    tokio::fs::write(&tar, &bytes).await?;
    let out = tokio::process::Command::new("tar")
        .arg("-xf")
        .arg(&tar)
        .arg("-C")
        .arg(&tmp)
        .output()
        .await?;
    if !out.status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        let _ = tokio::fs::remove_file(&tar).await;
        anyhow::bail!(
            "artifact tar failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    // Docker archives the dir as `.runway-out/…`; flatten onto the
    // static dir.
    let root = if tmp.join(".runway-out").is_dir() {
        tmp.join(".runway-out")
    } else {
        tmp.clone()
    };
    let cp = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(format!(
            "cp -a '{}'/. '{}/'",
            root.display(),
            dest.display()
        ))
        .output()
        .await?;
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    let _ = tokio::fs::remove_file(&tar).await;
    if !cp.status.success() {
        anyhow::bail!(
            "artifact copy failed: {}",
            String::from_utf8_lossy(&cp.stderr)
        );
    }
    sanitize_tree_links(dest).await?;
    Ok(())
}

/// Remote static: stage `src_dir` (+ optional SWS toml) into a named
/// volume on the node. A short-lived helper container receives the tar
/// at the volume mount — upload_to_container is the only file channel
/// the remote daemon API exposes.
pub(super) async fn ship_static_volume(
    docker: &bollard::Docker,
    volume: &str,
    src_dir: &std::path::Path,
    toml: Option<&str>,
    runner_image: &str,
) -> anyhow::Result<()> {
    docker
        .create_volume(VolumeCreateRequest {
            name: Some(volume.to_string()),
            ..Default::default()
        })
        .await?;

    let parent = src_dir
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."));
    let stage = parent.join(format!(".vol-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(stage.join("public")).await?;
    let cp = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(format!(
            "cp -a '{}'/. '{}/public/'",
            src_dir.display(),
            stage.display()
        ))
        .output()
        .await?;
    if !cp.status.success() {
        let _ = tokio::fs::remove_dir_all(&stage).await;
        anyhow::bail!(
            "artifact staging failed: {}",
            String::from_utf8_lossy(&cp.stderr)
        );
    }
    if let Some(toml) = toml {
        tokio::fs::create_dir_all(stage.join("_cfg")).await?;
        tokio::fs::write(stage.join("_cfg").join("config.toml"), toml).await?;
    }
    let tar = stage.with_extension("tar");
    let mk = tokio::process::Command::new("tar")
        .arg("-cf")
        .arg(&tar)
        .arg("-C")
        .arg(&stage)
        .arg(".")
        .output()
        .await?;
    if !mk.status.success() {
        let _ = tokio::fs::remove_dir_all(&stage).await;
        anyhow::bail!(
            "artifact tar failed: {}",
            String::from_utf8_lossy(&mk.stderr)
        );
    }
    let payload = tokio::fs::read(&tar).await?;
    let _ = tokio::fs::remove_dir_all(&stage).await;
    let _ = tokio::fs::remove_file(&tar).await;

    let helper = format!("runway-ship-{}", &volume[volume.len().saturating_sub(12)..]);
    let id = dkr::create_or_replace_container(
        docker,
        &helper,
        ContainerConfig {
            image: Some(runner_image.to_string()),
            cmd: Some(vec!["sh".into(), "-c".into(), "sleep 600".into()]),
            host_config: Some(HostConfig {
                mounts: Some(vec![bollard::models::Mount {
                    target: Some("/srv".into()),
                    source: Some(volume.to_string()),
                    typ: Some(MountType::VOLUME),
                    ..Default::default()
                }]),
                ..Default::default()
            }),
            ..Default::default()
        },
    )
    .await?;
    docker
        .start_container(&id, None::<StartContainerOptions>)
        .await?;
    let shipped = docker
        .upload_to_container(
            &id,
            Some(UploadToContainerOptions {
                path: "/srv".to_string(),
                ..Default::default()
            }),
            bollard::body_full(payload.into()),
        )
        .await;
    let _ = docker
        .remove_container(
            &id,
            Some(RemoveContainerOptions {
                force: true,
                ..Default::default()
            }),
        )
        .await;
    shipped?;
    Ok(())
}
