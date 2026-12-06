//! App updates from this project's GitHub Releases.
//!
//! Every build of the main branch is published as a release that holds the Windows installer
//! and a small `latest.json`:
//!
//! ```json
//! { "version": "0.2.14", "notes": "…", "pub_date": "…",
//!   "file": "BibleNotes_0.2.14_x64-setup.exe", "sha256": "…", "size": 9876543 }
//! ```
//!
//! The app reads `latest.json` of the newest release. If it names a newer version, the installer
//! is downloaded from that same release over HTTPS and its SHA-256 is checked before it is run.
//! Only this repository's release addresses are ever requested: the download address is built
//! here from the version and file name, which are validated first, never taken from the file.

use crate::{err, online, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The GitHub repository the releases come from.
pub const REPO: &str = "RukasuRi-96/BibleNotesApp";

const MAX_INSTALLER: u64 = 300 * 1024 * 1024;

/// `latest.json` as published with each release.
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: String,
    pub file: String,
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
}

/// A newer version that can be downloaded.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: String,
    pub date: String,
    pub file: String,
    pub sha256: String,
    pub size: u64,
    pub url: String,
}

pub fn manifest_url() -> String {
    format!("https://github.com/{REPO}/releases/latest/download/latest.json")
}

pub fn asset_url(version: &str, file: &str) -> String {
    format!("https://github.com/{REPO}/releases/download/v{version}/{file}")
}

/// "1.2.3" (optionally with a leading "v") → (1, 2, 3)
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let v = v.trim();
    let v = v.strip_prefix('v').unwrap_or(v);
    let mut parts = v.split('.');
    let mut next = || -> Option<u64> {
        let p = parts.next()?;
        if p.is_empty() || p.len() > 9 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse().ok()
    };
    let version = (next()?, next()?, next()?);
    if parts.next().is_some() {
        return None;
    }
    Some(version)
}

