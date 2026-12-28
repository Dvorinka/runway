//! Build/fetch image stages: fetch, KERN, Dockerfile and docker build.

use super::artifact::{sanitize_tree_links, tar_context};
use super::*;

/// Host-visible path for bind mounts: `host_data_dir` when runway itself runs
/// in a container (compose), else `data_dir` resolved to an absolute path —
/// docker rejects relative bind sources.
pub(crate) fn docker_host_root(
    settings: &runway_core::Settings,
) -> anyhow::Result<std::path::PathBuf> {
    let root = settings
        .host_data_dir
        .clone()
        .unwrap_or_else(|| settings.data_dir.clone());
    let root = std::path::PathBuf::from(root);
    Ok(if root.is_absolute() {
        root
    } else {
        std::env::current_dir()?.join(root)
    })
}

pub(super) struct ImageBuildSpec<'a> {
    pub(super) dockerfile: &'a str,
    pub(super) root_dir: &'a str,
    pub(super) fetch_image: &'a str,
    pub(super) source_cmds: &'a [String],
    pub(super) env: &'a [String],
}

/// KERN executor phase 1: dispatch the generated workflow, poll to
/// conclusion, download the `runway-out` artifact into `static_local_dir`.
/// Team-scoped KERN credentials first (AES-GCM encrypted in
/// `kern_credential`), else the instance `RUNWAY_KERN_*` env fallback.
async fn kern_credentials(
    ctx: &Ctx,
    deployment: &Deployment,
) -> anyhow::Result<(String, String, String)> {
    let cred: Option<runway_core::models::KernCredential> = sqlx::query_as(
        "SELECT k.* FROM kern_credential k
         JOIN project p ON p.team_id = k.team_id
         WHERE p.id = $1",
    )
    .bind(&deployment.project_id)
    .fetch_optional(&ctx.db)
    .await?;
    if let Some(c) = cred {
        let token = ctx
            .crypto
            .decrypt(&c.token_enc)
            .map_err(|e| anyhow::anyhow!("kern credential decrypt failed: {e}"))?;
        return Ok((c.url, token, c.project));
    }
    match (
        &ctx.settings.kern_url,
        &ctx.settings.kern_token,
        &ctx.settings.kern_project,
    ) {
        (Some(u), Some(t), Some(p)) => Ok((u.clone(), t.clone(), p.clone())),
        _ => anyhow::bail!(
            "build_executor=kern but no team KERN credential and \
             RUNWAY_KERN_URL/RUNWAY_KERN_TOKEN/RUNWAY_KERN_PROJECT unset"
        ),
    }
}

