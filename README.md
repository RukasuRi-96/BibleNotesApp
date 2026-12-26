# Bible Notes

A pen-first notes app for church, built for the **Surface Pro 9** (Windows 11, x64). You write with the Surface Pen on an endless note page, like OneNote, while a Bible panel beside it shows several translations in parallel, a Strong's dictionary and a concordance. A verse goes into your notes with one tap, or you can drag it there. Notes can be copied or exported into OneNote.

![Bible Notes – handwritten notes next to KJV and NeÜ in parallel](docs/screenshot.png)

## Features

**Notes**
- Pens with real pen pressure: ballpoint, fountain and pencil styles, any colour and size. Your pens are saved like a OneNote pen gallery.
- Writes like OneNote:
  - Windows itself draws the newest bit of ink right at the pen tip, the same low-latency mechanism Edge uses ("delegated ink trail").
  - The app draws each pen sample the moment it arrives, all the way to the pen position.
  - Tiny pen jitter is filtered out (Settings → *Ink smoothing*: Off / Light / Strong).
  - The stroke never changes shape when you lift the pen.
  - While the pen hovers you see a small dot in the pen's colour, not a cross.
- Highlighters work like a real highlighter pen: they sit *under* your ink, and the words they cover stay sharp and readable. Tap the selected highlighter again to change its colour, size and **strength** (how see-through it is).
- Eraser: whole strokes or precise. The eraser on top of the Surface Pen just works.
- Lines, arrows, rectangles, ellipses and triangles. Hold Shift for straight angles and squares.
- Lasso selection: move, resize, recolour, copy, cut, duplicate and delete.
- Typed text boxes with bold, italic, underline, lists, colours and highlighting. Or just start typing anywhere.
- Pictures: insert, paste or drag-and-drop. Large photos are shrunk automatically. Tap a picture with your finger, then drag it to move it or drag the round handle at its corner to resize it (it keeps its shape).
- Zoom with Ctrl+wheel, pinch or the zoom buttons. One finger scrolls and two fingers zoom. Palm rejection ignores your hand while the pen is near the screen.
- **Finger taps:** tap a verse block, picture or text box to select it. Its toolbar (Open in Bible, edit, duplicate, copy, cut, delete) stays until you tap somewhere else.
- **The pen only writes.** It never moves or resizes verse blocks, pictures or text boxes by accident, so you can write right over a verse. Move and resize them with your finger, or with the pen while using the lasso (the lasso tool, or holding the pen's side button).
- **Touch and hold** on empty paper for *Paste*, like OneNote. It pastes text, a picture or ink you copied, right where your finger is. Right-click does the same with a mouse.
- Ruled, grid, dotted or plain paper in white, cream, dark grey or **black**. On dark or black paper your ink and typed text are shown bright, as in OneNote: black becomes white, dark blue becomes light blue, and so on.
- Unlimited undo/redo and automatic saving. You never press Save.
- **My notes**: a pop-out list of your earlier notes and folders, in **date order, newest first**. A note's date is the date in its title (new notes are named after the day, e.g. *Sunday, 22 November 2026*), otherwise the day it was made. Writing on an older note later doesn't move it. The date is shown next to each note; folders stay at the top, A–Z. It stays out of the way while you write and closes when you pick a note or start writing.
- **Move a note or folder** to another folder: its **⋯** menu → *Move to…*, then pick the folder (or *My notes (top level)*). With the mouse or pen you can also drag it onto a folder. A note keeps working while it's open; if the folder already has a note with that name, the moved one gets a number, e.g. *Title (2)*.
- **Export for OneNote:** copy the page as a picture (then Ctrl+V in OneNote), or save it as PDF or PNG. See below.

**Bible (left side, or right if you prefer)**
- The ⇄ button moves the Bible to the other side (also in Settings → Layout).
- Up to four panes, **side by side or stacked**, scrolling together.
- Each pane can be a Bible version, a **dictionary / Strong's lexicon**, a **search / concordance** or a **commentary**.
- Reads **MySword modules** (`.bbl.mybible`, `.dct.mybible`, `.cmt.mybible`), the free format of [mysword.info](https://mysword.info).
- **Built-in MySword downloader** (📚 button): one tap installs NeÜ, NET, KJV with Strong's, Elberfelder, Luther and hundreds more.
- Included out of the box: KJV, Schlachter 1951, Berean Standard Bible and Strong's Hebrew & Greek dictionaries.
- Tap verses to select them, then **Insert into note** and **tap the spot on the page where the verse should go**. With the pen, a dashed outline shows where it will land. A finger can still scroll first; Esc or *Cancel* stops. **All versions** places one block per open translation, stacked from that spot. **Copy text** / **Copy all** copy the text instead. You can also drag verses into the note.
- Verses that are not next to each other (e.g. 3 and 20) get a **.....** line between them, in the note and when copied. The reference reads *John 3:3,20*.
- **Change a placed verse's translation:** tap the version name (e.g. *KJV ▾*) at the top of the block, or the version button in its toolbar, and pick another version. The same verses are shown in that version. Undo switches back.
- **Compare versions:** tap a verse, then **Compare**, to see it in other Bible versions one below the other (or right-click / long-press a verse → *Compare verse … in other versions*). Tap the version names at the top of the pop-out to choose which versions are shown; *Settings → Compare versions* has the same choice. Each version can be inserted into the note or copied on its own, or all at once with *Insert all*. Selecting more verses while it's open adds them.
- **Copy verses as text:** *Copy text*, **Ctrl+C** with verses selected, or right-click / long-press a verse → *Copy verse as text*. You get `John 3:16 (KJV)` followed by the verse. Pasting into OneNote or Word keeps a bold reference and the verse numbers.
- Inserted verse blocks **move only by the dots (⋮⋮) at their top-left corner**. Drag them with your finger, or with the pen while holding its side button or using the lasso. Everywhere else on the block you can write and highlight freely. The corner handle makes a block wider.
- **Shrink or close a long passage** so it doesn't take up the page: the buttons at the top right of a verse block show only its first few lines, or close it down to just the reference. Tap again to open it. Notes, exports and undo keep this.
- **One verse per line**: the list button at the top of a verse block starts every verse on a new line; tap it again for a running paragraph. *Settings → Verses in notes → One verse per line* makes it the default for verses you add. Notes, exports and undo keep this.
- Tap a block to select it; its toolbar has *Open in Bible*, one verse per line, shrink, close, copy, cut, duplicate and delete.
- Show Strong's numbers and tap one for its definition. **Concordance** lists every verse with that number, grouped by book.
- Word search with `*` wildcards, "exact phrases", any/all words, and whole Bible, OT, NT or one book.
- Right-click or long-press a word for *Look up*, *Search* or *Strong's*.
- Go to a passage by typing `John 3:16`, `jn 3 16`, `1. Mose 1,1` or `Röm 8,28`. Book names can be shown in English or German.
- **ESV** online with your free key from api.esv.org.
- **YouVersion (bible.com)** versions online with a YouVersion Platform app key. Example: *Hoffnung für alle*, if YouVersion licenses it to your key.

**Light on the Surface**
- Moving and zooming the page only slides the already-drawn picture (done by the graphics chip). The ink is redrawn sharp once the page stops. That keeps scrolling smooth on battery too.
- While you write, the app draws once per screen frame. Windows draws the newest bit of ink at the pen tip in between.
- Built with [Tauri](https://tauri.app): it uses Windows' own WebView2 and a small Rust core instead of a bundled browser. The installer is about 10 MB, and the app uses much less memory than Electron apps.
- No animations or background polling. The screen is only redrawn while you draw, scroll or type.
- Bible modules are read straight from disk (SQLite) instead of being loaded into memory.

## Install (Windows)

1. Open the [latest release](https://github.com/RukasuRi-96/BibleNotesApp/releases/latest) and download `BibleNotes_<version>_x64-setup.exe`.
2. Run it. It installs for your user only, with no admin rights needed.
3. The app is not code-signed yet, so Windows SmartScreen may say *"Windows protected your PC"*. Choose **More info → Run anyway**.

After that the app **updates itself** (see [Updates](#updates)), so you only do this once.

On first start, open **📚 Modules → Download from MySword** and install the versions you want. Do this at home, because after downloading everything works offline.

### Getting the versions you asked about

| Version | How |
|---|---|
| KJV | Included. *KJV with Strong's numbers* (needed for the concordance) is one tap in Modules → Recommended |
| Schlachter 1951 | Included (also in MySword) |
| NeÜ bibel.heute | Modules → Recommended → *Neue evangelistische Übersetzung* |
| NET | Modules → Recommended → *New English Translation* |
| ESV | Copyrighted, cannot be bundled. Create a free key at **api.esv.org**, then Settings → Online Bibles → ESV. Needs internet |
| Hoffnung für alle | Copyrighted (Biblica). Register at **platform.youversion.com** for an app key, enter it in Settings → Online Bibles → YouVersion, then *Find versions* with language `de`. It appears there only if YouVersion has licensed it for your key. Needs internet |

## Using the pen

| Action | How |
|---|---|
| Write | Choose a pen in the toolbar and write |
| Change pen colour/size | Tap the selected pen again |
| Erase | Flip the pen and use its eraser, or the eraser tool (tap again for size and mode) |
| Select / move | Lasso tool (or hold the pen's side button), draw around the ink, then drag. Use the round corner handle to resize |
| Move a verse block | Drag the dots (⋮⋮) at its top-left corner with your finger. With the pen: hold the side button (or use the lasso) and drag the dots |
| Insert a verse | Select it in the Bible, tap *Insert into note*, then tap where it should go |
| Change a verse block's translation | Tap the version name (e.g. *KJV ▾*) at its top with your finger, or tap the block and use the version button in its toolbar |
| One verse per line | The list button at the top of a verse block (or in its toolbar). *Settings → Verses in notes* makes it the default |
| Shrink / close a verse block | The two buttons at its top right: *shrink* shows the first few lines, *close* shows only the reference. Tap again to open it |
| Change a verse block's width | Drag its corner square with your finger (or with the pen while using the lasso) |
| Move / resize a picture | Tap it with your finger, then drag it, or drag the round corner handle. With the pen: lasso or side button |
| Verse block options | Tap the block (finger or pen) for its toolbar: Open in Bible, copy, cut, duplicate, delete |
| Paste | Touch and hold on empty paper → *Paste* (or right-click, or Ctrl+V) |
| Lighter highlighter | Tap the selected highlighter again → *Strength* |
| Move a text box | Tap it with your finger, then drag it. With the Text or Lasso tool you can also drag the bar above it |
| Type | Text tool, then tap where you want to type – or simply start typing on the keyboard |
| Scroll / zoom | One finger / two fingers, mouse wheel / Ctrl+wheel |
| Undo / redo | Ctrl+Z / Ctrl+Y or the arrows at the top |
| Shortcuts | Ctrl+N new note · Ctrl+S save now · Ctrl+A select all · Del delete selection · Esc leave a text box · Ctrl+Home top of page |

## Updates

Every new version is published on the project's [Releases page](https://github.com/RukasuRi-96/BibleNotesApp/releases). The app looks for one shortly after it starts and then every few hours (only when there is internet; it stays quiet otherwise).

- With **Settings → Updates → Install updates automatically** on (the default), a new version is downloaded in the background and installed **when you close the app**. Next time you open it, it's the new version. A small notice at the bottom left also offers **Restart now** if you want it right away.
- Turned off, the notice only tells you a new version is there; tap **Update now** when it suits you.
- **Check for updates** in Settings looks right away.
- Your notes, pens and settings are kept. Your notes are saved before an update is installed.
- Safety: the app only downloads from this project's GitHub releases over HTTPS, and checks each installer's SHA-256 checksum (published with the release) before running it. A damaged or changed download is never installed.

## Getting notes into OneNote

Open the **Export** button (share icon, top right of the notes):

| Option | Then in OneNote |
|---|---|
| **Copy page as picture** | Click where it should go and press **Ctrl+V** |
| **Save as PDF…** | **Insert → File Printout** and pick the PDF. OneNote shows it as one long page you can write on, and it makes the text searchable |
| **Save as picture (PNG)…** | **Insert → Pictures**, or drag the file in |

On dark or black paper, *Export on white paper* (on by default) prints the note in normal colours. Untick it to keep the black look.

Real two-way sync with OneNote is not built in. It would go through Microsoft's online OneNote service (Microsoft Graph), which needs a sign-in and an app registration with Microsoft. It can be added later: one-way "Send to OneNote" is the realistic first step.

## Syncing with Nextcloud (or OneDrive)

Point the notes folder (Settings → Notes folder) at a folder inside your **Nextcloud desktop client's** sync folder. That is the recommended setup on Windows: the Nextcloud client syncs in the background, works offline (e.g. in church without Wi-Fi) and uploads when you're back online. The app works together with it:

- Notes that arrive from another device appear in *My notes* by themselves. The app watches the folder, without polling, so it costs no battery.
- If the open note was changed on another device, it is reloaded with a short notice, as long as you haven't edited it here meanwhile.
- If the same note was edited in two places, **both are kept**. Your version is saved as "Title (edited on this device …)". Nothing is overwritten.
- Temporary save files use names that Nextcloud ignores, so half-written files are never uploaded.
- Deleted notes are kept in "Deleted notes" on this device, outside the synced folder, so they are not uploaded again. Nextcloud also keeps its own deleted-files bin on the server.

For a future Android version, signing in to Nextcloud directly from the app (WebDAV with an app password) is the plan. Android's Nextcloud app doesn't keep a folder two-way in sync. The `.bnote` format already suits this: one small file per note.

## Where your files are

- Notes: `Documents\Bible Notes\Notes\*.bnote`. You can change this in Settings, for example to a OneDrive folder for backup and sync.
- Bible modules: `Documents\Bible Notes\Modules`. You can also copy MySword files there yourself.
- Deleted notes are kept in a "Deleted notes" folder in the app's data folder (`%APPDATA%\app.biblenotes.desktop`), outside the notes folder.

A `.bnote` file is a small ZIP containing `note.json` (text, verses, layout), `ink.bin` (compact binary pen strokes) and any pictures. A full page of handwriting is usually only a few kilobytes. See [docs/FILE_FORMAT.md](docs/FILE_FORMAT.md). The format is designed so a future Android version can read and write the same files.

## Development

Requirements: Node 22+, Rust (stable) and, on Windows, the WebView2 runtime (part of Windows 11).

```bash
npm install
npm run tauri dev       # run the desktop app with hot reload
npm run tauri build     # build installers into target/release/bundle
```

Project layout:

```
src/                    Svelte 5 + TypeScript UI
  lib/ink/              pen engine: input, rendering, tools, undo
  lib/notes/            .bnote format, autosave, library
  lib/bible/            book names & references, MySword markup, online sources
  lib/components/       UI components
crates/core/            Rust: MySword reader, search/concordance, notes library, HTTP
crates/devserver/       the same core over HTTP, so the UI can be tested in any browser
src-tauri/              Tauri desktop shell
tools/build_modules.py  builds the bundled Bible modules
tests/unit, tests/e2e   unit tests and browser tests with simulated pen input
```

Tests:

```bash
npm run check && npm test && npm run test:rust
npm run build && cargo run -p biblenotes-devserver -- --data /tmp/bn --port 1499 --static dist
npm run e2e             # in a second terminal; needs Playwright + Chromium
```

The e2e tests expect *KJV with Strong's numbers* to be installed in the dev data folder, so the concordance checks have data. Install it with the in-app downloader first.

CI (`.github/workflows/build.yml`) runs all tests and builds the Windows installer on every push. Each build of the default branch gets the version `0.2.<run number>` and, once the tests pass, is published as a GitHub release with the installers and a `latest.json` (version, notes, installer name, SHA-256, size). Installed apps read `releases/latest/download/latest.json` to update themselves (`crates/core/src/update.rs`).

### Ideas for later
- Sync with an Android version. Tauri 2 also targets Android, and `crates/core` plus the `.bnote` format can be reused as they are.
- Export a note as PDF, handwriting-to-text, verse highlights inside the Bible panel.

## Licences of included texts
- King James Version: public domain.
- Berean Standard Bible: dedicated to the public domain (CC0).
- Schlachter 1951: free for non-commercial use.
- Strong's dictionaries (OpenScriptures): public domain.

Modules downloaded from MySword belong to their publishers. Each module's ⓘ button shows its copyright notice.
