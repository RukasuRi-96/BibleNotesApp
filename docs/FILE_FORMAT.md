# The `.bnote` file format (version 1)

One note = one file. A `.bnote` file is a standard ZIP archive. That makes it easy to sync (OneDrive, a future Android app), back up and inspect.

| Entry | Compression | Content |
|---|---|---|
| `note.json` | deflate | metadata, text boxes, verse blocks, picture placement, view |
| `ink.bin` | deflate | all pen strokes, binary (below) |
| `assets/<id>.webp` / `.jpg` / `.png` | stored | pictures (already compressed) |

Coordinates are in *page units*: CSS pixels at 100% zoom, with the origin at the top-left of the page. The page is unbounded to the right and down.

## note.json

```jsonc
{
  "format": "biblenotes-note",
  "version": 1,
  "title": "Sunday Service",
  "created": 1794650000000,          // ms since 1970
  "modified": 1794653600000,
  "background": "ruled",             // plain | ruled | grid | dots
  "pageColor": "white",              // white | cream | dark
  "view": { "x": 0, "y": 120, "zoom": 1.25 },
  "items": [
    { "id": "t1", "type": "text", "x": 40, "y": 60, "w": 360, "h": 28, "html": "<b>Grace</b> alone" },
    { "id": "v1", "type": "text", "x": 40, "y": 140, "w": 440, "h": 96,
      "html": "<p><sup>16</sup>For God so loved the world…</p>",
      "verse": { "ref": "John 3:16", "version": "KJV", "source": "kjv.bbl.mybible",
                 "book": 43, "chapter": 3, "verses": [16] } },
    { "id": "m1", "type": "image", "x": 40, "y": 300, "w": 520, "h": 347, "asset": "a1" }
  ],
  "assets": [ { "id": "a1", "mime": "image/webp", "file": "assets/a1.webp" } ]
}
```

`html` in text items uses only simple inline formatting (`b`, `i`, `u`, `s`, `span style`, lists, `div`, `p`, `br`, `sup`). Book numbers are 1–66 in the Protestant order (Genesis = 1, Matthew = 40), the same as MySword.

## ink.bin

All integers are little-endian *varints* (7 bits per byte, high bit = more). *zigzag* maps signed to unsigned values: 0, −1, 1, −2, … → 0, 1, 2, 3, …

```
"BNI1"                       4 bytes magic
varint   strokeCount
repeat strokeCount times:
  u8     style               0 ballpoint, 1 fountain, 2 pencil, 3 highlighter
  u8     flags               bit 0: uniform-width shape, bit 1: has pen pressure, bit 2: own opacity
  u8×3   colour r, g, b
  if flags bit 2: u8 opacity (0–255; highlighter strength, otherwise the style's default)
  varint width × 10
  varint pointCount
  pointCount × (zigzag Δx, zigzag Δy)   in 1/10 page unit, relative to the previous point
                                        (the first point is relative to 0,0)
  if flags bit 1: pointCount × u8 pressure (0–255)
```

Highlighter strokes are drawn below all other ink and blended with the page like a real highlighter (multiply on light paper, screen on dark paper), so text under them stays readable. Bit 2 was added later; strokes without it are stored exactly as before. Pen strokes are rendered from points and pressure with [perfect-freehand](https://github.com/steveruizok/perfect-freehand), using the style's thinning/smoothing settings in `src/lib/ink/render.ts`. Shapes are polylines with uniform width.

A reader must ignore unknown JSON fields and unknown ZIP entries. Writers increase `version` only for incompatible changes.
