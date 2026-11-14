// Rendering MySword scripture markup (GBF-like tags + a little HTML) safely.
//
//   <WG26> <WH157>   Strong's numbers       <WT...>  morphology
//   <FI>..<Fi>       italic (added words)   <FR>..<Fr>  words of Jesus
//   <FU>..<Fu>       underline              <FO>..<Fo>  OT quotation
//   <RF>..<Rf>       translator note        <TS>..<Ts> / <TS1-3>  heading
//   <CM>             paragraph end          <CL>  line break
// Any other tag is dropped, so module text can never inject markup into the app.

export interface RenderOptions {
  strongs: boolean;
  redLetter: boolean;
  notes: boolean;
}

export interface RenderedVerse {
  headings: string[];
  html: string;
  /** verse ends a paragraph (<CM> at the end) */
  paragraphEnd: boolean;
}

export interface VerseRule {
  re: RegExp;
  replacement: string;
}

const ruleCache = new Map<string, VerseRule[]>();

/** Compile MySword "VerseRules" (newline-separated `regex<TAB>replacement`). */
export function compileVerseRules(src: string | null | undefined): VerseRule[] {
  if (!src) return [];
  const cached = ruleCache.get(src);
  if (cached) return cached;
  const out: VerseRule[] = [];
  for (const line of src.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    try {
      out.push({ re: new RegExp(line.slice(0, tab), 'g'), replacement: line.slice(tab + 1) });
    } catch {
      /* unsupported Java regex syntax – skip */
    }
  }
  ruleCache.set(src, out);
  return out;
}

export function applyVerseRules(text: string, rules: VerseRule[]): string {
  let t = text;
  for (const r of rules) t = t.replace(r.re, r.replacement);
  return t;
}