/// The script is the local runner's `commands.join(" && ")` with the
/// container-absolute paths rewritten to the job workspace.
#[allow(clippy::too_many_arguments)]
pub(super) async fn kern_static_build<F, Fut>(
    ctx: &Ctx,
    deployment: &Deployment,
    commands: &[String],
    env: &[String],
    runner_image: &str,
    source_archive: Option<&str>,
    static_local_dir: &std::path::Path,
    log: &F,
) -> anyhow::Result<()>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    use runway_core::kern;

    let (url, token, project_slug) = kern_credentials(ctx, deployment).await?;
    let client = kern::KernClient::new(&url, &token, &project_slug);

    // Source delivery: upload deploys ship the deployment tarball itself;
    // git deploys ship a marker bundle. Either way the bundle replaces
    // KERN's repo checkout — the build script then does the real fetch.
    let mut cmds = commands.to_vec();
    // Local `/out` is a mount outside the workspace; on KERN `runway-out`
    // lives inside it, so `output_directory=.` would copy into itself.
    // Swap the publish command for a self-excluding tar pipeline.
    let output_dir = deployment
        .config
        .get("output_directory")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .trim_matches('/')
        .to_string();
    for c in cmds.iter_mut() {
        if c.contains("Publishing static output") {
            *c = format!(
                "( test -f $GITHUB_WORKSPACE/.runway-src-ok || {{ printf '\\033[31mError: source acquisition failed\\033[0m\\n' 1>&2; exit 1; }}; \
                 OUTDIR=$(readcfg output_directory); \
                 OUTDIR=${{OUTDIR:-{output_dir}}}; \
                 RAWOUT=\"$OUTDIR\"; \
                 case \"$OUTDIR\" in \"\"|/*|*..*) printf '\\033[31mError: output_directory must be a relative path inside the project\\033[0m\\n' 1>&2; exit 1;; esac; \
                 OUTDIR=$(cd \"$OUTDIR\" 2>/dev/null && pwd -P) || {{ printf '\\033[31mError: output directory %s not found\\033[0m\\n' \"$RAWOUT\" 1>&2; exit 1; }}; \
                 KROOT=$(cd \"$GITHUB_WORKSPACE\" && pwd -P); \
                 case \"$OUTDIR\" in \"$KROOT\"|\"$KROOT\"/*) ;; *) printf '\\033[31mError: output directory %s escapes the workspace\\033[0m\\n' \"$OUTDIR\" 1>&2; exit 1;; esac; \
                 echo \"Publishing static output ($OUTDIR)...\"; \
                 mkdir -p \"$GITHUB_WORKSPACE/runway-out\" && \
                 tar -cf - --exclude='./runway-out' -C \"$OUTDIR\" . | tar -xf - -C \"$GITHUB_WORKSPACE/runway-out\" && \
                 test -n \"$(find \"$GITHUB_WORKSPACE/runway-out\" -type f -print -quit)\" || {{ printf '\\033[31mError: build produced no files\\033[0m\\n' 1>&2; exit 1; }} && \
                 (cp runway.json \"$GITHUB_WORKSPACE/runway-out/.runway.json\" 2>/dev/null || true) && \
                 echo 'Static output published' )"
            );
        }
    }
    let bundle: Vec<u8> = if let Some(archive) = source_archive {
        // The bundle lands pre-extracted in the job workspace, so the
        // tarball-extract command collapses to its marker.
        cmds[0] = "touch .runway-src-ok".into();
        let path = std::path::Path::new(&ctx.settings.data_dir)
            .join("uploads")
            .join(archive);
        tokio::fs::read(&path).await?
    } else {
        let tmp = static_local_dir
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join(format!(".kern-src-{}", deployment.id));
        tokio::fs::create_dir_all(&tmp).await?;
        tokio::fs::write(tmp.join(".runway-marker"), b"runway\n").await?;
        let out = tokio::process::Command::new("tar")
            .arg("-czf")
            .arg(tmp.join("bundle.tgz"))
            .arg("-C")
            .arg(&tmp)
            .arg(".runway-marker")
            .output()
            .await?;
        if !out.status.success() {
            anyhow::bail!(
                "marker bundle failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        let bytes = tokio::fs::read(tmp.join("bundle.tgz")).await?;
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        bytes
    };
    let bundle_ref = client.upload_source(&bundle).await?;
    let script = cmds
        .join(" && ")
        .replace("/app", "$GITHUB_WORKSPACE")
        .replace("/out", "$GITHUB_WORKSPACE/runway-out");
    let script = format!("cd \"$GITHUB_WORKSPACE\" && {script}");

    let labels: Vec<String> = deployment
        .config
        .get("kern_labels")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|l| l.as_str().map(String::from))
                .collect::<Vec<_>>()
        })
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec!["self-hosted".into(), "linux".into(), "docker".into()]);
    let env_pairs: Vec<(String, String)> = env
        .iter()
        .filter_map(|e| e.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();

    log(&format!(
        "Dispatching build to KERN ({project_slug}, labels: {})...",
        labels.join(", ")
    ))
    .await;
    let yaml = kern::workflow_yaml(&script, runner_image, &labels, &env_pairs);
    let run_id = client
        .dispatch(
            &yaml,
            &deployment.branch,
            &deployment.commit_sha,
            &bundle_ref,
        )
        .await?;
    log(&format!("KERN run dispatched: {run_id}")).await;
    // Record for ops/inspection and the cancel path.
    let _ = sqlx::query("UPDATE deployment SET config = config || $1::jsonb WHERE id = $2")
        .bind(json!({ "kern_run_id": run_id }))
        .bind(&deployment.id)
        .execute(&ctx.db)
        .await;

    let deadline = std::time::Instant::now()
        + std::time::Duration::from_secs(ctx.settings.deployment_timeout_seconds);
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        if std::time::Instant::now() > deadline {
            let _ = client.cancel(&run_id).await;
            anyhow::bail!("kern run timed out");
        }
        let local: Option<String> =
            sqlx::query_scalar("SELECT conclusion FROM deployment WHERE id = $1")
                .bind(&deployment.id)
                .fetch_optional(&ctx.db)
                .await?
                .flatten();
        if local.as_deref() == Some("canceled") {
            let _ = client.cancel(&run_id).await;
            anyhow::bail!("deployment canceled");
        }
        let run = client.run(&run_id).await?;
        if run.status.as_deref() == Some("completed") {
            match run.conclusion.as_deref() {
                Some("success") => break,
                other => anyhow::bail!("kern run concluded: {}", other.unwrap_or("failure")),
            }
        }
    }
    log("KERN build finished; importing artifact...").await;

    let artifacts = client.artifacts(&run_id).await?;
    let artifact = artifacts
        .iter()
        .find(|a| a.name == "runway-out")
        .ok_or_else(|| anyhow::anyhow!("kern run produced no runway-out artifact"))?;
    let bytes = client.download(&artifact.id).await?;

    // upload-artifact archives the dir as runway-out/… — flatten onto the
    // static dir so `.runway.json` and assets land where phase 2 expects.
    let tmp = static_local_dir
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join(format!(".kern-{}", deployment.id));
    tokio::fs::create_dir_all(&tmp).await?;
    // Keep the archive a sibling of the extract root — inside tmp it would
    // be copied into the served tree along with the payload.
    let tgz = tmp.with_extension("tgz");
    tokio::fs::write(&tgz, &bytes).await?;
    let untar = tokio::process::Command::new("tar")
        .arg("-xzf")
        .arg(&tgz)
        .arg("-C")
        .arg(&tmp)
        .output()
        .await?;
    if !untar.status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        anyhow::bail!(
            "kern artifact extract failed: {}",
            String::from_utf8_lossy(&untar.stderr)
        );
    }
    let root = if tmp.join("runway-out").is_dir() {
        tmp.join("runway-out")
    } else {
        tmp.clone()
    };
    let copy = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(format!(
            "cp -a '{}'/. '{}/'",
            root.display(),
            static_local_dir.display()
        ))
        .output()
        .await?;
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    let _ = tokio::fs::remove_file(&tgz).await;
    if !copy.status.success() {
        anyhow::bail!(
            "kern artifact copy failed: {}",
            String::from_utf8_lossy(&copy.stderr)
        );
    }
    sanitize_tree_links(static_local_dir).await?;
    Ok(())
}

