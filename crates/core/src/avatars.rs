//! Avatar storage — `data_dir/uploads/avatars/{kind}_{id}.{ext}`.
//! Port of devpush's avatar upload, minus the image pipeline: uploads are
//! stored as received (2MB cap, image mime only) rather than re-encoded to
//! webp — no image crate in the workspace, browsers handle all formats.

use std::path::{Path, PathBuf};

use crate::error::{Error, Result};

pub const MAX_BYTES: usize = 2 * 1024 * 1024;

/// (extension, mime) — single source for `ext_for`/`find`/`mime_for`.
/// No svg: Pillow never accepted it either, and inline svg is an XSS vector.
const TYPES: [(&str, &str); 5] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
    ("ico", "image/x-icon"),
];

/// image content-type → stored extension.
pub fn ext_for(content_type: &str) -> Option<&'static str> {
    let mime = content_type.split(';').next().unwrap_or("").trim();
    TYPES
        .iter()
        .find(|(_, m)| *m == mime || (mime == "image/vnd.microsoft.icon" && *m == "image/x-icon"))
        .map(|(e, _)| *e)
}

/// file extension (from a URL path) → content-type. Used when a fetched
/// image arrives as application/octet-stream or without a Content-Type.
pub fn mime_for_path(path: &str) -> Option<&'static str> {
    let ext = path.rsplit('/').next()?.rsplit('.').next()?;
    let ext = if ext == "jpeg" { "jpg" } else { ext };
    TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("uploads").join("avatars")
}

/// Verify the file header matches the declared image type so HTML error
/// pages (e.g. an SPA fallback at `/favicon.ico`) are never saved as avatars.
fn matches_magic(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        "png" => bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
        "jpg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "ico" => bytes.len() >= 4 && (&bytes[0..4] == [0, 0, 1, 0] || &bytes[0..4] == [0, 0, 2, 0]),
        _ => false,
    }
}

/// Replace any existing avatar (regardless of extension) with `bytes`.
pub async fn save(
    data_dir: &Path,
    kind: &str,
    id: &str,
    content_type: &str,
    bytes: &[u8],
) -> Result<()> {
    let ext = ext_for(content_type)
        .ok_or_else(|| Error::BadRequest("avatar must be png, jpeg, webp, gif or ico".into()))?;
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(Error::BadRequest("avatar must be under 2MB".into()));
    }
    if !matches_magic(ext, bytes) {
        return Err(Error::BadRequest(
            "avatar file does not match its image type".into(),
        ));
    }
    let dir = dir(data_dir);
    tokio::fs::create_dir_all(&dir).await?;
    remove(data_dir, kind, id).await?;
    tokio::fs::write(dir.join(format!("{kind}_{id}.{ext}")), bytes).await?;
    Ok(())
}

/// Locate the stored avatar file, if any. Returns (path, content-type).
pub async fn find(data_dir: &Path, kind: &str, id: &str) -> Option<(PathBuf, &'static str)> {
    let dir = dir(data_dir);
    for (ext, mime) in TYPES {
        let path = dir.join(format!("{kind}_{id}.{ext}"));
        if tokio::fs::try_exists(&path).await.unwrap_or(false) {
            return Some((path, mime));
        }
    }
    None
}

pub async fn remove(data_dir: &Path, kind: &str, id: &str) -> Result<()> {
    if let Some((path, _)) = find(data_dir, kind, id).await {
        tokio::fs::remove_file(path).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_magic_accepts_valid_headers_and_rejects_html() {
        assert!(matches_magic("png", b"\x89PNG\r\n\x1a\nxxxx"));
        assert!(matches_magic("jpg", b"\xff\xd8\xff\xe0"));
        assert!(matches_magic("gif", b"GIF89a\x01\x00"));
        assert!(matches_magic("gif", b"GIF87a\x01\x00"));
        assert!(matches_magic("webp", b"RIFF\x10\x00\x00\x00WEBPVP8 "));
        assert!(matches_magic("ico", &[0, 0, 1, 0, 1, 0]));
        assert!(matches_magic("ico", &[0, 0, 2, 0, 1, 0]));

        assert!(!matches_magic("ico", b"<!doctype html><html>"));
        assert!(!matches_magic("png", b"<html>nope</html>"));
        assert!(!matches_magic("jpg", b"not a jpeg"));
        assert!(!matches_magic("gif", b"GIF88a"));
        assert!(!matches_magic("webp", b"RIFF\x10\x00\x00\x00WAVEfmt "));
        assert!(!matches_magic("ico", &[0, 0, 1]));
    }
}