pub fn is_newer(candidate: &str, current: &str) -> bool {
    match (parse_version(candidate), parse_version(current)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

/// A plain installer file name: letters, digits, `.`, `_`, `-`, ending in `-setup.exe`.
fn valid_file(name: &str) -> bool {
    (12..=120).contains(&name.len())
        && name.ends_with("-setup.exe")
        && !name.starts_with('.')
        && !name.contains("..")
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn valid_sha256(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn validate(info: &UpdateInfo) -> Result<()> {
    let ok = parse_version(&info.version).is_some()
        && valid_file(&info.file)
        && valid_sha256(&info.sha256)
        && info.url == asset_url(&info.version, &info.file);
    if ok {
        Ok(())
    } else {
        Err("The update information is not valid.".into())
    }
}

/// Decide whether a published manifest is an update for `current`.
pub fn evaluate(m: Manifest, current: &str) -> Result<Option<UpdateInfo>> {
    let version = m.version.trim().trim_start_matches('v').to_string();
    let info = UpdateInfo {
        url: asset_url(&version, &m.file),
        version,
        notes: m.notes.chars().take(2000).collect(),
        date: m.pub_date,
        file: m.file,
        sha256: m.sha256.to_ascii_lowercase(),
        size: m.size,
    };
    validate(&info)?;
    Ok(is_newer(&info.version, current).then_some(info))
}

/// Look for a newer version. `Ok(None)`: up to date (or nothing published yet).
pub fn check(current: &str) -> Result<Option<UpdateInfo>> {
    let bytes = match online::get_release_file(&manifest_url(), 64 * 1024) {
        Ok(b) => b,
        Err(e) if e.contains("404") => return Ok(None),
        Err(e) => return Err(e),
    };
    let m: Manifest = serde_json::from_slice(&bytes).map_err(|e| format!("The update information could not be read: {e}"))?;
    evaluate(m, current)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Check the downloaded installer and keep it in `dir`. Nothing is written if it does not match.
pub fn store(bytes: &[u8], info: &UpdateInfo, dir: &Path) -> Result<PathBuf> {
    validate(info)?;
    if (info.size > 0 && bytes.len() as u64 != info.size) || sha256_hex(bytes) != info.sha256 {
        return Err("The downloaded update is damaged (its checksum does not match), so it was not installed.".into());
    }
    std::fs::create_dir_all(dir).map_err(err)?;
    let path = dir.join(&info.file);
    let tmp = dir.join(format!(".{}.part", info.file));
    std::fs::write(&tmp, bytes).map_err(err)?;
    std::fs::rename(&tmp, &path).map_err(err)?;
    Ok(path)
}

/// Download the installer of `info` into `dir` and verify it.
pub fn download(info: &UpdateInfo, dir: &Path) -> Result<PathBuf> {
    validate(info)?;
    let bytes = online::get_release_file(&info.url, MAX_INSTALLER)?;
    store(&bytes, info, dir)
}

/// Check a stored installer again right before it is run.
pub fn verify_file(path: &Path, sha256: &str) -> Result<()> {
    let bytes = std::fs::read(path).map_err(err)?;
    if sha256_hex(&bytes) == sha256 {
        Ok(())
    } else {
        Err("The downloaded update was changed on disk, so it was not installed.".into())
    }
}

/// Remove installers of earlier updates.
pub fn clean(dir: &Path, keep: Option<&Path>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if Some(p.as_path()) != keep && p.file_name().is_some_and(|n| n.to_string_lossy().ends_with(".exe") || n.to_string_lossy().ends_with(".part")) {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(version: &str, file: &str, sha: &str) -> Manifest {
        Manifest { version: version.into(), notes: "notes".into(), pub_date: "2026-12-06T10:00:00Z".into(), file: file.into(), sha256: sha.into(), size: 3 }
    }

    const SHA_ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn versions() {
        assert_eq!(parse_version("v0.2.14"), Some((0, 2, 14)));
        assert_eq!(parse_version("1.0"), None);
        assert_eq!(parse_version("1.0.0-beta"), None);
        assert_eq!(parse_version("1.0.0.0"), None);
        assert!(is_newer("0.2.10", "0.2.9"));
        assert!(is_newer("0.2.1", "0.1.0"));
        assert!(!is_newer("0.2.9", "0.2.10"));
        assert!(!is_newer("0.2.9", "0.2.9"));
        assert!(!is_newer("garbage", "0.1.0"));
    }

    #[test]
    fn evaluate_builds_the_address_itself() {
        let u = evaluate(manifest("0.2.14", "BibleNotes_0.2.14_x64-setup.exe", SHA_ABC), "0.2.13").unwrap().unwrap();
        assert_eq!(u.url, format!("https://github.com/{REPO}/releases/download/v0.2.14/BibleNotes_0.2.14_x64-setup.exe"));
        assert_eq!(evaluate(manifest("0.2.14", "BibleNotes_0.2.14_x64-setup.exe", SHA_ABC), "0.2.14").unwrap(), None);
    }

    #[test]
    fn evaluate_rejects_bad_manifests() {
        for file in ["../evil-setup.exe", "a b_x64-setup.exe", "BibleNotes_0.2.14_x64.msi", "https://x.io/a-setup.exe", ".hidden_x64-setup.exe"] {
            assert!(evaluate(manifest("0.2.14", file, SHA_ABC), "0.1.0").is_err(), "{file}");
        }
        assert!(evaluate(manifest("0.2.14", "BibleNotes_0.2.14_x64-setup.exe", "abc"), "0.1.0").is_err());
        assert!(evaluate(manifest("0.2", "BibleNotes_0.2.14_x64-setup.exe", SHA_ABC), "0.1.0").is_err());
    }

    #[test]
    fn only_this_repositorys_releases_are_fetched() {
        for url in [
            "https://example.com/a-setup.exe",
            "https://github.com/someone/else/releases/download/v1.0.0/a-setup.exe",
            "http://github.com/RukasuRi-96/BibleNotesApp/releases/latest/download/latest.json",
        ] {
            let e = online::get_release_file(url, 10).unwrap_err();
            assert!(e.contains("not allowed"), "{url}: {e}");
        }
        let traversal = format!("https://github.com/{REPO}/releases/../../other/x");
        assert!(online::get_release_file(&traversal, 10).unwrap_err().contains("not allowed"));
    }

    #[test]
    fn store_checks_the_checksum() {
        let dir = std::env::temp_dir().join(format!("bn-update-test-{}", std::process::id()));
        let info = evaluate(manifest("0.2.14", "BibleNotes_0.2.14_x64-setup.exe", SHA_ABC), "0.1.0").unwrap().unwrap();
        assert!(store(b"abd", &info, &dir).is_err());
        assert!(!dir.join(&info.file).exists());
        let p = store(b"abc", &info, &dir).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"abc");
        assert!(verify_file(&p, &info.sha256).is_ok());
        std::fs::write(&p, b"abx").unwrap();
        assert!(verify_file(&p, &info.sha256).is_err());
        clean(&dir, None);
        assert!(!p.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The real published release (needs internet):
    /// `cargo test -p biblenotes-core live_release -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_release() {
        let u = check("0.0.1").expect("check").expect("a published release");
        println!("{u:?}");
        let dir = std::env::temp_dir().join(format!("bn-update-live-{}", std::process::id()));
        let p = download(&u, &dir).expect("download");
        assert!(verify_file(&p, &u.sha256).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
