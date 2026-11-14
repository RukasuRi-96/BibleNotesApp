#!/usr/bin/env python3
"""
Builds the Bible / dictionary modules that ship with Bible Notes.

Output files are written in MySword format (SQLite, *.bbl.mybible / *.dct.mybible)
and gzip-compressed, into src-tauri/resources/modules/. On first launch the app
unpacks them into the user's module folder. File names match MySword's own
downloads, so downloading the richer MySword edition (e.g. KJV with Strong's
numbers) from inside the app simply replaces the bundled one.

Sources (all freely distributable):
  * KJV  - King James Version 1769            public domain
  * BSB  - Berean Standard Bible               CC0 / public domain (2023)
  * SCH51 - Schlachter Bibel 1951              free for non-commercial distribution
  * Strong's Greek & Hebrew dictionaries       public domain (OpenScriptures XML)

Usage:
    python3 tools/build_modules.py            # downloads into tools/.cache
    python3 tools/build_modules.py --offline  # only use files already in the cache
"""
from __future__ import annotations

import argparse
import gzip
import html
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", ".cache")
OUT = os.path.join(ROOT, "src-tauri", "resources", "modules")

SCROLLMAPPER = "https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/"
STRONGS = "https://raw.githubusercontent.com/openscriptures/strongs/master/"

SOURCES = {
    "KJV.json": SCROLLMAPPER + "KJV.json",
    "BSB.json": SCROLLMAPPER + "BSB.json",
    "GerSch.json": SCROLLMAPPER + "GerSch.json",
    "strongsgreek.xml": STRONGS + "greek/StrongsGreekDictionaryXML_1.4/strongsgreek.xml",
    "StrongHebrewG.xml": STRONGS + "hebrew/StrongHebrewG.xml",
}

BIBLES = [
    {
        "file": "KJV.json",
        "out": "kjv.bbl.mybible",
        "title": "King James Version (1769)",
        "abbr": "KJV",
        "lang": "en",
        "desc": "Authorized King James Version, 1769 Blayney edition. Words in italics were supplied by the translators.",
        "rights": "Public domain",
        "italic_brackets": True,
    },
    {
        "file": "BSB.json",
        "out": "bsb.bbl.mybible",
        "title": "Berean Standard Bible",
        "abbr": "BSB",
        "lang": "en",
        "desc": "The Berean Standard Bible, a modern English translation.",
        "rights": "Dedicated to the public domain (CC0) by Bible Hub, 2023",
        "italic_brackets": False,
    },
    {
        "file": "GerSch.json",
        "out": "gersch.bbl.mybible",
        "title": "Schlachter Bibel (1951)",
        "abbr": "SCH51",
        "lang": "de",
        "desc": "Die Heilige Schrift, übersetzt von Franz Eugen Schlachter, revidierte Ausgabe 1951.",
        "rights": "Free for non-commercial distribution",
        "italic_brackets": False,
    },
]


def fetch(name: str, offline: bool) -> str:
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    if offline:
        sys.exit(f"missing {path} (offline mode)")
    print(f"  downloading {SOURCES[name]}")
    with urllib.request.urlopen(SOURCES[name], timeout=120) as r, open(path + ".part", "wb") as f:
        shutil.copyfileobj(r, f)
    os.replace(path + ".part", path)
    return path


def details_table(cur: sqlite3.Cursor, extra_cols: str = "") -> None:
    cur.execute(
        "CREATE TABLE Details (Title NVARCHAR(255), Abbreviation NVARCHAR(50), Description TEXT, "
        "Comments TEXT, Version TEXT, VersionDate DATETIME, PublishDate DATETIME, Publisher TEXT, "
        "Author TEXT, Creator TEXT, Source TEXT, EditorialComments TEXT, Language NVARCHAR(3), "
        "RightToLeft BOOL, OT BOOL, NT BOOL, Strong BOOL" + extra_cols + ")"
    )


def finish_db(tmp: str, out_name: str) -> None:
    con = sqlite3.connect(tmp)
    con.execute("VACUUM")
    con.close()
    os.makedirs(OUT, exist_ok=True)
    dest = os.path.join(OUT, out_name + ".gz")
    with open(tmp, "rb") as src, gzip.GzipFile(dest, "wb", compresslevel=9, mtime=0) as dst:
        shutil.copyfileobj(src, dst)
    os.remove(tmp)
    print(f"  wrote {os.path.relpath(dest, ROOT)} ({os.path.getsize(dest) // 1024} KB)")


