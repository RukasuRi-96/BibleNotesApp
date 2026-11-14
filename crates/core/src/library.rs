//! The notes library: a folder of `.bnote` files (optionally in sub-folders).
//!
//! All paths coming from the UI are *relative* to the library root and use `/`
//! as separator; they are validated so nothing outside the root can be touched.

use crate::{err, Result};
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const NOTE_EXT: &str = "bnote";
const TRASH: &str = ".trash";

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// relative path with `/` separators
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    /// milliseconds since the Unix epoch
    pub modified: u64,
    pub size: u64,
}

pub struct Library {
    root: PathBuf,
}

impl Library {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        fs::create_dir_all(&root).map_err(err)?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Resolve a relative path inside the library, rejecting anything that
    /// could escape it.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let rel = rel.replace('\\', "/");
        let p = Path::new(&rel);
        if rel.is_empty() {
            return Ok(self.root.clone());
        }
        for c in p.components() {
            match c {
                Component::Normal(s) => {
                    let s = s.to_string_lossy();
                    if s.starts_with('.') || s.contains(':') {
                        return Err(format!("Invalid path: {rel}"));
                    }
                }
                _ => return Err(format!("Invalid path: {rel}")),
            }
        }
        Ok(self.root.join(p))
    }

    /// All folders and notes, depth-first, folders before files.
    pub fn list(&self) -> Result<Vec<Entry>> {
        let mut out = Vec::new();
        self.walk(&self.root, "", 0, &mut out)?;
        Ok(out)
    }

    fn walk(&self, dir: &Path, prefix: &str, depth: usize, out: &mut Vec<Entry>) -> Result<()> {
        if depth > 6 {
            return Ok(());
        }
        let mut items: Vec<(bool, String, fs::Metadata)> = Vec::new();
        for e in fs::read_dir(dir).map_err(err)?.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(md) = e.metadata() else { continue };
            if md.is_dir() || name.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
                items.push((md.is_dir(), name, md));
            }
        }
        items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
        for (is_dir, name, md) in items {
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            out.push(Entry {
                path: path.clone(),
                name: if is_dir { name.clone() } else { name[..name.len() - NOTE_EXT.len() - 1].to_string() },
                is_dir,
                modified: md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0),
                size: if is_dir { 0 } else { md.len() },
            });
            if is_dir {
                self.walk(&dir.join(&name), &path, depth + 1, out)?;
            }
        }
        Ok(())
    }

    pub fn read(&self, rel: &str) -> Result<Vec<u8>> {
        fs::read(self.resolve(rel)?).map_err(err)
    }

    /// Write atomically: a crash or power loss mid-save never leaves a
    /// half-written note behind.
    pub fn write(&self, rel: &str, bytes: &[u8]) -> Result<()> {
        let path = self.resolve(rel)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        let file_name = path.file_name().ok_or("Invalid path")?.to_string_lossy().to_string();
        let tmp = path.with_file_name(format!(".{file_name}.saving"));
        {
            let mut f = fs::File::create(&tmp).map_err(err)?;
            f.write_all(bytes).map_err(err)?;
            f.sync_all().map_err(err)?;
        }
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            err(e)
        })
    }

    pub fn exists(&self, rel: &str) -> Result<bool> {
        Ok(self.resolve(rel)?.exists())
    }

    pub fn mkdir(&self, rel: &str) -> Result<()> {
        fs::create_dir_all(self.resolve(rel)?).map_err(err)
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let a = self.resolve(from)?;
        let b = self.resolve(to)?;
        if a == self.root || b == self.root {
            return Err("Cannot rename the library folder".into());
        }
        if b.exists() && !same_path_ignoring_case(&a, &b) {
            return Err(format!("\"{to}\" already exists"));
        }
        if let Some(parent) = b.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        fs::rename(a, b).map_err(err)
    }

    /// Move a note or folder into the library's `.trash` folder.
    pub fn delete(&self, rel: &str) -> Result<()> {
        let p = self.resolve(rel)?;
        if p == self.root {
            return Err("Cannot delete the library folder".into());
        }
        let trash = self.root.join(TRASH);
        fs::create_dir_all(&trash).map_err(err)?;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let name = p.file_name().ok_or("Invalid path")?.to_string_lossy().to_string();
        fs::rename(&p, trash.join(format!("{stamp}-{name}"))).map_err(err)
    }

    /// A free file name like `Sunday Service (2).bnote` inside `folder`.
    pub fn unique_note_path(&self, folder: &str, title: &str) -> Result<String> {
        let clean = sanitize_file_stem(title);
        let base = if clean.is_empty() { "Untitled".to_string() } else { clean };
        for i in 1..10_000 {
            let stem = if i == 1 { base.clone() } else { format!("{base} ({i})") };
            let rel = if folder.is_empty() { format!("{stem}.{NOTE_EXT}") } else { format!("{folder}/{stem}.{NOTE_EXT}") };
            if !self.exists(&rel)? {
                return Ok(rel);
            }
        }
        Err("Could not find a free file name".into())
    }
}

fn same_path_ignoring_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// Make a string safe to use as a Windows file name.
pub fn sanitize_file_stem(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '-' } else { c })
        .collect();
    out = out.trim().trim_matches('.').trim().to_string();
    if out.chars().count() > 120 {
        out = out.chars().take(120).collect();
    }
    let upper = out.to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"];
    if reserved.contains(&upper.as_str()) {
        out.push('_');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib(tag: &str) -> Library {
        let d = std::env::temp_dir().join(format!("bn-lib-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        Library::new(d).unwrap()
    }

    #[test]
    fn rejects_escaping_paths() {
        let l = lib("escape");
        assert!(l.resolve("../x.bnote").is_err());
        assert!(l.resolve("/etc/passwd").is_err());
        assert!(l.resolve("a/../../x").is_err());
        assert!(l.resolve("C:/x").is_err());
        assert!(l.resolve(".trash/x").is_err());
        assert!(l.resolve("Sermons/2026/Week 1.bnote").is_ok());
    }

    #[test]
    fn write_list_rename_delete() {
        let l = lib("crud");
        l.write("Sermons/A.bnote", b"one").unwrap();
        l.write("B.bnote", b"two").unwrap();
        l.write("B.bnote", b"three").unwrap();
        assert_eq!(l.read("B.bnote").unwrap(), b"three");
        let names: Vec<String> = l.list().unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(names, vec!["Sermons", "Sermons/A.bnote", "B.bnote"]);
        assert_eq!(l.unique_note_path("", "B").unwrap(), "B (2).bnote");
        assert!(l.rename("B.bnote", "Sermons/A.bnote").is_err());
        l.rename("B.bnote", "Sermons/C.bnote").unwrap();
        l.delete("Sermons/C.bnote").unwrap();
        let names: Vec<String> = l.list().unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, vec!["Sermons", "A"]);
    }

    #[test]
    fn sanitizes_names() {
        assert_eq!(sanitize_file_stem("John 3:16 / love?"), "John 3-16 - love-");
        assert_eq!(sanitize_file_stem("con"), "con_");
        assert_eq!(sanitize_file_stem("  ..x.. "), "x");
    }
}
