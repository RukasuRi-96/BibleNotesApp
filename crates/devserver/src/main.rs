//! Development / test server: serves the built UI (`dist/`) and exposes the same
//! command API the desktop app uses, so the app can be driven in any browser
//! (and by automated UI tests) with real Bible modules and real note files.
//!
//!   cargo run -p biblenotes-devserver -- --data ./.devdata --port 1421 [--static dist]
//!
//! Endpoints:
//!   POST /api/call/<command>        JSON args -> JSON result
//!   GET  /api/note?path=<rel>       raw note bytes
//!   PUT  /api/note?path=<rel>       raw note bytes
//!   PUT  /api/module?name=<file>    raw module bytes (import)

use biblenotes_core::Core;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tiny_http::{Header, Method, Request, Response, Server};

fn main() {
    let mut data = PathBuf::from(".devdata");
    let mut port: u16 = 1421;
    let mut static_dir: Option<PathBuf> = None;
    let mut bundle = PathBuf::from("src-tauri/resources/modules");
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--data" => data = PathBuf::from(args.next().expect("--data <dir>")),
            "--port" => port = args.next().expect("--port <n>").parse().expect("port number"),
            "--static" => static_dir = Some(PathBuf::from(args.next().expect("--static <dir>"))),
            "--bundle" => bundle = PathBuf::from(args.next().expect("--bundle <dir>")),
            other => panic!("unknown argument {other}"),
        }
    }
    let core = Core::new(&data.join("config"), data.join("Notes"), data.join("Modules")).expect("init core");
    match core.modules.install_bundled(&bundle) {
        Ok(n) if n > 0 => eprintln!("installed {n} bundled modules"),
        Ok(_) => {}
        Err(e) => eprintln!("bundled modules: {e}"),
    }
    let server = Server::http(("127.0.0.1", port)).expect("bind");
    eprintln!("Bible Notes dev server on http://127.0.0.1:{port} (data: {})", data.display());
    for req in server.incoming_requests() {
        handle(&core, static_dir.as_deref(), req);
    }
}

fn query_param(url: &str, key: &str) -> Option<String> {
    let q = url.split_once('?')?.1;
    q.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| biblenotes_core::text::percent_decode(v))
    })
}

fn json_header() -> Header {
    Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap()
}

fn respond_json(req: Request, status: u16, v: Value) {
    let _ = req.respond(Response::from_string(v.to_string()).with_status_code(status).with_header(json_header()));
}

fn handle(core: &Core, static_dir: Option<&Path>, mut req: Request) {
    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("").to_string();
    let method = req.method().clone();

    if let Some(cmd) = path.strip_prefix("/api/call/") {
        let mut body = String::new();
        let _ = std::io::Read::read_to_string(req.as_reader(), &mut body);
        let args: Value = if body.trim().is_empty() { json!({}) } else { serde_json::from_str(&body).unwrap_or(json!({})) };
        match core.call(cmd, args) {
            Ok(v) => respond_json(req, 200, v),
            Err(e) => respond_json(req, 400, json!({ "error": e })),
        }
        return;
    }
    if path == "/api/note" {
        let Some(rel) = query_param(&url, "path") else { return respond_json(req, 400, json!({"error": "path"})) };
        if method == Method::Get {
            match core.read_note(&rel) {
                Ok(bytes) => {
                    let _ = req.respond(Response::from_data(bytes));
                }
                Err(e) => respond_json(req, 404, json!({ "error": e })),
            }
        } else {
            let mut body = Vec::new();
            let _ = std::io::Read::read_to_end(req.as_reader(), &mut body);
            match core.write_note(&rel, &body) {
                Ok(()) => respond_json(req, 200, Value::Null),
                Err(e) => respond_json(req, 400, json!({ "error": e })),
            }
        }
        return;
    }
    if path == "/api/module" {
        let name = query_param(&url, "name").unwrap_or_default();
        let mut body = Vec::new();
        let _ = std::io::Read::read_to_end(req.as_reader(), &mut body);
        match core.import_module(&name, &body) {
            Ok(v) => respond_json(req, 200, v),
            Err(e) => respond_json(req, 400, json!({ "error": e })),
        }
        return;
    }

    // static files
    let Some(dir) = static_dir else {
        let _ = req.respond(Response::from_string("not found").with_status_code(404));
        return;
    };
    let rel = path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.split('/').any(|c| c == ".." || c.starts_with('.')) {
        let _ = req.respond(Response::from_string("bad path").with_status_code(400));
        return;
    }
    let file = dir.join(rel);
    let file = if file.is_file() { file } else { dir.join("index.html") };
    match std::fs::read(&file) {
        Ok(bytes) => {
            let ct = match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
                "html" => "text/html; charset=utf-8",
                "js" => "text/javascript; charset=utf-8",
                "css" => "text/css; charset=utf-8",
                "svg" => "image/svg+xml",
                "png" => "image/png",
                "json" => "application/json",
                "woff2" => "font/woff2",
                _ => "application/octet-stream",
            };
            let _ = req.respond(Response::from_data(bytes).with_header(Header::from_bytes("Content-Type", ct).unwrap()));
        }
        Err(_) => {
            let _ = req.respond(Response::from_string("not found").with_status_code(404));
        }
    }
}