/// Server-mode KERN build: run the source+install+build commands on the
/// remote runner (start command excluded), upload the built workspace as
/// a tarball artifact, and extract it into `app_local_dir` for a local
/// serve container bind at /app.
#[allow(clippy::too_many_arguments)]
pub(super) async fn kern_server_build<F, Fut>(
    ctx: &Ctx,
    deployment: &Deployment,
    commands: &[String],
    env: &[String],
    runner_image: &str,
    source_archive: Option<&str>,
    app_local_dir: &std::path::Path,
    log: &F,
) -> anyhow::Result<()>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    use runway_core::kern;

    let (url, token, project_slug) = kern_credentials(ctx, deployment).await?;
    let client = kern::KernClient::new(&url, &token, &project_slug);
    let mut cmds = commands.to_vec();
    let bundle: Vec<u8> = if let Some(archive) = source_archive {
        // Upload source is already extracted into the KERN workspace.
        if !cmds.is_empty() {
            cmds[0] = "touch .runway-src-ok".into();
        }
        let path = std::path::Path::new(&ctx.settings.data_dir)
            .join("uploads")
            .join(archive);
        tokio::fs::read(&path).await?
    } else {
        let tmp = std::path::Path::new(&ctx.settings.data_dir)
            .join("buildctx")
            .join(format!(".kern-src-{}", deployment.id));
        tokio::fs::create_dir_all(&tmp).await?;
        tokio::fs::write(tmp.join(".runway-marker"), b"runway\n").await?;
        let out = tokio::process::Command::new("tar")
            .arg("-czf")
            .arg(tmp.join("bundle.tgz"))
            .arg("-C")
            .arg(&tmp)
            .arg(".runway-marker")
            .output()
            .await?;
        if !out.status.success() {
            anyhow::bail!(
                "marker bundle failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        let bytes = tokio::fs::read(tmp.join("bundle.tgz")).await?;
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        bytes
    };
    let bundle_ref = client.upload_source(&bundle).await?;
    let script = cmds.join(" && ").replace("/app", "$GITHUB_WORKSPACE");
    let script = format!(
        "cd \"$GITHUB_WORKSPACE\" && {script} && \
         mkdir -p runway-app && \
         tar -czf runway-app/app.tgz --exclude='./runway-app' --exclude='./.git' \
           --exclude='./.runway-src-ok' --exclude='./.runway-built' \
           -C \"$GITHUB_WORKSPACE\" ."
    );
    let labels: Vec<String> = deployment
        .config
        .get("kern_labels")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|l| l.as_str().map(String::from))
                .collect::<Vec<_>>()
        })
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec!["self-hosted".into(), "linux".into(), "docker".into()]);
    let env_pairs: Vec<(String, String)> = env
        .iter()
        .filter_map(|e| e.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();

    log(&format!(
        "Dispatching server build to KERN ({project_slug}, labels: {})...",
        labels.join(", ")
    ))
    .await;
    let yaml = kern::workflow_yaml_artifact(
        &script,
        runner_image,
        &labels,
        &env_pairs,
        "runway-out",
        "runway-app/**",
    );
    let run_id = client
        .dispatch(
            &yaml,
            &deployment.branch,
            &deployment.commit_sha,
            &bundle_ref,
        )
        .await?;
    log(&format!("KERN run dispatched: {run_id}")).await;
    let _ = sqlx::query("UPDATE deployment SET config = config || $1::jsonb WHERE id = $2")
        .bind(json!({ "kern_run_id": run_id }))
        .bind(&deployment.id)
        .execute(&ctx.db)
        .await;

    let deadline = std::time::Instant::now()
        + std::time::Duration::from_secs(ctx.settings.deployment_timeout_seconds);
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        if std::time::Instant::now() > deadline {
            let _ = client.cancel(&run_id).await;
            anyhow::bail!("kern run timed out");
        }
        let local: Option<String> =
            sqlx::query_scalar("SELECT conclusion FROM deployment WHERE id = $1")
                .bind(&deployment.id)
                .fetch_optional(&ctx.db)
                .await?
                .flatten();
        if local.as_deref() == Some("canceled") {
            let _ = client.cancel(&run_id).await;
            anyhow::bail!("deployment canceled");
        }
        let run = client.run(&run_id).await?;
        if run.status.as_deref() == Some("completed") {
            match run.conclusion.as_deref() {
                Some("success") => break,
                other => anyhow::bail!("kern run concluded: {}", other.unwrap_or("failure")),
            }
        }
    }
    log("KERN server build finished; importing workspace artifact...").await;

    let artifacts = client.artifacts(&run_id).await?;
    let artifact = artifacts
        .iter()
        .find(|a| a.name == "runway-out")
        .ok_or_else(|| anyhow::anyhow!("kern run produced no runway-out artifact"))?;
    let bytes = client.download(&artifact.id).await?;

    let tmp = app_local_dir
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join(format!(".kern-app-{}", deployment.id));
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    tokio::fs::create_dir_all(&tmp).await?;
    let tgz = tmp.with_extension("tgz");
    tokio::fs::write(&tgz, &bytes).await?;
    let untar = tokio::process::Command::new("tar")
        .arg("-xzf")
        .arg(&tgz)
        .arg("-C")
        .arg(&tmp)
        .output()
        .await?;
    if !untar.status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        anyhow::bail!(
            "kern artifact extract failed: {}",
            String::from_utf8_lossy(&untar.stderr)
        );
    }
    // upload-artifact wraps the path; the app tarball lands at tmp/app.tgz
    // or tmp/runway-app/app.tgz depending on the artifact layout.
    let app_tgz = [tmp.join("app.tgz"), tmp.join("runway-app").join("app.tgz")]
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| anyhow::anyhow!("kern artifact produced no app.tgz"))?;
    let extract = tokio::process::Command::new("tar")
        .arg("-xzf")
        .arg(&app_tgz)
        .arg("-C")
        .arg(app_local_dir)
        .output()
        .await?;
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    let _ = tokio::fs::remove_file(&tgz).await;
    if !extract.status.success() {
        anyhow::bail!(
            "kern app extract failed: {}",
            String::from_utf8_lossy(&extract.stderr)
        );
    }
    Ok(())
}

