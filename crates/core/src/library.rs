//! The notes library: a folder of `.bnote` files (optionally in sub-folders).
//!
//! All paths coming from the UI are *relative* to the library root and use `/`
//! as separator; they are validated so nothing outside the root can be touched.

use crate::{err, notedate, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const NOTE_EXT: &str = "bnote";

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
    /// when the note was first made (from inside the note; the file date if unknown)
    pub created: u64,
    /// the note's date, used for sorting: the date in its title, otherwise `created`
    pub date: u64,
}

/// Last-modified time and size of a note file – used to notice when a sync
/// service (Nextcloud, OneDrive, …) replaced the file with a version from another device.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
pub struct FileStat {
    /// milliseconds since the Unix epoch
    pub modified: u64,
    pub size: u64,
}

pub struct Library {
    root: PathBuf,
    /// deleted notes are kept here – outside the notes folder, so a sync
    /// service does not upload the deleted notes again
    trash: PathBuf,
    /// creation dates read from inside the notes, kept while the file is unchanged
    created: Mutex<HashMap<PathBuf, (FileStat, u64)>>,
}

impl Library {
    pub fn new(root: impl Into<PathBuf>, trash: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        fs::create_dir_all(&root).map_err(err)?;
        Ok(Self { root, trash: trash.into(), created: Mutex::default() })
    }

    /// When a note was made: `created` in its note.json (remembered until the file changes),
    /// or the file's date if it cannot be read.
    fn created_of(&self, path: &Path, md: &fs::Metadata) -> u64 {
        let stat = stat_of(md);
        if let Some((s, c)) = self.created.lock().unwrap().get(path) {
            if *s == stat {
                return *c;
            }
        }
        let c = read_created(path).filter(|&c| c > 0).unwrap_or(stat.modified);
        self.created.lock().unwrap().insert(path.to_path_buf(), (stat, c));
        c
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

    /// All folders and notes, depth-first: folders first (A–Z), then notes by their date,
    /// newest first (see `notedate`).
    pub fn list(&self) -> Result<Vec<Entry>> {
        let mut out = Vec::new();
        self.walk(&self.root, "", 0, &mut out)?;
        Ok(out)
    }

    fn walk(&self, dir: &Path, prefix: &str, depth: usize, out: &mut Vec<Entry>) -> Result<()> {
        if depth > 6 {
            return Ok(());
        }
        let mut items: Vec<Entry> = Vec::new();
        for e in fs::read_dir(dir).map_err(err)?.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(md) = e.metadata() else { continue };
            let is_dir = md.is_dir();
            if !is_dir && !name.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
                continue;
            }
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            let title = if is_dir { name.clone() } else { name[..name.len() - NOTE_EXT.len() - 1].to_string() };
            let modified = stat_of(&md).modified;
            let created = if is_dir { modified } else { self.created_of(&e.path(), &md) };
            items.push(Entry {
                date: if is_dir { modified } else { notedate::note_date(&title, created) },
                path,
                name: title,
                is_dir,
                modified,
                size: if is_dir { 0 } else { md.len() },
                created,
            });
        }
        let by_name = |a: &Entry, b: &Entry| a.name.to_lowercase().cmp(&b.name.to_lowercase());
        items.sort_by(|a, b| {
            b.is_dir.cmp(&a.is_dir).then_with(|| match a.is_dir {
                true => by_name(a, b),
                // notes: the newest date first; notes of the same day by when they were made
                false => b.date.cmp(&a.date).then(b.created.cmp(&a.created)).then_with(|| by_name(a, b)),
            })
        });
        for e in items {
            let sub = e.is_dir.then(|| (dir.join(&e.name), e.path.clone()));
            out.push(e);
            if let Some((d, p)) = sub {
                self.walk(&d, &p, depth + 1, out)?;
            }
        }
        Ok(())
    }

    pub fn read(&self, rel: &str) -> Result<Vec<u8>> {
        fs::read(self.resolve(rel)?).map_err(err)
    }

    pub fn stat(&self, rel: &str) -> Result<Option<FileStat>> {
        Ok(fs::metadata(self.resolve(rel)?).ok().filter(|m| m.is_file()).map(|m| stat_of(&m)))
    }

    /// Write atomically: a crash or power loss mid-save never leaves a
    /// half-written note behind. Returns the new file's stat.
    pub fn write(&self, rel: &str, bytes: &[u8]) -> Result<FileStat> {
        let path = self.resolve(rel)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        let file_name = path.file_name().ok_or("Invalid path")?.to_string_lossy().to_string();
        // ".<name>.part" is on the ignore list of sync clients such as Nextcloud,
        // so the half-written temporary file is never uploaded
        let tmp = path.with_file_name(format!(".{file_name}.part"));
        {
            let mut f = fs::File::create(&tmp).map_err(err)?;
            f.write_all(bytes).map_err(err)?;
            f.sync_all().map_err(err)?;
        }
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            err(e)
        })?;
        Ok(stat_of(&fs::metadata(&path).map_err(err)?))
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
        if b.starts_with(&a) && a != b {
            return Err("A folder cannot be moved into itself".into());
        }
        if let Some(parent) = b.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        fs::rename(a, b).map_err(err)
    }

    /// Move a note or folder into the "Deleted notes" folder (outside the notes folder).
    pub fn delete(&self, rel: &str) -> Result<()> {
        let p = self.resolve(rel)?;
        if p == self.root {
            return Err("Cannot delete the library folder".into());
        }
        fs::create_dir_all(&self.trash).map_err(err)?;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let name = p.file_name().ok_or("Invalid path")?.to_string_lossy().to_string();
        move_path(&p, &self.trash.join(format!("{stamp}-{name}")))
    }

    pub fn trash_dir(&self) -> &Path {
        &self.trash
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

fn stat_of(m: &fs::Metadata) -> FileStat {
    FileStat {
        modified: m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0),
        size: m.len(),
    }
}

