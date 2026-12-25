#!/usr/bin/env node
// Removes comments from a tsc-built package's JavaScript (ticket 2559).
//
// tsc emits each module's comments into both its `.js` and its `.d.ts`.
// The `.d.ts` keeps them (editors show the JSDoc); the published `.js`
// drops them, which halves it. tsc's own `removeComments` cannot do this:
// it applies to both files, and it also drops the comments that mean
// something to a tool. So the build runs tsc as before, then this script
// over `dist/`, which keeps
//
//   - license notices: `/*!`, `//!`, `@license`, `@preserve`;
//   - tree-shaking annotations: `@__PURE__`, `#__PURE__`,
//     `@__NO_SIDE_EFFECTS__` (without them Rollup and Vite keep a module
//     for its top-level calls, ticket 2558);
//   - bundler directives: `@vite-ignore`, `webpackIgnore` and the other
//     `webpack…`/`turbopack…` magic comments;
//   - `//# sourceMappingURL=` and `//# sourceURL=`,
//
// and rewrites each `.js.map` so the source map still maps the stripped
// file to the TypeScript. A file with nothing to strip is left as it is,
// so running it twice changes nothing.
//
// It records when it last ran in the package's
// `node_modules/.cache/strip-comments.stamp`. `scripts/build-libs.mjs`
// strips a package again when a `.js` in its `dist/` is newer than that,
// which is what a `tsc -w` (the docs' `npm run dev`) leaves behind.
//
//   node scripts/strip-comments.mjs <package dir>

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** Comments a tool reads: never stripped. */
const NOTICE_RE = /^\/[*/]!|@license\b|@preserve\b/;
const DIRECTIVE_RE =
  /^\/\*\s*([@#]__(PURE|NO_SIDE_EFFECTS|KEY)__|@vite-ignore|(webpack|turbopack)[A-Z]\w*\s*:.*)\s*\*\/$/s;
const MAP_URL_RE = /^\/\/[#@] source(Mapping)?URL=/;
const keep = comment =>
  NOTICE_RE.test(comment) || DIRECTIVE_RE.test(comment) || MAP_URL_RE.test(comment);

export function stampPath(pkgDir) {
  return join(pkgDir, 'node_modules', '.cache', 'strip-comments.stamp');
}

/** Every `.js` file under `dir` but the tests (which are not published). */
export function jsFiles(dir) {
  const out = [];
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.[cm]?js$/.test(e.name) && !/\.test\.[cm]?js$/.test(e.name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** The comment ranges `{ pos, end, text }` of a JavaScript text, in order. */
function commentRanges(text) {
  const sf = ts.createSourceFile('x.js', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const out = [];
  // Comments live in the trivia before each token: visit every token
  // (`getChildren` makes the punctuation ones too) and scan the trivia
  // before it, which holds no string, regex or template text.
  const visit = node => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode)
      return;
    const children = node.getChildren(sf);
    if (children.length === 0 || node.kind === ts.SyntaxKind.EndOfFileToken) {
      const start = node.kind === ts.SyntaxKind.EndOfFileToken ? node.end : node.getStart(sf);
      // TypeScript splits trivia at the first line break: the comments
      // before it are the previous token's trailing ones.
      const ranges = [
        ...(ts.getTrailingCommentRanges(text, node.pos) ?? []),
        ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
      ];
      for (const r of ranges) {
        if (r.pos >= node.pos && r.end <= start)
          out.push({ pos: r.pos, end: r.end, text: text.slice(r.pos, r.end) });
      }
      return;
    }
    for (const c of children) visit(c);
  };
  visit(sf);
  return out;
}

const isSpace = c => c === ' ' || c === '\t';
/** Whether two characters side by side would read as one token. */
const merges = (a, b) =>
  a !== undefined &&
  b !== undefined &&
  ((/[\w$]/.test(a) && /[\w$]/.test(b)) ||
    (/[-+*/%<>=&|!?.^]/.test(a) && /[-+*/%<>=&|!?.^]/.test(b)));

/**
 * The edits that strip a text's comments: `{ pos, end, insert }`, sorted
 * and disjoint. A line left with nothing but whitespace goes whole.
 */
function stripEdits(text) {
  const comments = commentRanges(text).filter(c => !keep(c.text));
  const lineStart = i => text.lastIndexOf('\n', i - 1) + 1;
  const lineEnd = i => {
    const n = text.indexOf('\n', i);
    return n < 0 ? text.length : n;
  };
  const edits = [];
  for (let i = 0; i < comments.length; ) {
    // The comments that share lines with this one.
    const ls = lineStart(comments[i].pos);
    let le = lineEnd(comments[i].end);
    let j = i + 1;
    while (j < comments.length && comments[j].pos < le) {
      le = lineEnd(comments[j].end);
      j++;
    }
    const group = comments.slice(i, j);
    let rest = '';
    let at = ls;
    for (const c of group) {
      rest += text.slice(at, c.pos);
      at = c.end;
    }
    rest += text.slice(at, le);
    if (rest.trim() === '') {
      edits.push({ pos: ls, end: Math.min(le + 1, text.length), insert: '' });
    } else {
      for (const c of group) {
        let pos = c.pos;
        let end = c.end;
        const trailing = text.slice(end, lineEnd(end)).trim() === '';
        // A trailing comment takes the whitespace before it; one between
        // tokens takes the whitespace around it, and leaves one space if
        // it had space on both sides or the tokens would run together.
        const prevEnd = edits.length ? edits[edits.length - 1].end : 0;
        while (pos > prevEnd && isSpace(text[pos - 1])) pos--;
        const spaceBefore = pos < c.pos;
        let insert = '';
        if (!trailing) {
          while (end < text.length && isSpace(text[end])) end++;
          const spaceAfter = end > c.end;
          if ((spaceBefore && spaceAfter) || merges(text[pos - 1], text[end])) insert = ' ';
        }
        // A newline inside a removed comment ends a statement (ASI).
        if (c.text.includes('\n') && !trailing) insert = '\n';
        edits.push({ pos, end, insert });
      }
    }
    i = j;
  }
  return edits;
}

// ── Source maps ─────────────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = Object.fromEntries([...B64].map((c, i) => [c, i]));

function decodeMappings(mappings) {
  const lines = [];
  const state = [0, 0, 0, 0, 0];
  for (const line of mappings.split(';')) {
    const segs = [];
    state[0] = 0;
    if (line) {
      for (const seg of line.split(',')) {
        const fields = [];
        let value = 0;
        let shift = 0;
        for (const ch of seg) {
          const d = B64_INDEX[ch];
          value += (d & 31) << shift;
          if (d & 32) shift += 5;
          else {
            fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
            value = 0;
            shift = 0;
          }
        }
        const s = [];
        for (let k = 0; k < fields.length; k++) s.push((state[k] += fields[k]));
        segs.push(s);
      }
    }
    lines.push(segs);
  }
  return lines;
}

function encodeVlq(n) {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let d = v & 31;
    v >>>= 5;
    if (v) d |= 32;
    out += B64[d];
  } while (v);
  return out;
}

function encodeMappings(lines) {
  const state = [0, 0, 0, 0, 0];
  return lines
    .map(segs => {
      state[0] = 0;
      return segs
        .map(s =>
          s
            .map((v, k) => {
              const delta = v - state[k];
              state[k] = v;
              return encodeVlq(delta);
            })
            .join('')
        )
        .join(',');
    })
    .join(';');
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

/** Moves a map's generated positions through the edits. */
function remap(map, oldText, newText, edits) {
  const oldStarts = lineStarts(oldText);
  const newStarts = lineStarts(newText);
  const lines = decodeMappings(map.mappings);
  const out = newStarts.map(() => []);
  let e = 0;
  let shift = 0;
  // Generated positions in order, so the edits are walked once.
  for (let line = 0; line < lines.length; line++) {
    for (const seg of lines[line].sort((a, b) => a[0] - b[0])) {
      const offset = (oldStarts[line] ?? oldText.length) + seg[0];
      while (e < edits.length && edits[e].end <= offset) {
        shift += edits[e].insert.length - (edits[e].end - edits[e].pos);
        e++;
      }
      if (e < edits.length && edits[e].pos <= offset && offset < edits[e].end) continue;
      const at = offset + shift;
      let lo = 0;
      let hi = newStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (newStarts[mid] <= at) lo = mid;
        else hi = mid - 1;
      }
      out[lo].push([at - newStarts[lo], ...seg.slice(1)]);
    }
  }
  while (out.length && out[out.length - 1].length === 0) out.pop();
  return { ...map, mappings: encodeMappings(out) };
}

// ── Files ───────────────────────────────────────────────────────────────

/** Strips one file and its map; returns whether it changed. */
export function stripFile(file) {
  const text = readFileSync(file, 'utf8');
  const edits = stripEdits(text);
  if (edits.length === 0) return false;
  let out = '';
  let at = 0;
  for (const ed of edits) {
    out += text.slice(at, ed.pos) + ed.insert;
    at = ed.end;
  }
  out += text.slice(at);
  const m = out.match(/\/\/# sourceMappingURL=([^\s]+)\s*$/);
  if (m && !m[1].startsWith('data:')) {
    const mapFile = join(file, '..', m[1]);
    const map = JSON.parse(readFileSync(mapFile, 'utf8'));
    writeFileSync(mapFile, JSON.stringify(remap(map, text, out, edits)));
  }
  writeFileSync(file, out);
  return true;
}

/** Strips every `.js` in a package's `dist/` and writes its stamp. */
export function stripPackage(pkgDir) {
  const dist = join(pkgDir, 'dist');
  let changed = 0;
  let before = 0;
  let after = 0;
  for (const f of jsFiles(dist)) {
    before += statSync(f).size;
    if (stripFile(f)) changed++;
    after += statSync(f).size;
  }
  const stamp = stampPath(pkgDir);
  mkdirSync(join(stamp, '..'), { recursive: true });
  writeFileSync(stamp, `${new Date().toISOString()}\n`);
  return { changed, before, after };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = resolve(process.argv[2] ?? '.');
  const { changed, before, after } = stripPackage(dir);
  const kB = n => `${(n / 1000).toFixed(1)} kB`;
  console.log(
    `strip-comments: ${changed} file(s) in ${dir.split(/[\\/]/).pop()}/dist, ${kB(before)} → ${kB(after)}`
  );
}