/// `dockerfile_path` builds: a throwaway fetch container stages the repo
/// (`buildctx/<dep>` mounted at /app locally, pulled back over the
/// archive API on remote nodes), then `docker build` runs with that
/// directory as a real context — devpush built with no context, so
/// `COPY` could never work there. Returns the built tag, which lives on
/// whichever daemon ran the build.
pub(super) async fn dockerfile_build<F, Fut>(
    ctx: &Ctx,
    docker: &bollard::Docker,
    deployment: &Deployment,
    log: &F,
    spec: ImageBuildSpec<'_>,
) -> anyhow::Result<String>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let ImageBuildSpec {
        dockerfile: dockerfile_path,
        root_dir,
        fetch_image,
        source_cmds,
        env,
    } = spec;
    let deployment_id = &deployment.id;
    let remote = deployment.remote_node_id.is_some();
    let ctx_local = std::path::Path::new(&ctx.settings.data_dir)
        .join("buildctx")
        .join(deployment_id);
    let _ = tokio::fs::remove_dir_all(&ctx_local).await;
    tokio::fs::create_dir_all(&ctx_local).await?;

    log("Staging source for image build...").await;
    if docker.inspect_image(fetch_image).await.is_err() {
        log(&format!("Pulling fetch image ({fetch_image})...")).await;
        pull_image(docker, fetch_image).await?;
    }
    // Remote nodes can't see local host paths: the fetch container stages
    // the repo inside its own layer and we pull it back as an archive.
    let mut fetch_binds = vec![];
    if !remote {
        let ctx_host = docker_host_root(&ctx.settings)?
            .join("buildctx")
            .join(deployment_id);
        fetch_binds.push(format!("{}:/app", ctx_host.display()));
        let host_root = docker_host_root(&ctx.settings)?;
        if let Some(archive) = deployment
            .config
            .get("source_archive")
            .and_then(|v| v.as_str())
            .filter(|s| {
                s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
            })
        {
            fetch_binds.push(format!(
                "{}:/src/{archive}:ro",
                host_root.join("uploads").join(archive).display()
            ));
        }
    }
    let fetch_name = dkr::fetch_container_name(deployment_id);
    let build_network = runway_core::deploy::build_network_name(deployment_id);
    dkr::ensure_network(
        docker,
        &build_network,
        HashMap::from([
            ("runway.network_role".into(), "build".into()),
            ("runway.deployment_id".into(), deployment_id.clone()),
        ]),
    )
    .await?;
    let mut fetch_labels = dkr::workload_labels(dkr::ROLE_FETCH);
    fetch_labels.extend([
        ("runway.deployment_id".into(), deployment_id.clone()),
        ("runway.project_id".into(), deployment.project_id.clone()),
        ("runway.build_network".into(), build_network.clone()),
    ]);
    let fetch_body = ContainerConfig {
        image: Some(fetch_image.to_string()),
        env: Some(env.to_vec()),
        working_dir: Some("/app".into()),
        labels: Some(fetch_labels),
        networking_config: Some(NetworkingConfig {
            endpoints_config: Some(HashMap::from([(
                build_network.clone(),
                EndpointSettings::default(),
            )])),
        }),
        host_config: Some(HostConfig {
            binds: Some(fetch_binds),
            security_opt: Some(vec!["no-new-privileges:true".into()]),
            ..Default::default()
        }),
        // alpine/git's ENTRYPOINT is `git` — replace it, else our
        // /bin/sh -c script becomes git argv and dies instantly.
        entrypoint: Some(vec!["/bin/sh".into(), "-c".into()]),
        cmd: Some(vec![source_cmds.join(" && ")]),
        ..Default::default()
    };
    let _ =
        dkr::remove_container_if_exists(docker, &dkr::legacy_fetch_container_name(deployment_id))
            .await;
    let fetch_id = dkr::create_or_replace_container(docker, &fetch_name, fetch_body)
        .await
        .map_err(|e| anyhow::anyhow!("fetch container: {e}"))?;
    docker
        .start_container(&fetch_id, None::<StartContainerOptions>)
        .await?;
    spawn_log_tailer(
        ctx,
        docker.clone(),
        fetch_id.clone(),
        deployment_id.clone(),
        "all",
    );
    let exit = wait_exit(docker, &fetch_id, ctx.settings.deployment_timeout_seconds).await;
    if remote && matches!(exit, Ok(0)) {
        // The repo lives in the dead fetch container's layer — pull it
        // back as `app/` under ctx_local (same archive-API path as the
        // remote static artifact return).
        if let Err(e) = download_container_dir(docker, &fetch_id, "/app", &ctx_local).await {
            let _ = docker
                .remove_container(
                    &fetch_id,
                    Some(RemoveContainerOptions {
                        force: true,
                        ..Default::default()
                    }),
                )
                .await;
            anyhow::bail!("remote source fetch: {e}");
        }
    }
    let _ = docker
        .remove_container(
            &fetch_id,
            Some(RemoveContainerOptions {
                force: true,
                ..Default::default()
            }),
        )
        .await;
    let fetch_error = match exit {
        Ok(0) => None,
        Ok(code) => Some(anyhow::anyhow!("source fetch failed (exit code {code})")),
        Err(e) => Some(anyhow::anyhow!("source fetch failed: {e}")),
    };
    if let Some(e) = fetch_error {
        let _ = dkr::remove_network_if_empty(docker, &build_network).await;
        return Err(e);
    }

    // `root_directory` selects the context root — a monorepo app builds
    // with only its subtree visible, matching Railway/Coolify behavior.
    let staged_dir = ctx_local.clone();
    let context_dir = if root_dir.is_empty() {
        staged_dir
    } else {
        staged_dir.join(root_dir)
    };
    if !context_dir.join(dockerfile_path).is_file() {
        anyhow::bail!("Dockerfile not found at {dockerfile_path}");
    }

    log(&format!("Building image ({dockerfile_path})...")).await;
    let tag = format!(
        "runway-dep-{}:latest",
        &deployment_id[..12.min(deployment_id.len())]
    );
    let buildargs: HashMap<String, String> = deployment
        .config
        .get("build_args")
        .and_then(|v| v.as_object())
        .map(|m| {
            m.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                .collect()
        })
        .unwrap_or_default();
    let tar = tar_context(&context_dir).await?;
    let build_result = run_image_build(
        docker,
        dockerfile_path,
        &tag,
        deployment_id,
        &deployment.project_id,
        buildargs,
        tar,
        &log,
        ctx.settings.deployment_timeout_seconds,
        &build_network,
    )
    .await;
    let _ = dkr::remove_network_if_empty(docker, &build_network).await;
    build_result?;

    let _ = tokio::fs::remove_dir_all(&ctx_local).await;
    log(&format!("Image built ({tag})")).await;
    Ok(tag)
}

