//! Reading MySword modules (`*.bbl.mybible`, `*.dct.mybible`, `*.cmt.mybible`).
//!
//! MySword modules are plain SQLite databases:
//!   Bible:       Bible(Book, Chapter, Verse, Scripture) + Details(...)
//!   Dictionary:  Dictionary(relativeorder, word, data) + Details(...)
//!   Commentary:  commentary(id, book, chapter, fromverse, toverse, data) + details(...)
//! Table/column names are case-insensitive in SQLite, which matters because
//! different module generators use different casing.

use crate::text::{normalize_strong, plain_text, strongs_in};
use crate::{err, Result};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ModuleKind {
    Bible,
    Dictionary,
    Commentary,
}

impl ModuleKind {
    fn from_file_name(name: &str) -> Option<Self> {
        let n = name.to_ascii_lowercase();
        if n.ends_with(".bbl.mybible") {
            Some(Self::Bible)
        } else if n.ends_with(".dct.mybible") {
            Some(Self::Dictionary)
        } else if n.ends_with(".cmt.mybible") {
            Some(Self::Commentary)
        } else {
            None
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleInfo {
    /// File name, e.g. `kjv.bbl.mybible`. Unique within the module folder.
    pub id: String,
    pub kind: ModuleKind,
    pub title: String,
    pub abbreviation: String,
    pub description: String,
    pub language: String,
    pub rtl: bool,
    /// Bible text is tagged with Strong's numbers / dictionary is keyed by Strong's numbers.
    pub strong: bool,
    pub size: u64,
    /// Shipped with the app (may be replaced by a richer MySword download).
    pub bundled: bool,
    /// False for encrypted (premium) or otherwise unreadable modules.
    pub readable: bool,
    /// MySword "VerseRules": newline separated `regex\treplacement` display rules.
    pub verse_rules: Option<String>,
    pub version: String,
}

#[derive(Debug, Serialize)]
pub struct Verse {
    pub v: i64,
    pub t: String,
}

#[derive(Debug, Serialize)]
pub struct BookChapters {
    pub book: i64,
    pub chapters: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentaryEntry {
    pub from_verse: i64,
    pub to_verse: i64,
    pub data: String,
}

#[derive(Debug, Serialize)]
pub struct DictEntry {
    pub word: String,
    pub data: String,
}

#[derive(Debug, Serialize)]
pub struct DictHit {
    pub word: String,
    pub snippet: String,
}

#[derive(Debug, Default, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchMode {
    /// every term must occur
    #[default]
    All,
    /// at least one term must occur
    Any,
    /// the whole query is one phrase
    Phrase,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub text: String,
    #[serde(default)]
    pub mode: SearchMode,
    pub book_from: Option<i64>,
    pub book_to: Option<i64>,
    pub limit: Option<usize>,
}

#[derive(Debug, Serialize)]
pub struct Hit {
    pub b: i64,
    pub c: i64,
    pub v: i64,
    pub t: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub total: usize,
    pub hits: Vec<Hit>,
    /// (book, number of matching verses)
    pub by_book: Vec<(i64, usize)>,
    /// lower-cased words/phrases that were searched for (for highlighting)
    pub words: Vec<String>,
    /// Strong's numbers that were searched for
    pub strongs: Vec<String>,
}

type Shared = Arc<Mutex<Connection>>;

pub struct ModuleManager {
    dir: PathBuf,
    cache: Mutex<Option<Vec<ModuleInfo>>>,
    conns: Mutex<HashMap<String, Shared>>,
}

impl ModuleManager {
    pub fn new(dir: impl Into<PathBuf>) -> Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir).map_err(err)?;
        Ok(Self { dir, cache: Mutex::new(None), conns: Mutex::new(HashMap::new()) })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Unpack `*.mybible.gz` files shipped with the app into the module folder,
    /// unless a module with the same file name already exists.
    pub fn install_bundled(&self, bundle_dir: &Path) -> Result<usize> {
        let Ok(rd) = fs::read_dir(bundle_dir) else { return Ok(0) };
        let mut n = 0;
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(target) = name.strip_suffix(".gz") else { continue };
            if ModuleKind::from_file_name(target).is_none() || self.dir.join(target).exists() {
                continue;
            }
            let mut gz = flate2::read::GzDecoder::new(fs::File::open(entry.path()).map_err(err)?);
            let mut bytes = Vec::new();
            gz.read_to_end(&mut bytes).map_err(err)?;
            self.write_module_file(target, &bytes)?;
            n += 1;
        }
        if n > 0 {
            self.invalidate();
        }
        Ok(n)
    }

    fn invalidate(&self) {
        *self.cache.lock().unwrap() = None;
    }

    pub fn list(&self) -> Result<Vec<ModuleInfo>> {
        if let Some(c) = self.cache.lock().unwrap().as_ref() {
            return Ok(c.clone());
        }
        let mut out = Vec::new();
        for entry in fs::read_dir(&self.dir).map_err(err)?.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(kind) = ModuleKind::from_file_name(&name) else { continue };
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            match self.read_info(&name, kind, size) {
                Ok(info) => out.push(info),
                Err(e) => out.push(ModuleInfo {
                    id: name.clone(),
                    kind,
                    title: name.clone(),
                    abbreviation: short_name(&name),
                    description: format!("Could not read module: {e}"),
                    language: String::new(),
                    rtl: false,
                    strong: false,
                    size,
                    bundled: false,
                    readable: false,
                    verse_rules: None,
                    version: String::new(),
                }),
            }
        }
        out.sort_by(|a, b| (a.kind as u8, a.abbreviation.to_lowercase()).cmp(&(b.kind as u8, b.abbreviation.to_lowercase())));
        *self.cache.lock().unwrap() = Some(out.clone());
        Ok(out)
    }

