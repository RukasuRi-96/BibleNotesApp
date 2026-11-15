//! One JSON command surface shared by the desktop app (Tauri `invoke`) and the
//! development HTTP server, so both run exactly the same code.

use crate::library::Library;
use crate::modules::{ModuleManager, SearchQuery};
use crate::{err, online, Result};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Folder that holds the notes. Empty = default (Documents\Bible Notes\Notes).
    pub notes_root: String,
    /// Personal key for api.esv.org (free for non-commercial use).
    pub esv_api_key: String,
    /// App key for the YouVersion Platform (api.youversion.com).
    pub youversion_app_key: String,
}

pub struct Core {
    pub modules: ModuleManager,
    library: RwLock<Library>,
    settings: Mutex<Settings>,
    settings_path: PathBuf,
    default_notes_root: PathBuf,
    trash_dir: PathBuf,
}

impl Core {
    pub fn new(config_dir: &Path, default_notes_root: PathBuf, modules_dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(config_dir).map_err(err)?;
        let settings_path = config_dir.join("settings.json");
        let settings: Settings = fs::read(&settings_path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let root = if settings.notes_root.trim().is_empty() { default_notes_root.clone() } else { PathBuf::from(&settings.notes_root) };
        // deleted notes go here, outside the notes folder (which may be synced)
        let trash_dir = config_dir.join("Deleted notes");
        let library = Library::new(&root, &trash_dir).or_else(|_| Library::new(&default_notes_root, &trash_dir))?;
        Ok(Self {
            modules: ModuleManager::new(modules_dir)?,
            library: RwLock::new(library),
            settings: Mutex::new(settings),
            settings_path,
            default_notes_root,
            trash_dir,
        })
    }

    pub fn read_note(&self, rel: &str) -> Result<Vec<u8>> {
        self.library.read().unwrap().read(rel)
    }

    /// write a note; returns its new stat (modified, size)
    pub fn write_note(&self, rel: &str, bytes: &[u8]) -> Result<Value> {
        to_value(self.library.read().unwrap().write(rel, bytes)?)
    }

    /// the current notes folder (for the folder watcher)
    pub fn notes_root(&self) -> PathBuf {
        self.library.read().unwrap().root().to_path_buf()
    }

    pub fn import_module(&self, file_name: &str, bytes: &[u8]) -> Result<Value> {
        to_value(self.modules.import_bytes(file_name, bytes)?)
    }

    fn save_settings(&self, s: &Settings) -> Result<()> {
        let tmp = self.settings_path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(err)?).map_err(err)?;
        fs::rename(tmp, &self.settings_path).map_err(err)
    }