const SAFE_STYLE = /^\s*(font-size|font-style|font-weight|font-variant|text-transform|color)\s*:\s*[#\w\s.,%-]+\s*$/i;

function safeStyle(style: string): string {
  return style
    .split(';')
    .filter((d) => d.trim() && SAFE_STYLE.test(d))
    .join(';');
}

function escapeAttr(s: string) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text chunk from a module: may contain entities; must not contain markup. */
function cleanText(s: string) {
  return s.replace(/>/g, '&gt;').replace(/&(?![a-zA-Z]{2,8};|#\d{1,6};|#x[0-9a-fA-F]{1,6};)/g, '&amp;');
}

const HTML_TAGS = new Set(['i', 'b', 'em', 'strong', 'u', 'sup', 'sub', 'small', 'span', 'br']);

export function renderVerse(raw: string, opts: RenderOptions, rules: VerseRule[] = []): RenderedVerse {
  const text = rules.length ? applyVerseRules(raw, rules) : raw;
  const headings: string[] = [];
  let html = '';
  let paragraphEnd = false;

  // capture state for notes / headings
  let capture: 'note' | 'heading' | null = null;
  let captured = '';
  const openStack: string[] = [];

  const emit = (s: string) => {
    if (capture) captured += s;
    else html += s;
  };

  const re = /<([^<>]*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) emit(cleanText(text.slice(last, m.index)));
    last = re.lastIndex;
    const tag = m[1].trim();
    const name = tag.split(/[\s=]/)[0];

    // Strong's numbers
    const sm = /^W([GH])(\d+)([a-z]?)$/.exec(name);
    if (sm) {
      if (opts.strongs && !capture) {
        const id = `${sm[1]}${parseInt(sm[2], 10)}`;
        html += `<sup class="sn" data-s="${id}">${id}</sup>`;
      }
      continue;
    }
    if (/^WT/.test(name)) continue; // morphology

    switch (name) {
      case 'FI':
        emit('<i class="add">');
        continue;
      case 'Fi':
        emit('</i>');
        continue;
      case 'FR':
        emit(opts.redLetter ? '<span class="wj">' : '<span>');
        continue;
      case 'Fr':
      case 'Fu':
      case 'Fo':
        emit('</span>');
        continue;
      case 'FU':
        emit('<span class="u">');
        continue;
      case 'FO':
        emit('<span class="ot">');
        continue;
      case 'CL':
        emit('<br>');
        continue;
      case 'CM':
        if (text.slice(last).replace(/<[^>]*>/g, '').trim() === '') paragraphEnd = true;
        else emit('<br>');
        continue;
      case 'RF':
        if (!capture) {
          capture = 'note';
          captured = '';
        }
        continue;
      case 'Rf':
        if (capture === 'note') {
          if (opts.notes) html += `<sup class="note" data-note="${escapeAttr(captured)}">✱</sup>`;
          capture = null;
        }
        continue;
      case 'Ts':
        if (capture === 'heading') {
          headings.push(captured);
          capture = null;
        }
        continue;
    }
    if (/^TS\d?$/.test(name)) {
      if (!capture) {
        capture = 'heading';
        captured = '';
      }
      continue;
    }
    if (/^(PF|PI)\d*$/.test(name) || name === 'CI' || name === 'Ci') continue;

    // a little real HTML is allowed (used by some modules and VerseRules)
    const hm = /^(\/?)([a-zA-Z]+)\b([^]*)$/.exec(tag);
    if (hm && HTML_TAGS.has(hm[2].toLowerCase())) {
      const tn = hm[2].toLowerCase();
      if (hm[1]) {
        if (tn !== 'br') emit(`</${tn}>`);
        continue;
      }
      if (tn === 'br') {
        emit('<br>');
        continue;
      }
      let attrs = '';
      if (tn === 'span') {
        const st = /style\s*=\s*(['"])(.*?)\1/i.exec(hm[3]);
        if (st) {
          const s = safeStyle(st[2]);
          if (s) attrs = ` style="${escapeAttr(s)}"`;
        }
      }
      emit(`<${tn}${attrs}>`);
      openStack.push(tn);
      continue;
    }
    // unknown tag: dropped
  }
  if (last < text.length) emit(cleanText(text.slice(last)));
  if (capture === 'heading' && captured) headings.push(captured);
  return { headings, html: balance(html), paragraphEnd };
}

/** Close unclosed inline tags so a verse never breaks the surrounding layout. */
function balance(html: string): string {
  const stack: string[] = [];
  const re = /<(\/?)([a-z]+)[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tn = m[2];
    if (tn === 'br') continue;
    if (m[1]) {
      const i = stack.lastIndexOf(tn);
      if (i >= 0) stack.splice(i, 1);
    } else stack.push(tn);
  }
  return html + stack.reverse().map((t) => `</${t}>`).join('');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** Plain text of a verse for copying / inserting into notes (no notes, headings, tags). */
export function plainVerse(raw: string, rules: VerseRule[] = []): string {
  const text = rules.length ? applyVerseRules(raw, rules) : raw;
  let out = '';
  let skip = 0;
  const re = /<([^<>]*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!skip) out += text.slice(last, m.index);
    last = re.lastIndex;
    const name = m[1].trim().split(/[\s=]/)[0];
    if (name === 'RF' || /^TS\d?$/.test(name)) skip++;
    else if ((name === 'Rf' || name === 'Ts') && skip) skip--;
    else if (!skip && (name === 'CM' || name === 'CL' || name.toLowerCase() === 'br' || name.toLowerCase() === 'br/')) out += ' ';
  }
  if (!skip) out += text.slice(last);
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

/** Very small HTML sanitizer for dictionary / commentary content from modules. */
export function sanitizeModuleHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement;
  const allowed = new Set([
    'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'sup', 'sub', 'small', 'span', 'div', 'ul', 'ol', 'li', 'a',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'blockquote', 'hr', 'font',
  ]);
  const walk = (el: Element) => {
    for (const child of [...el.children]) {
      const tn = child.tagName.toLowerCase();
      if (!allowed.has(tn)) {
        if (['script', 'style', 'iframe', 'object', 'embed', 'img', 'svg', 'math', 'link', 'meta'].includes(tn)) {
          child.remove();
        } else {
          walk(child);
          child.replaceWith(...child.childNodes);
        }
        continue;
      }
      for (const attr of [...child.attributes]) {
        const n = attr.name.toLowerCase();
        if (n === 'href' && tn === 'a') {
          const v = attr.value.trim();
          if (!v.startsWith('#')) child.setAttribute('href', '#');
          continue;
        }
        if (n === 'class' || n === 'type' || n === 'colspan' || n === 'rowspan') continue;
        if (n === 'style') {
          const s = safeStyle(attr.value);
          if (s) child.setAttribute('style', s);
          else child.removeAttribute('style');
          continue;
        }
        if (n === 'color' && tn === 'font') continue;
        child.removeAttribute(attr.name);
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

export type ModuleLink =
  | { kind: 'strong'; id: string }
  | { kind: 'dict'; word: string }
  | { kind: 'verse'; book: number; chapter: number; verse: number };

/**
 * Interpret links found in MySword dictionary/commentary HTML:
 *   #sG25 / #G25 (Strong's), #dWord (dictionary word), #b43.3.16 (Bible verse)
 */
export function parseModuleLink(href: string): ModuleLink | null {
  const h = decodeURIComponent(href.replace(/^#/, ''));
  let m = /^s?([GH]\d+)[a-z]?$/i.exec(h);
  if (m) return { kind: 'strong', id: m[1].toUpperCase().replace(/^([GH])0+/, '$1') };
  m = /^b(\d+)\.(\d+)\.(\d+)/.exec(h);
  if (m) return { kind: 'verse', book: +m[1], chapter: +m[2], verse: +m[3] };
  m = /^d(.+)$/.exec(h);
  if (m) {
    const s = /^([GH])0*(\d+)$/i.exec(m[1]);
    if (s) return { kind: 'strong', id: `${s[1].toUpperCase()}${s[2]}` };
    return { kind: 'dict', word: m[1] };
  }
  return null;
}
