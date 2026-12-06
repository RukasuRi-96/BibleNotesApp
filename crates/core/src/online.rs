//! Minimal HTTPS client for the few online services the app talks to:
//!   * MySword's module catalogue and downloads (mysword.info / mysword-bible.info)
//!   * ESV API (api.esv.org)              – needs a free personal API key
//!   * YouVersion Platform (api.youversion.com) – needs a free app key
//!   * NET Bible labs API (labs.bible.org)
//!   * this app's own GitHub releases, for updates (see `update`)
//!
//! Requests to any other host are refused.

use crate::{err, Result};
use std::time::Duration;

const ALLOWED_HOSTS: &[&str] = &[
    "mysword.info",
    "www.mysword.info",
    "mysword-bible.info",
    "www.mysword-bible.info",
    "api.esv.org",
    "api.youversion.com",
    "labs.bible.org",
];

const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;

fn host_of(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..end];
    if host.contains('@') || host.contains(':') {
        return None; // no credentials or custom ports
    }
    Some(host)
}

pub fn check_url(url: &str) -> Result<()> {
    match host_of(url) {
        Some(h) if ALLOWED_HOSTS.iter().any(|a| a.eq_ignore_ascii_case(h)) => Ok(()),
        _ => Err(format!("Requests to this address are not allowed: {url}")),
    }
}

fn agent(timeout: Duration) -> ureq::Agent {
    let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .user_agent("BibleNotes/0.1 (desktop Bible notes app)")
        .tls_config(tls)
        .max_redirects(5)
        .build()
        .into()
}

fn request(url: &str, headers: &[(String, String)]) -> Result<ureq::http::Response<ureq::Body>> {
    check_url(url)?;
    send(url, headers, Duration::from_secs(120))
}

fn send(url: &str, headers: &[(String, String)], timeout: Duration) -> Result<ureq::http::Response<ureq::Body>> {
    let mut req = agent(timeout).get(url);
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    req.call().map_err(|e| match e {
        ureq::Error::StatusCode(401) | ureq::Error::StatusCode(403) => {
            "The service refused the request (401/403). Check that your API key is correct and has access to this Bible version.".to_string()
        }
        ureq::Error::StatusCode(404) => "Not found (404).".to_string(),
        other => format!("Network error: {other}"),
    })
}

pub fn get_text(url: &str, headers: &[(String, String)]) -> Result<String> {
    let mut resp = request(url, headers)?;
    resp.body_mut().with_config().limit(20 * 1024 * 1024).read_to_string().map_err(err)
}

/// A file from this app's own GitHub releases (updates). Only that repository's release
/// addresses are allowed; GitHub then redirects to its download servers.
pub fn get_release_file(url: &str, limit: u64) -> Result<Vec<u8>> {
    let prefix = format!("https://github.com/{}/releases/", crate::update::REPO);
    if !url.starts_with(&prefix) || url.contains("..") || url.contains('?') || url.contains('#') {
        return Err(format!("Requests to this address are not allowed: {url}"));
    }
    // an installer on slow Wi-Fi can take a while
    let timeout = Duration::from_secs(if limit > 1024 * 1024 { 30 * 60 } else { 60 });
    let mut resp = send(url, &[], timeout)?;
    resp.body_mut().with_config().limit(limit).read_to_vec().map_err(err)
}

pub fn get_bytes(url: &str) -> Result<Vec<u8>> {
    let mut resp = request(url, &[])?;
    resp.body_mut().with_config().limit(MAX_DOWNLOAD).read_to_vec().map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_allowlist() {
        assert!(check_url("https://api.esv.org/v3/passage/text/?q=John+3").is_ok());
        assert!(check_url("https://mysword-bible.info/download/getfile.php?file=net.bbl.mybible.gz").is_ok());
        assert!(check_url("http://api.esv.org/").is_err());
        assert!(check_url("https://evil.example/").is_err());
        assert!(check_url("https://api.esv.org.evil.example/").is_err());
        assert!(check_url("https://user@api.esv.org/").is_err());
        assert!(check_url("https://api.esv.org:8443/").is_err());
    }
}