    pub fn call(&self, cmd: &str, a: Value) -> Result<Value> {
        let m = &self.modules;
        match cmd {
            // ---------------------------------------------------------- modules
            "modules_list" => to_value(m.list()?),
            "modules_dir" => Ok(json!(m.dir().to_string_lossy())),
            "module_about" => to_value(m.about(&arg::<String>(&a, "id")?)?),
            "module_delete" => to_value(m.delete(&arg::<String>(&a, "id")?)?),
            "module_download" => {
                let url: String = arg(&a, "url")?;
                let name: String = arg(&a, "fileName")?;
                let bytes = online::get_bytes(&url)?;
                to_value(m.import_bytes(&name, &bytes)?)
            }
            "bible_books" => to_value(m.books(&arg::<String>(&a, "id")?)?),
            "bible_chapter" => to_value(m.chapter(&arg::<String>(&a, "id")?, arg(&a, "book")?, arg(&a, "chapter")?)?),
            "bible_search" => to_value(m.search(&arg::<String>(&a, "id")?, &arg::<SearchQuery>(&a, "query")?)?),
            "dict_lookup" => to_value(m.dict_lookup(&arg::<String>(&a, "id")?, &arg::<String>(&a, "word")?)?),
            "dict_words" => to_value(m.dict_words(&arg::<String>(&a, "id")?, &arg::<String>(&a, "prefix")?, opt(&a, "limit").unwrap_or(200))?),
            "dict_search" => to_value(m.dict_search(&arg::<String>(&a, "id")?, &arg::<String>(&a, "text")?, opt(&a, "limit").unwrap_or(100))?),
            "commentary_chapter" => to_value(m.commentary(&arg::<String>(&a, "id")?, arg(&a, "book")?, arg(&a, "chapter")?)?),

            // ---------------------------------------------------------- notes library
            "notes_list" => {
                let lib = self.library.read().unwrap();
                Ok(json!({ "root": lib.root().to_string_lossy(), "entries": lib.list()? }))
            }
            "note_mkdir" => to_value(self.library.read().unwrap().mkdir(&arg::<String>(&a, "path")?)?),
            "note_rename" => to_value(self.library.read().unwrap().rename(&arg::<String>(&a, "from")?, &arg::<String>(&a, "to")?)?),
            "note_delete" => to_value(self.library.read().unwrap().delete(&arg::<String>(&a, "path")?)?),
            "note_exists" => to_value(self.library.read().unwrap().exists(&arg::<String>(&a, "path")?)?),
            "note_stat" => to_value(self.library.read().unwrap().stat(&arg::<String>(&a, "path")?)?),
            "note_unique_path" => {
                to_value(self.library.read().unwrap().unique_note_path(&arg::<String>(&a, "folder")?, &arg::<String>(&a, "title")?)?)
            }

            // ---------------------------------------------------------- settings
            "settings_get" => to_value(self.settings.lock().unwrap().clone()),
            "settings_set" => {
                let new: Settings = arg(&a, "settings")?;
                let root = if new.notes_root.trim().is_empty() { self.default_notes_root.clone() } else { PathBuf::from(new.notes_root.trim()) };
                if !root.is_absolute() {
                    return Err("The notes folder must be an absolute path".into());
                }
                let lib = Library::new(&root, &self.trash_dir)?;
                self.save_settings(&new)?;
                *self.library.write().unwrap() = lib;
                *self.settings.lock().unwrap() = new;
                Ok(Value::Null)
            }

            // ---------------------------------------------------------- online
            "online_get" => {
                let service: String = arg(&a, "service")?;
                let url: String = arg(&a, "url")?;
                let s = self.settings.lock().unwrap().clone();
                let (hosts, headers): (&[&str], Vec<(String, String)>) = match service.as_str() {
                    "esv" => {
                        if s.esv_api_key.trim().is_empty() {
                            return Err("No ESV API key set. Add one in Settings → Online Bibles.".into());
                        }
                        (&["api.esv.org"], vec![("Authorization".into(), format!("Token {}", s.esv_api_key.trim()))])
                    }
                    "youversion" => {
                        if s.youversion_app_key.trim().is_empty() {
                            return Err("No YouVersion app key set. Add one in Settings → Online Bibles.".into());
                        }
                        (
                            &["api.youversion.com"],
                            vec![
                                ("X-YVP-App-Key".into(), s.youversion_app_key.trim().to_string()),
                                ("Accept".into(), "application/json".into()),
                            ],
                        )
                    }
                    "mysword" => (&["mysword.info", "www.mysword.info"], vec![]),
                    "netbible" => (&["labs.bible.org"], vec![]),
                    other => return Err(format!("Unknown service {other}")),
                };
                let host_ok = hosts.iter().any(|h| url.starts_with(&format!("https://{h}/")));
                if !host_ok {
                    return Err(format!("URL does not belong to service {service}"));
                }
                Ok(Value::String(online::get_text(&url, &headers)?))
            }
            other => Err(format!("Unknown command: {other}")),
        }
    }
}

fn to_value<T: Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(err)
}

fn arg<T: DeserializeOwned>(a: &Value, key: &str) -> Result<T> {
    let v = a.get(key).cloned().ok_or_else(|| format!("Missing argument: {key}"))?;
    serde_json::from_value(v).map_err(|e| format!("Invalid argument {key}: {e}"))
}

fn opt<T: DeserializeOwned>(a: &Value, key: &str) -> Option<T> {
    a.get(key).cloned().and_then(|v| serde_json::from_value(v).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dispatch_round_trip() {
        let base = std::env::temp_dir().join(format!("bn-core-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let core = Core::new(&base.join("cfg"), base.join("notes"), base.join("modules")).unwrap();
        assert_eq!(core.call("modules_list", json!({})).unwrap(), json!([]));
        core.write_note("A.bnote", b"x").unwrap();
        let l = core.call("notes_list", json!({})).unwrap();
        assert_eq!(l["entries"][0]["name"], "A");
        assert!(core.call("note_rename", json!({"from": "A.bnote", "to": "../B.bnote"})).is_err());
        let err = core.call("online_get", json!({"service": "esv", "url": "https://api.esv.org/v3/"})).unwrap_err();
        assert!(err.contains("ESV API key"));
        core.call("settings_set", json!({"settings": {"esvApiKey": "k", "notesRoot": base.join("n2").to_string_lossy()}})).unwrap();
        let err = core.call("online_get", json!({"service": "esv", "url": "https://evil.example/"})).unwrap_err();
        assert!(err.contains("does not belong"));
        assert_eq!(core.call("notes_list", json!({})).unwrap()["entries"], json!([]));
        let reloaded = Core::new(&base.join("cfg"), base.join("notes"), base.join("modules")).unwrap();
        assert_eq!(reloaded.call("settings_get", json!({})).unwrap()["esvApiKey"], "k");
        assert!(core.call("nope", json!({})).is_err());
    }
}