    fn read_info(&self, id: &str, kind: ModuleKind, size: u64) -> Result<ModuleInfo> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let d = read_details(&conn);
        let get = |k: &str| d.get(k).cloned().unwrap_or_default();
        let truthy = |k: &str| matches!(get(k).trim(), "1" | "true" | "True" | "TRUE");
        let abbreviation = non_empty(&[get("abbreviation"), short_name(id)]);
        let title = non_empty(&[get("title"), get("description"), abbreviation.clone()]);
        let description = if get("title").is_empty() { String::new() } else { get("description") };

        let (readable, strong) = match kind {
            ModuleKind::Bible => {
                let sample: Option<rusqlite::Result<String>> = conn
                    .query_row("SELECT Scripture FROM Bible WHERE Scripture IS NOT NULL LIMIT 1", [], |r| Ok(r.get::<_, String>(0)))
                    .optional()
                    .map_err(err)?;
                let readable = matches!(sample, Some(Ok(ref s)) if looks_like_text(s));
                let strong = readable
                    && (truthy("strong")
                        || conn
                            .query_row(
                                "SELECT 1 FROM Bible WHERE (Book = 40 AND Chapter = 1 AND Scripture LIKE '%<WG%') OR (Book = 1 AND Chapter = 1 AND Scripture LIKE '%<WH%') LIMIT 1",
                                [],
                                |_| Ok(()),
                            )
                            .optional()
                            .map_err(err)?
                            .is_some());
                (readable, strong)
            }
            ModuleKind::Dictionary => {
                let sample: Option<rusqlite::Result<String>> = conn
                    .query_row("SELECT data FROM Dictionary WHERE data IS NOT NULL LIMIT 1", [], |r| Ok(r.get::<_, String>(0)))
                    .optional()
                    .map_err(err)?;
                let readable = matches!(sample, Some(Ok(ref s)) if looks_like_text(s));
                let strong = truthy("strong")
                    || conn
                        .query_row("SELECT 1 FROM Dictionary WHERE word IN ('G1','H1','G0001','H0001') LIMIT 1", [], |_| Ok(()))
                        .optional()
                        .map_err(err)?
                        .is_some();
                (readable, strong)
            }
            ModuleKind::Commentary => {
                let sample: Option<rusqlite::Result<String>> = conn
                    .query_row("SELECT data FROM commentary WHERE data IS NOT NULL LIMIT 1", [], |r| Ok(r.get::<_, String>(0)))
                    .optional()
                    .map_err(err)?;
                (matches!(sample, Some(Ok(ref s)) if looks_like_text(s)), false)
            }
        };
        let rules = get("verserules");
        Ok(ModuleInfo {
            id: id.to_string(),
            kind,
            title: strip_html(&title),
            abbreviation: strip_html(&abbreviation),
            description: strip_html(&description),
            language: get("language"),
            rtl: truthy("righttoleft"),
            strong,
            size,
            bundled: get("source").starts_with("Bible Notes (bundled)"),
            readable,
            verse_rules: if rules.trim().is_empty() { None } else { Some(rules) },
            version: get("version"),
        })
    }

    /// The module's "about" text (HTML) – copyright and notes.
    pub fn about(&self, id: &str) -> Result<String> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let d = read_details(&conn);
        let mut html = String::new();
        for key in ["title", "description", "comments", "publisher", "author", "creator", "source", "version", "versiondate", "editorialcomments"] {
            if let Some(v) = d.get(key).filter(|v| !v.trim().is_empty()) {
                html.push_str(&format!("<p><b>{key}:</b> {v}</p>"));
            }
        }
        Ok(html)
    }

    fn conn(&self, id: &str) -> Result<Shared> {
        validate_file_name(id)?;
        if let Some(c) = self.conns.lock().unwrap().get(id) {
            return Ok(c.clone());
        }
        let path = self.dir.join(id);
        if !path.is_file() {
            return Err(format!("Module not found: {id}"));
        }
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(err)?;
        // Keep memory use low: small page cache, no memory-mapped IO.
        let _ = conn.execute_batch("PRAGMA cache_size = -1024; PRAGMA temp_store = FILE;");
        let shared = Arc::new(Mutex::new(conn));
        self.conns.lock().unwrap().insert(id.to_string(), shared.clone());
        Ok(shared)
    }

    fn close(&self, id: &str) {
        self.conns.lock().unwrap().remove(id);
    }

    // ------------------------------------------------------------- Bible

    pub fn books(&self, id: &str) -> Result<Vec<BookChapters>> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut st = conn
            .prepare("SELECT Book, MAX(Chapter) FROM Bible WHERE Book BETWEEN 1 AND 66 GROUP BY Book ORDER BY Book")
            .map_err(err)?;
        let rows = st
            .query_map([], |r| Ok(BookChapters { book: r.get(0)?, chapters: r.get(1)? }))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        Ok(rows)
    }

    pub fn chapter(&self, id: &str, book: i64, chapter: i64) -> Result<Vec<Verse>> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut st = conn
            .prepare_cached("SELECT Verse, Scripture FROM Bible WHERE Book = ?1 AND Chapter = ?2 ORDER BY Verse")
            .map_err(err)?;
        let rows = st
            .query_map(params![book, chapter], |r| Ok(Verse { v: r.get(0)?, t: r.get::<_, Option<String>>(1)?.unwrap_or_default() }))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        Ok(rows)
    }

    pub fn search(&self, id: &str, q: &SearchQuery) -> Result<SearchResult> {
        let terms = parse_terms(&q.text, q.mode);
        let mut words = Vec::new();
        let mut strongs = Vec::new();
        for t in &terms {
            match t {
                Term::Strong(s) => strongs.push(s.clone()),
                Term::Word(w) | Term::Phrase(w) => words.push(w.clone()),
            }
        }
        if terms.is_empty() {
            return Ok(SearchResult { total: 0, hits: vec![], by_book: vec![], words, strongs });
        }
        let limit = q.limit.unwrap_or(500).min(5000);
        let (from, to) = (q.book_from.unwrap_or(1), q.book_to.unwrap_or(66));

        // Pre-filter in SQL where it is safe (ASCII LIKE is case-insensitive), then
        // do exact matching in Rust.
        let mut sql = String::from("SELECT Book, Chapter, Verse, Scripture FROM Bible WHERE Book BETWEEN ?1 AND ?2");
        let mut likes: Vec<String> = Vec::new();
        for t in &terms {
            let pat = match t {
                // "%<WG%26%" also matches zero-padded tags like <WG0026>; exact check happens below.
                Term::Strong(s) => Some(format!("%<W{}%{}%", &s[..1], &s[1..])),
                Term::Word(w) | Term::Phrase(w) => {
                    let core: String = w.chars().filter(|c| *c != '*').collect();
                    if core.is_ascii() && !core.is_empty() && !core.contains(' ') {
                        Some(format!("%{}%", core.replace('%', "").replace('_', "")))
                    } else {
                        None
                    }
                }
            };
            if let Some(p) = pat {
                likes.push(p);
            } else if q.mode == SearchMode::Any {
                likes.clear(); // cannot pre-filter an OR with a non-filterable term
                break;
            }
        }
        if !likes.is_empty() {
            let joiner = if q.mode == SearchMode::Any { " OR " } else { " AND " };
            let parts: Vec<String> = (0..likes.len()).map(|i| format!("Scripture LIKE ?{}", i + 3)).collect();
            sql.push_str(&format!(" AND ({})", parts.join(joiner)));
        }
        sql.push_str(" ORDER BY Book, Chapter, Verse");

        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut st = conn.prepare(&sql).map_err(err)?;
        let mut bind: Vec<rusqlite::types::Value> = vec![from.into(), to.into()];
        bind.extend(likes.into_iter().map(Into::into));
        let mut rows = st.query(rusqlite::params_from_iter(bind)).map_err(err)?;

        let mut total = 0;
        let mut hits = Vec::new();
        let mut by_book: Vec<(i64, usize)> = Vec::new();
        while let Some(r) = rows.next().map_err(err)? {
            let text: String = match r.get::<_, Option<String>>(3) {
                Ok(Some(t)) => t,
                _ => continue,
            };
            if !matches_terms(&text, &terms, q.mode) {
                continue;
            }
            let b: i64 = r.get(0).map_err(err)?;
            total += 1;
            match by_book.last_mut() {
                Some((lb, n)) if *lb == b => *n += 1,
                _ => by_book.push((b, 1)),
            }
            if hits.len() < limit {
                hits.push(Hit { b, c: r.get(1).map_err(err)?, v: r.get(2).map_err(err)?, t: text });
            }
        }
        Ok(SearchResult { total, hits, by_book, words, strongs })
    }

    // ------------------------------------------------------------- Dictionary

    pub fn dict_lookup(&self, id: &str, word: &str) -> Result<Option<DictEntry>> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut candidates = vec![word.trim().to_string()];
        if let Some(s) = normalize_strong(word) {
            let (l, n) = s.split_at(1);
            candidates.push(s.clone());
            candidates.push(format!("{l}{:04}", n.parse::<u32>().unwrap_or(0)));
            candidates.push(format!("{l}{:05}", n.parse::<u32>().unwrap_or(0)));
            candidates.push(n.to_string());
        }
        let mut st = conn
            .prepare_cached("SELECT word, data FROM Dictionary WHERE word = ?1 COLLATE NOCASE LIMIT 1")
            .map_err(err)?;
        for c in candidates {
            let r = st
                .query_row([&c], |r| Ok(DictEntry { word: r.get(0)?, data: r.get::<_, Option<String>>(1)?.unwrap_or_default() }))
                .optional()
                .map_err(err)?;
            if r.is_some() {
                return Ok(r);
            }
        }
        Ok(None)
    }

    /// Headwords starting with `prefix` (for browsing / autocomplete).
    pub fn dict_words(&self, id: &str, prefix: &str, limit: usize) -> Result<Vec<String>> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let pat = format!("{}%", prefix.replace('%', "").replace('_', ""));
        let has_order = conn.prepare("SELECT relativeorder FROM Dictionary LIMIT 1").is_ok();
        let sql = if has_order {
            "SELECT word FROM Dictionary WHERE word LIKE ?1 ORDER BY relativeorder LIMIT ?2"
        } else {
            "SELECT word FROM Dictionary WHERE word LIKE ?1 ORDER BY word LIMIT ?2"
        };
        let mut st = conn.prepare(sql).map_err(err)?;
        let rows = st
            .query_map(params![pat, limit as i64], |r| r.get::<_, String>(0))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        Ok(rows)
    }

    /// Entries whose definition mentions `text` (e.g. find Strong's numbers translated "love").
    pub fn dict_search(&self, id: &str, text: &str, limit: usize) -> Result<Vec<DictHit>> {
        let needle = text.trim().to_lowercase();
        if needle.is_empty() {
            return Ok(vec![]);
        }
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut st = conn.prepare("SELECT word, data FROM Dictionary WHERE data LIKE ?1").map_err(err)?;
        let pat = format!("%{}%", needle.replace('%', "").replace('_', ""));
        let mut rows = st.query([pat]).map_err(err)?;
        let mut out = Vec::new();
        while let Some(r) = rows.next().map_err(err)? {
            let word: String = r.get(0).map_err(err)?;
            let data: String = r.get::<_, Option<String>>(1).map_err(err)?.unwrap_or_default();
            let plain = strip_html(&data);
            let lower = plain.to_lowercase();
            let Some(pos) = find_word(&lower, &needle) else { continue };
            out.push(DictHit { word, snippet: snippet(&plain, pos, needle.len()) });
            if out.len() >= limit {
                break;
            }
        }
        Ok(out)
    }

    // ------------------------------------------------------------- Commentary

    pub fn commentary(&self, id: &str, book: i64, chapter: i64) -> Result<Vec<CommentaryEntry>> {
        let conn = self.conn(id)?;
        let conn = conn.lock().unwrap();
        let mut st = conn
            .prepare_cached(
                "SELECT fromverse, toverse, data FROM commentary WHERE book = ?1 AND chapter = ?2 ORDER BY fromverse, id",
            )
            .map_err(err)?;
        let rows = st
            .query_map(params![book, chapter], |r| {
                Ok(CommentaryEntry {
                    from_verse: r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                    to_verse: r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    data: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                })
            })
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        Ok(rows)
    }

    // ------------------------------------------------------------- Install / remove

    /// Import a module file (plain SQLite, `.gz` or `.zip`). Returns the installed modules.
    pub fn import_bytes(&self, file_name: &str, bytes: &[u8]) -> Result<Vec<ModuleInfo>> {
        let base = Path::new(file_name).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let mut installed: Vec<String> = Vec::new();
        if bytes.starts_with(&[0x1f, 0x8b]) {
            let mut out = Vec::new();
            flate2::read::GzDecoder::new(bytes).read_to_end(&mut out).map_err(err)?;
            let inner = base.strip_suffix(".gz").or_else(|| base.strip_suffix(".GZ")).unwrap_or(&base).to_string();
            installed.push(self.install_db(&inner, &out)?);
        } else if bytes.starts_with(b"PK\x03\x04") {
            let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(err)?;
            for i in 0..zip.len() {
                let mut f = zip.by_index(i).map_err(err)?;
                if !f.is_file() {
                    continue;
                }
                let name = Path::new(f.name()).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
                if ModuleKind::from_file_name(&name).is_none() {
                    continue;
                }
                let mut out = Vec::new();
                f.read_to_end(&mut out).map_err(err)?;
                installed.push(self.install_db(&name, &out)?);
            }
            if installed.is_empty() {
                return Err("The zip file does not contain any MySword module (*.bbl.mybible, *.dct.mybible, *.cmt.mybible).".into());
            }
        } else {
            // A ".gz" download may arrive already decompressed (servers often send
            // Content-Encoding: gzip), so trust the content, not the extension.
            let name = base
                .strip_suffix(".gz")
                .or_else(|| base.strip_suffix(".GZ"))
                .or_else(|| base.strip_suffix(".zip"))
                .unwrap_or(&base)
                .to_string();
            installed.push(self.install_db(&name, bytes)?);
        }
        self.invalidate();
        let all = self.list()?;
        Ok(all.into_iter().filter(|m| installed.contains(&m.id)).collect())
    }

    fn install_db(&self, name: &str, bytes: &[u8]) -> Result<String> {
        validate_file_name(name)?;
        let kind = ModuleKind::from_file_name(name).ok_or_else(|| {
            format!("\"{name}\" is not a MySword module. Expected a file ending in .bbl.mybible, .dct.mybible or .cmt.mybible")
        })?;
        if !bytes.starts_with(b"SQLite format 3\0") {
            return Err(format!("\"{name}\" is not a valid module database."));
        }
        self.close(name);
        self.write_module_file(name, bytes)?;
        // Verify that it can be read as the kind its name says.
        let table = match kind {
            ModuleKind::Bible => "Bible",
            ModuleKind::Dictionary => "Dictionary",
            ModuleKind::Commentary => "commentary",
        };
        let ok = Connection::open_with_flags(self.dir.join(name), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .and_then(|c| c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get::<_, i64>(0)))
            .is_ok();
        if !ok {
            let _ = fs::remove_file(self.dir.join(name));
            return Err(format!("\"{name}\" does not contain a {table} table."));
        }
        Ok(name.to_string())
    }

    fn write_module_file(&self, name: &str, bytes: &[u8]) -> Result<()> {
        let tmp = self.dir.join(format!(".{name}.part"));
        {
            let mut f = fs::File::create(&tmp).map_err(err)?;
            f.write_all(bytes).map_err(err)?;
            f.sync_all().map_err(err)?;
        }
        fs::rename(&tmp, self.dir.join(name)).map_err(err)?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        validate_file_name(id)?;
        self.close(id);
        fs::remove_file(self.dir.join(id)).map_err(err)?;
        self.invalidate();
        Ok(())
    }
}