def build_bible(spec: dict, offline: bool) -> None:
    print(f"Bible {spec['abbr']}")
    data = json.load(open(fetch(spec["file"], offline), encoding="utf-8"))
    books = data["books"]
    assert len(books) == 66, f"expected 66 books, got {len(books)}"

    fd, tmp = tempfile.mkstemp(suffix=".mybible")
    os.close(fd)
    os.remove(tmp)
    con = sqlite3.connect(tmp)
    cur = con.cursor()
    details_table(cur)
    cur.execute(
        "INSERT INTO Details (Title, Abbreviation, Description, Comments, Version, Language, RightToLeft, OT, NT, Strong, Source) "
        "VALUES (?,?,?,?,?,?,0,1,1,0,?)",
        (spec["title"], spec["abbr"], spec["desc"], spec["rights"], "1.0", spec["lang"],
         "Bible Notes (bundled) - scrollmapper/bible_databases"),
    )
    cur.execute("CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture TEXT)")
    rows = []
    for bi, book in enumerate(books, start=1):
        for ch in book["chapters"]:
            for v in ch["verses"]:
                text = (v.get("text") or "").strip()
                if not text:
                    continue  # verses omitted by the translation (e.g. Mt 17:21 in BSB)
                text = html.escape(text, quote=False)
                if spec["italic_brackets"]:
                    text = re.sub(r"\[([^\]]*)\]", r"<FI>\1<Fi>", text)
                rows.append((bi, int(ch["chapter"]), int(v["verse"]), text))
    cur.executemany("INSERT INTO Bible VALUES (?,?,?,?)", rows)
    cur.execute("CREATE UNIQUE INDEX bible_key ON Bible (Book ASC, Chapter ASC, Verse ASC)")
    con.commit()
    con.close()
    print(f"  {len(rows)} verses")
    finish_db(tmp, spec["out"])


# ---------------------------------------------------------------- Strong's

def _text(el) -> str:
    return "".join(el.itertext()) if el is not None else ""


def _greek_inline(el) -> str:
    """Serialize mixed content of a Greek dictionary element into HTML."""
    out = [html.escape(el.text or "")]
    for child in el:
        tag = child.tag
        if tag == "strongsref":
            lang = "H" if child.get("language", "").upper().startswith("HEB") else "G"
            num = str(int(child.get("strongs", "0")))
            out.append(f'<a href="#{lang}{num}">{lang}{num}</a>')
        elif tag == "greek":
            out.append(f'<span class="gr">{html.escape(child.get("unicode", ""))}</span>')
        elif tag == "latin":
            out.append(f"<i>{html.escape(_text(child))}</i>")
        elif tag == "pronunciation":
            out.append(f'<i>{html.escape(child.get("strongs", ""))}</i>')
        else:
            out.append(html.escape(_text(child)))
        out.append(html.escape(child.tail or ""))
    return re.sub(r"\s+", " ", "".join(out)).strip()


def greek_entries(path: str):
    tree = ET.parse(path)
    for entry in tree.getroot().iter("entry"):
        num = int(entry.get("strongs"))
        g = entry.find("greek")
        pron = entry.find("pronunciation")
        lemma = g.get("unicode", "") if g is not None else ""
        translit = g.get("translit", "") if g is not None else ""
        parts = [
            f'<p class="lemma"><span class="gr">{html.escape(lemma)}</span> '
            f"<i>{html.escape(translit)}</i>"
            + (f' ({html.escape(pron.get("strongs", ""))})' if pron is not None else "")
            + "</p>"
        ]
        der = entry.find("strongs_derivation")
        if der is not None:
            parts.append(f"<p><b>Derivation:</b> {_greek_inline(der)}</p>")
        df = entry.find("strongs_def")
        if df is not None:
            parts.append(f"<p><b>Definition:</b> {_greek_inline(df)}</p>")
        kjv = entry.find("kjv_def")
        if kjv is not None:
            k = _greek_inline(kjv).lstrip(":-– ").strip()
            parts.append(f"<p><b>KJV:</b> {k}</p>")
        # trailing "Compare G..." text after kjv_def
        tail = []
        for child in entry:
            if child.tag == "strongsref" and child.get("strongs"):
                lang = "H" if child.get("language", "").upper().startswith("HEB") else "G"
                n = str(int(child.get("strongs")))
                tail.append(f'<a href="#{lang}{n}">{lang}{n}</a>')
        if tail:
            parts.append("<p><b>Compare:</b> " + ", ".join(tail) + "</p>")
        yield f"G{num}", lemma, translit, "".join(parts)


OSIS = "{http://www.bibletechnologies.net/2003/OSIS/namespace}"