/// Feed a build context to `docker build` and stream the log back.
/// Works against the local daemon or a remote node's equally — the tar
/// travels over the daemon API, so the built image always lands on the
/// daemon that will serve it.
// jarvis: build runs to completion — cancel() can't abort a daemon-side
// build stream. Upgrade if large builds need mid-flight cancel.
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_image_build<F, Fut>(
    docker: &bollard::Docker,
    dockerfile: &str,
    tag: &str,
    deployment_id: &str,
    project_id: &str,
    buildargs: HashMap<String, String>,
    tar: Vec<u8>,
    log: &F,
    timeout_secs: u64,
    build_network: &str,
) -> anyhow::Result<()>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let mut stream = docker.build_image(
        BuildImageOptions {
            dockerfile: dockerfile.to_string(),
            t: Some(tag.to_string()),
            rm: true,
            forcerm: true,
            buildargs: Some(buildargs),
            networkmode: Some(build_network.to_string()),
            labels: Some(HashMap::from([
                ("runway.deployment_id".into(), deployment_id.to_string()),
                ("runway.project_id".into(), project_id.to_string()),
            ])),
            ..Default::default()
        },
        None,
        Some(bollard::body_full(tar.into())),
    );
    let collect = async {
        while let Some(item) = stream.next().await {
            let info = item.map_err(|e| anyhow::anyhow!("image build stream: {e}"))?;
            if let Some(txt) = info.stream {
                for line in txt.lines().filter(|l| !l.trim().is_empty()) {
                    log(line).await;
                }
            }
            if let Some(err) = info.error_detail.and_then(|d| d.message) {
                anyhow::bail!("image build failed: {err}");
            }
        }
        Ok::<(), anyhow::Error>(())
    };
    tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs.max(300)),
        collect,
    )
    .await
    .map_err(|_| anyhow::anyhow!("image build timed out"))??;
    Ok(())
}