// ----------------------------------------------------------------- helpers

fn read_details(conn: &Connection) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(mut st) = conn.prepare("SELECT * FROM Details LIMIT 1") else { return map };
    let names: Vec<String> = st.column_names().iter().map(|s| s.to_ascii_lowercase()).collect();
    let _ = st.query_row([], |r| {
        for (i, n) in names.iter().enumerate() {
            use rusqlite::types::ValueRef::*;
            let v = match r.get_ref(i)? {
                Null => String::new(),
                Integer(x) => x.to_string(),
                Real(x) => x.to_string(),
                Text(t) => String::from_utf8_lossy(t).to_string(),
                Blob(_) => String::new(),
            };
            map.insert(n.clone(), v);
        }
        Ok(())
    });
    map
}

fn non_empty(options: &[String]) -> String {
    options.iter().find(|s| !s.trim().is_empty()).cloned().unwrap_or_default()
}

fn short_name(id: &str) -> String {
    id.split('.').next().unwrap_or(id).to_string()
}

fn looks_like_text(s: &str) -> bool {
    let sample: Vec<char> = s.chars().take(200).collect();
    if sample.is_empty() {
        return true;
    }
    let bad = sample.iter().filter(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')).count();
    bad * 10 < sample.len()
}

pub(crate) fn validate_file_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\', ':', '\0'])
        || name.len() > 200
    {
        return Err(format!("Invalid module file name: {name}"));
    }
    Ok(())
}