def _hebrew_inline(el) -> str:
    out = [html.escape(el.text or "")]
    for child in el:
        tag = child.tag.replace(OSIS, "")
        if tag == "w":
            src = child.get("src")
            if src:
                n = str(int(re.sub(r"\D", "", src) or 0))
                out.append(f'<a href="#H{n}">H{n}</a>')
            else:
                lemma = child.get("lemma", "")
                xlit = child.get("xlit", "")
                if lemma:
                    out.append(f'<span class="he">{html.escape(lemma)}</span>')
                if xlit:
                    out.append(f" <i>{html.escape(xlit)}</i>")
                out.append(html.escape(_text(child)) if not lemma else "")
        elif tag == "hi":
            out.append(f"<i>{html.escape(_text(child))}</i>")
        else:
            out.append(html.escape(_text(child)))
        out.append(html.escape(child.tail or ""))
    return re.sub(r"\s+", " ", "".join(out)).strip()


def hebrew_entries(path: str):
    tree = ET.parse(path)
    for div in tree.getroot().iter(OSIS + "div"):
        if div.get("type") != "entry":
            continue
        w = div.find(OSIS + "w")
        if w is None or not w.get("ID"):
            continue
        num = int(re.sub(r"\D", "", w.get("ID")))
        lemma = w.get("lemma", "")
        xlit = w.get("xlit", "")
        pron = w.get("POS", "")
        morph = w.get("morph", "")
        parts = [
            f'<p class="lemma"><span class="he">{html.escape(lemma)}</span> <i>{html.escape(xlit)}</i>'
            + (f" ({html.escape(pron)})" if pron else "")
            + (f' <small>{html.escape(morph)}</small>' if morph else "")
            + "</p>"
        ]
        for note in div.findall(OSIS + "note"):
            kind = note.get("type")
            body = _hebrew_inline(note)
            if not body:
                continue
            label = {"exegesis": "Derivation", "explanation": "Definition", "translation": "KJV"}.get(kind)
            if label:
                parts.append(f"<p><b>{label}:</b> {body}</p>")
        lst = div.find(OSIS + "list")
        if lst is not None:
            items = [html.escape(re.sub(r"\s+", " ", _text(i)).strip()) for i in lst.findall(OSIS + "item")]
            if items:
                parts.append('<p><b>Outline:</b></p><ul class="outline">' + "".join(f"<li>{i}</li>" for i in items) + "</ul>")
        greek = []
        foreign = div.find(OSIS + "foreign")
        if foreign is not None:
            for g in foreign.findall(OSIS + "w"):
                ref = g.get("gloss", "")
                if ref.startswith("G:"):
                    n = str(int(ref[2:]))
                    if f"G{n}" not in greek:
                        greek.append(f"G{n}")
        if greek:
            parts.append("<p><b>Greek (LXX):</b> " + ", ".join(f'<a href="#{g}">{g}</a>' for g in greek) + "</p>")
        yield f"H{num}", lemma, xlit, "".join(parts)


def build_strongs(offline: bool) -> None:
    print("Strong's dictionary")
    fd, tmp = tempfile.mkstemp(suffix=".mybible")
    os.close(fd)
    os.remove(tmp)
    con = sqlite3.connect(tmp)
    cur = con.cursor()
    details_table(cur)
    cur.execute(
        "INSERT INTO Details (Title, Abbreviation, Description, Comments, Version, Language, RightToLeft, OT, NT, Strong, Source) "
        "VALUES (?,?,?,?,?,?,0,1,1,1,?)",
        ("Strong's Hebrew and Greek Dictionaries", "Strong",
         "James Strong's Exhaustive Concordance dictionaries (Hebrew 1894, Greek 1890), keyed by Strong's number.",
         "Public domain", "1.0", "en", "Bible Notes (bundled) - OpenScriptures (openscriptures/strongs)"),
    )
    cur.execute("CREATE TABLE Dictionary (relativeorder INT, word NVARCHAR(60), data TEXT)")
    rows = []
    order = 0
    for word, lemma, translit, body in list(hebrew_entries(fetch("StrongHebrewG.xml", offline))) + list(
        greek_entries(fetch("strongsgreek.xml", offline))
    ):
        order += 1
        rows.append((order, word, body))
    cur.executemany("INSERT INTO Dictionary VALUES (?,?,?)", rows)
    cur.execute("CREATE INDEX idx_word ON Dictionary (word)")
    con.commit()
    con.close()
    print(f"  {len(rows)} entries")
    finish_db(tmp, "strong.dct.mybible")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true")
    args = ap.parse_args()
    for spec in BIBLES:
        build_bible(spec, args.offline)
    build_strongs(args.offline)


if __name__ == "__main__":
    main()