/// rename, or copy + remove when source and target are on different drives
fn move_path(from: &Path, to: &Path) -> Result<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if from.is_dir() {
        copy_dir(from, to)?;
        fs::remove_dir_all(from).map_err(err)
    } else {
        fs::copy(from, to).map_err(err)?;
        fs::remove_file(from).map_err(err)
    }
}

fn copy_dir(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir_all(to).map_err(err)?;
    for e in fs::read_dir(from).map_err(err)?.flatten() {
        let target = to.join(e.file_name());
        if e.path().is_dir() {
            copy_dir(&e.path(), &target)?;
        } else {
            fs::copy(e.path(), target).map_err(err)?;
        }
    }
    Ok(())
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

/// `created` from a note's note.json (ms since 1970), without reading the rest of the note.
fn read_created(path: &Path) -> Option<u64> {
    #[derive(Deserialize)]
    struct Head {
        created: Option<f64>,
    }
    let mut zip = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
    let mut json = String::new();
    zip.by_name("note.json").ok()?.take(64 * 1024 * 1024).read_to_string(&mut json).ok()?;
    let head: Head = serde_json::from_str(&json).ok()?;
    head.created.filter(|c| c.is_finite() && *c > 0.0).map(|c| c as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib(tag: &str) -> Library {
        let d = std::env::temp_dir().join(format!("bn-lib-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        Library::new(d.join("notes"), d.join("deleted")).unwrap()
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
        // moving notes and folders between folders
        l.mkdir("Archive").unwrap();
        l.rename("Sermons/A.bnote", "Archive/A.bnote").unwrap();
        l.rename("Archive/A.bnote", "A.bnote").unwrap();
        l.rename("A.bnote", "Sermons/A.bnote").unwrap();
        assert!(l.rename("Sermons", "Sermons/Inner/Sermons").is_err(), "a folder cannot go inside itself");
        l.rename("Archive", "Sermons/Archive").unwrap();
        l.rename("Sermons/Archive", "Archive").unwrap();
        fs::remove_dir(l.root().join("Archive")).unwrap();
        l.delete("Sermons/C.bnote").unwrap();
        // deleted notes are kept outside the (possibly synced) notes folder
        assert!(!l.root().join(".trash").exists());
        let kept: Vec<String> = fs::read_dir(l.trash_dir()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert!(kept.iter().any(|n| n.ends_with("-C.bnote")));
        let names: Vec<String> = l.list().unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, vec!["Sermons", "A"]);
    }

    /// a minimal note file with `created` in its note.json
    fn note_bytes(created: u64) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut z = zip::ZipWriter::new(&mut buf);
        z.start_file("note.json", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(format!(r#"{{"version":1,"title":"x","created":{created},"modified":{created}}}"#).as_bytes()).unwrap();
        z.finish().unwrap();
        buf.into_inner()
    }

    #[test]
    fn notes_are_listed_by_their_date_not_by_name_or_last_change() {
        let l = lib("order");
        let day = 86_400_000u64;
        let dec = |d: u64| 1_796_083_200_000 + (d - 1) * day; // 1 December 2026, 00:00 UTC
        // (title, created, last changed): writing on an old note later must not move it
        let notes = [
            ("Sunday, 6 December 2026", dec(6), dec(24)),
            ("Sunday, 20 December 2026", dec(20), dec(20)),
            ("Sunday, December 13, 2026", dec(13), dec(14)),
            ("Pece drafts", dec(12), dec(23)),
            ("Sunday, 15 November 2026", dec(6), dec(18)),
        ];
        for (title, created, changed) in notes {
            l.write(&format!("{title}.bnote"), &note_bytes(created)).unwrap();
            let f = fs::File::options().write(true).open(l.root().join(format!("{title}.bnote"))).unwrap();
            f.set_modified(UNIX_EPOCH + std::time::Duration::from_millis(changed)).unwrap();
        }
        l.write("Qt/Monday, 14 December 2026.bnote", &note_bytes(dec(14))).unwrap();
        l.write("Godi/Sunday, 29 November 2026.bnote", &note_bytes(dec(1))).unwrap();
        let list = l.list().unwrap();
        let names: Vec<&str> = list.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "Godi",
                "Godi/Sunday, 29 November 2026.bnote",
                "Qt",
                "Qt/Monday, 14 December 2026.bnote",
                "Sunday, 20 December 2026.bnote",
                "Sunday, December 13, 2026.bnote",
                "Pece drafts.bnote",
                "Sunday, 6 December 2026.bnote",
                "Sunday, 15 November 2026.bnote",
            ]
        );
        let pece = list.iter().find(|e| e.name == "Pece drafts").unwrap();
        assert_eq!((pece.created, pece.date), (dec(12), dec(12)));
        // a note that cannot be read falls back to its file date
        l.write("Broken.bnote", b"not a zip").unwrap();
        let broken = l.list().unwrap().into_iter().find(|e| e.name == "Broken").unwrap();
        assert_eq!(broken.created, broken.modified);
    }

    #[test]
    fn stat_reports_changes_and_temp_files_are_not_left() {
        let l = lib("stat");
        assert_eq!(l.stat("N.bnote").unwrap(), None);
        let s1 = l.write("N.bnote", b"12345").unwrap();
        assert_eq!(s1.size, 5);
        assert_eq!(l.stat("N.bnote").unwrap(), Some(s1.clone()));
        std::thread::sleep(std::time::Duration::from_millis(20));
        let s2 = l.write("N.bnote", b"123").unwrap();
        assert_ne!(s1, s2);
        let names: Vec<String> = fs::read_dir(l.root()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert_eq!(names, vec!["N.bnote"]);
    }

    #[test]
    fn sanitizes_names() {
        assert_eq!(sanitize_file_stem("John 3:16 / love?"), "John 3-16 - love-");
        assert_eq!(sanitize_file_stem("con"), "con_");
        assert_eq!(sanitize_file_stem("  ..x.. "), "x");
    }
}