pub(crate) fn strip_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&#x27;", "'");
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn snippet(plain: &str, byte_pos: usize, len: usize) -> String {
    // plain and its lowercase may differ in byte length for some scripts; clamp safely.
    let start = floor_char(plain, byte_pos.saturating_sub(60));
    let end = floor_char(plain, (byte_pos + len + 80).min(plain.len()));
    let mut s = String::new();
    if start > 0 {
        s.push('…');
    }
    s.push_str(&plain[start..end]);
    if end < plain.len() {
        s.push('…');
    }
    s
}

fn floor_char(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

#[derive(Debug, Clone, PartialEq)]
enum Term {
    Word(String),
    Phrase(String),
    Strong(String),
}

fn parse_terms(text: &str, mode: SearchMode) -> Vec<Term> {
    let text = text.trim();
    if mode == SearchMode::Phrase {
        let p = text.trim_matches('"').to_lowercase();
        return if p.is_empty() { vec![] } else { vec![Term::Phrase(p)] };
    }
    let mut out = Vec::new();
    let mut rest = text;
    while !rest.is_empty() {
        rest = rest.trim_start();
        if let Some(r) = rest.strip_prefix('"') {
            let end = r.find('"').unwrap_or(r.len());
            let p = r[..end].trim().to_lowercase();
            if !p.is_empty() {
                out.push(Term::Phrase(p));
            }
            rest = if end < r.len() { &r[end + 1..] } else { "" };
            continue;
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let w = &rest[..end];
        rest = &rest[end..];
        if w.is_empty() {
            continue;
        }
        if let Some(s) = normalize_strong(w) {
            out.push(Term::Strong(s));
        } else {
            let w: String = w.chars().filter(|c| c.is_alphanumeric() || *c == '*' || *c == '\'' || *c == '-').collect::<String>().to_lowercase();
            if !w.is_empty() && w != "*" {
                out.push(Term::Word(w));
            }
        }
    }
    out
}

fn matches_terms(scripture: &str, terms: &[Term], mode: SearchMode) -> bool {
    let mut plain: Option<String> = None;
    let mut strongs: Option<Vec<String>> = None;
    let mut check = |t: &Term| -> bool {
        match t {
            Term::Strong(s) => strongs.get_or_insert_with(|| strongs_in(scripture)).iter().any(|x| x == s),
            Term::Phrase(p) => find_word(plain.get_or_insert_with(|| plain_text(scripture).to_lowercase()), p).is_some(),
            Term::Word(w) => word_match(plain.get_or_insert_with(|| plain_text(scripture).to_lowercase()), w),
        }
    };
    match mode {
        SearchMode::Any => terms.iter().any(&mut check),
        _ => terms.iter().all(&mut check),
    }
}

/// Whole-word match with `*` wildcards (`lov*`, `*ness`).
fn word_match(haystack: &str, pattern: &str) -> bool {
    let prefix = pattern.ends_with('*');
    let suffix = pattern.starts_with('*');
    let core = pattern.trim_matches('*');
    if core.is_empty() {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(core) {
        let i = start + pos;
        let j = i + core.len();
        let before_ok = suffix || haystack[..i].chars().next_back().map_or(true, |c| !c.is_alphanumeric());
        let after_ok = prefix || haystack[j..].chars().next().map_or(true, |c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        start = i + haystack[i..].chars().next().map_or(1, |c| c.len_utf8());
    }
    false
}

/// Position of `needle` in `haystack` at word boundaries.
fn find_word(haystack: &str, needle: &str) -> Option<usize> {
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(needle) {
        let i = start + pos;
        let j = i + needle.len();
        let before_ok = haystack[..i].chars().next_back().map_or(true, |c| !c.is_alphanumeric());
        let after_ok = haystack[j..].chars().next().map_or(true, |c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return Some(i);
        }
        start = i + haystack[i..].chars().next().map_or(1, |c| c.len_utf8());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_bible(dir: &Path, name: &str, verses: &[(i64, i64, i64, &str)], strong: bool) {
        let c = Connection::open(dir.join(name)).unwrap();
        c.execute_batch(
            "CREATE TABLE Details (Title TEXT, Abbreviation TEXT, Description TEXT, Language TEXT, Strong BOOL, RightToLeft BOOL);
             CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture TEXT);",
        )
        .unwrap();
        c.execute("INSERT INTO Details VALUES ('Test Bible', 'TB', 'desc', 'en', ?1, 0)", [strong]).unwrap();
        for (b, ch, v, t) in verses {
            c.execute("INSERT INTO Bible VALUES (?1,?2,?3,?4)", params![b, ch, v, t]).unwrap();
        }
    }

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bn-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn sample(dir: &Path) {
        make_bible(
            dir,
            "tb.bbl.mybible",
            &[
                (1, 1, 1, "In the beginning<WH7225> God<WH430> created<WH1254><WH853> the heaven<WH8064>."),
                (19, 23, 1, "The LORD<WH3068> <FI>is<Fi> my shepherd<WH7462>; I shall not want<WH2637>."),
                (43, 3, 16, "<FR>For<WG1063> God<WG2316> so<WG3779> loved<WG25> the world<WG2889><Fr>"),
                (43, 3, 17, "<FR>For God sent not his Son into the world to condemn the world<Fr>"),
                (62, 4, 8, "He that loveth<WG25> not knoweth<WG1097> not God<WG2316>; for God is love<WG26>."),
                (62, 4, 9, "<RF>love in a note should not match<Rf>In this was manifested"),
            ],
            true,
        );
    }

    #[test]
    fn lists_and_reads_modules() {
        let d = tmpdir("list");
        sample(&d);
        let m = ModuleManager::new(&d).unwrap();
        let list = m.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].abbreviation, "TB");
        assert_eq!(list[0].kind, ModuleKind::Bible);
        assert!(list[0].strong && list[0].readable);
        let books = m.books("tb.bbl.mybible").unwrap();
        assert_eq!(books.iter().map(|b| b.book).collect::<Vec<_>>(), vec![1, 19, 43, 62]);
        let ch = m.chapter("tb.bbl.mybible", 43, 3).unwrap();
        assert_eq!(ch.len(), 2);
        assert_eq!(ch[0].v, 16);
    }

    #[test]
    fn search_words_wildcards_and_strongs() {
        let d = tmpdir("search");
        sample(&d);
        let m = ModuleManager::new(&d).unwrap();
        let q = |text: &str, mode| SearchQuery { text: text.into(), mode, book_from: None, book_to: None, limit: None };
        let id = "tb.bbl.mybible";
        // whole word: "love" must not match "loved"/"loveth", nor text inside notes
        let r = m.search(id, &q("love", SearchMode::All)).unwrap();
        assert_eq!(r.total, 1);
        assert_eq!((r.hits[0].b, r.hits[0].c, r.hits[0].v), (62, 4, 8));
        let r = m.search(id, &q("lov*", SearchMode::All)).unwrap();
        assert_eq!(r.total, 2);
        let r = m.search(id, &q("G25", SearchMode::All)).unwrap();
        assert_eq!(r.total, 2);
        assert_eq!(r.strongs, vec!["G25"]);
        // G2 must not match G25 / G26
        let r = m.search(id, &q("G2", SearchMode::All)).unwrap();
        assert_eq!(r.total, 0);
        let r = m.search(id, &q("\"the world\" condemn", SearchMode::All)).unwrap();
        assert_eq!(r.total, 1);
        let r = m.search(id, &q("shepherd heaven", SearchMode::Any)).unwrap();
        assert_eq!(r.total, 2);
        assert_eq!(r.by_book, vec![(1, 1), (19, 1)]);
        let r = m.search(id, &q("lord is my", SearchMode::Phrase)).unwrap();
        assert_eq!(r.total, 1);
        let r = m.search(id, &SearchQuery { text: "God".into(), mode: SearchMode::All, book_from: Some(40), book_to: Some(66), limit: Some(1) }).unwrap();
        assert_eq!(r.total, 3);
        assert_eq!(r.hits.len(), 1);
    }

    #[test]
    fn non_ascii_search() {
        let d = tmpdir("umlaut");
        make_bible(&d, "de.bbl.mybible", &[(1, 1, 1, "Im Anfang schuf Gott den Himmel und die Erde."), (2, 1, 1, "Über alles GOTT")], false);
        let m = ModuleManager::new(&d).unwrap();
        let r = m
            .search("de.bbl.mybible", &SearchQuery { text: "über gott".into(), mode: SearchMode::All, book_from: None, book_to: None, limit: None })
            .unwrap();
        assert_eq!(r.total, 1);
    }

    #[test]
    fn dictionary_lookup_variants() {
        let d = tmpdir("dict");
        let c = Connection::open(d.join("s.dct.mybible")).unwrap();
        c.execute_batch(
            "CREATE TABLE details (title TEXT, abbreviation TEXT, strong INTEGER);
             INSERT INTO details VALUES ('Strong', 'Strong', 1);
             CREATE TABLE dictionary (relativeorder INTEGER, word TEXT, data TEXT);
             INSERT INTO dictionary VALUES (1, 'G0026', '<p>love, affection</p>');
             INSERT INTO dictionary VALUES (2, 'H157', '<p>to <b>love</b></p>');",
        )
        .unwrap();
        drop(c);
        let m = ModuleManager::new(&d).unwrap();
        let info = &m.list().unwrap()[0];
        assert_eq!(info.kind, ModuleKind::Dictionary);
        assert!(info.strong);
        assert_eq!(m.dict_lookup("s.dct.mybible", "G26").unwrap().unwrap().word, "G0026");
        assert_eq!(m.dict_lookup("s.dct.mybible", "h157").unwrap().unwrap().word, "H157");
        assert!(m.dict_lookup("s.dct.mybible", "G27").unwrap().is_none());
        assert_eq!(m.dict_words("s.dct.mybible", "H", 10).unwrap(), vec!["H157"]);
        let hits = m.dict_search("s.dct.mybible", "love", 10).unwrap();
        assert_eq!(hits.len(), 2);
    }

    #[test]
    fn import_gz_and_zip_and_reject_garbage() {
        let src = tmpdir("import-src");
        sample(&src);
        let raw = fs::read(src.join("tb.bbl.mybible")).unwrap();
        let d = tmpdir("import-dst");
        let m = ModuleManager::new(&d).unwrap();

        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        let gz = gz.finish().unwrap();
        let got = m.import_bytes("tb.bbl.mybible.gz", &gz).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].id, "tb.bbl.mybible");

        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            z.start_file("folder/other.bbl.mybible", zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(&raw).unwrap();
            z.finish().unwrap();
        }
        let got = m.import_bytes("other.zip", buf.get_ref()).unwrap();
        assert_eq!(got[0].id, "other.bbl.mybible");
        assert_eq!(m.list().unwrap().len(), 2);

        assert!(m.import_bytes("evil.bbl.mybible", b"not a database").is_err());
        // directory parts of the supplied name are ignored – nothing can escape the module folder
        let got = m.import_bytes("../x.bbl.mybible", &raw).unwrap();
        assert_eq!(got[0].id, "x.bbl.mybible");
        assert!(d.join("x.bbl.mybible").is_file());
        assert!(m.import_bytes("notes.txt", &raw).is_err());
        // already-decompressed download that still carries the .gz name
        let got = m.import_bytes("plain.bbl.mybible.gz", &raw).unwrap();
        assert_eq!(got[0].id, "plain.bbl.mybible");
        m.delete("plain.bbl.mybible").unwrap();
        assert!(m.delete("../tb.bbl.mybible").is_err());
        m.delete("other.bbl.mybible").unwrap();
        m.delete("x.bbl.mybible").unwrap();
        assert_eq!(m.list().unwrap().len(), 1);
    }

    #[test]
    fn installs_bundled_without_overwriting() {
        let src = tmpdir("bundle-src");
        sample(&src);
        let raw = fs::read(src.join("tb.bbl.mybible")).unwrap();
        let bundle = tmpdir("bundle");
        let mut gz = flate2::write::GzEncoder::new(fs::File::create(bundle.join("tb.bbl.mybible.gz")).unwrap(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap();
        let d = tmpdir("bundle-dst");
        let m = ModuleManager::new(&d).unwrap();
        assert_eq!(m.install_bundled(&bundle).unwrap(), 1);
        assert_eq!(m.install_bundled(&bundle).unwrap(), 0);
    }
}
