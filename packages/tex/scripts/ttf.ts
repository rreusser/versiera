/**
 * A minimal TrueType reader for the glyph table generator (ticket 0622,
 * from the ticket 0616 spike). Build-time only: nothing in `src/` uses it.
 *
 * Reads cmap (formats 4 and 12), head, hhea, hmtx, maxp, loca and glyf
 * (simple and composite glyphs), and the name table's Windows (UTF-16)
 * strings for the font's copyright and license (ticket 1231). `glyph(codePoint)` gives the advance
 * and the contours as quadratic path commands in font units, y up.
 * KaTeX's fonts are TrueType (quadratic) with 1000 units per em.
 */

/** One path command, absolute font units: move, line, quadratic, close. */
export type PathCommand =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['Z'];

export interface TtfGlyph {
  advance: number;
  path: PathCommand[];
}

export interface Ttf {
  unitsPerEm: number;
  glyph(codePoint: number): TtfGlyph | undefined;
  /** A name-table string (0 copyright, 13 license, 14 license URL), or undefined. */
  name(nameId: number): string | undefined;
}

interface Point {
  x: number;
  y: number;
  on: boolean;
}

export function readTtf(bytes: Uint8Array): Ttf {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u8 = (o: number) => dv.getUint8(o);
  const u16 = (o: number) => dv.getUint16(o);
  const i16 = (o: number) => dv.getInt16(o);
  const u32 = (o: number) => dv.getUint32(o);
  const tables: Record<string, number> = {};
  for (let i = 0; i < u16(4); i++) {
    const o = 12 + 16 * i;
    const tag = String.fromCharCode(u8(o), u8(o + 1), u8(o + 2), u8(o + 3));
    tables[tag] = u32(o + 8);
  }
  for (const t of ['cmap', 'head', 'hhea', 'hmtx', 'loca', 'glyf', 'maxp']) {
    if (tables[t] === undefined) throw new Error(`ttf: no ${t} table`);
  }
  const unitsPerEm = u16(tables.head + 18);
  const longLoca = i16(tables.head + 50) === 1;
  const numGlyphs = u16(tables.maxp + 4);
  const numHMetrics = u16(tables.hhea + 34);

  // cmap: code point → glyph id.
  const cmap = new Map<number, number>();
  for (let i = 0; i < u16(tables.cmap + 2); i++) {
    const rec = tables.cmap + 4 + 8 * i;
    const platform = u16(rec);
    const encoding = u16(rec + 2);
    if (!(platform === 3 && (encoding === 1 || encoding === 10)) && platform !== 0) continue;
    const sub = tables.cmap + u32(rec + 4);
    const format = u16(sub);
    if (format === 4) {
      const segX2 = u16(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const offsets = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const end = u16(ends + s);
        const start = u16(starts + s);
        const delta = i16(deltas + s);
        const ro = u16(offsets + s);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g: number;
          if (ro === 0) g = (c + delta) & 0xffff;
          else {
            g = u16(offsets + s + ro + 2 * (c - start));
            if (g !== 0) g = (g + delta) & 0xffff;
          }
          if (g && !cmap.has(c)) cmap.set(c, g);
        }
      }
    } else if (format === 12) {
      const groups = u32(sub + 12);
      for (let k = 0; k < groups; k++) {
        const o = sub + 16 + 12 * k;
        const start = u32(o);
        const end = u32(o + 4);
        const g0 = u32(o + 8);
        for (let c = start; c <= end; c++) if (!cmap.has(c)) cmap.set(c, g0 + c - start);
      }
    }
  }

  const advance = (g: number) => u16(tables.hmtx + 4 * Math.min(g, numHMetrics - 1));
  const loca = (g: number) => (longLoca ? u32(tables.loca + 4 * g) : 2 * u16(tables.loca + 2 * g));

  function contours(g: number, depth = 0): Point[][] {
    if (g >= numGlyphs || depth > 8) return [];
    const start = loca(g);
    if (loca(g + 1) <= start) return [];
    const o = tables.glyf + start;
    const nc = i16(o);
    if (nc >= 0) {
      const endPts: number[] = [];
      for (let k = 0; k < nc; k++) endPts.push(u16(o + 10 + 2 * k));
      const nPts = nc ? endPts[nc - 1] + 1 : 0;
      let p = o + 10 + 2 * nc;
      p += 2 + u16(p); // instructions
      const flags: number[] = [];
      while (flags.length < nPts) {
        const f = u8(p++);
        flags.push(f);
        if (f & 8) for (let r = u8(p++); r > 0; r--) flags.push(f);
      }
      const coords = (short: number, same: number) => {
        const out: number[] = [];
        let v = 0;
        for (const f of flags) {
          if (f & short) {
            const d = u8(p++);
            v += f & same ? d : -d;
          } else if (!(f & same)) {
            v += i16(p);
            p += 2;
          }
          out.push(v);
        }
        return out;
      };
      const xs = coords(2, 16);
      const ys = coords(4, 32);
      const out: Point[][] = [];
      let s = 0;
      for (const e of endPts) {
        const c: Point[] = [];
        for (let k = s; k <= e; k++) c.push({ x: xs[k], y: ys[k], on: (flags[k] & 1) === 1 });
        out.push(c);
        s = e + 1;
      }
      return out;
    }
    // A composite glyph.
    const out: Point[][] = [];
    let p = o + 10;
    for (;;) {
      const flags = u16(p);
      const gi = u16(p + 2);
      p += 4;
      let dx: number;
      let dy: number;
      if (flags & 1) {
        dx = i16(p);
        dy = i16(p + 2);
        p += 4;
      } else {
        dx = dv.getInt8(p);
        dy = dv.getInt8(p + 1);
        p += 2;
      }
      if (!(flags & 2)) throw new Error('ttf: point-matched composite not supported');
      const f2 = (q: number) => i16(q) / 16384;
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & 8) {
        a = d = f2(p);
        p += 2;
      } else if (flags & 0x40) {
        [a, d] = [f2(p), f2(p + 2)];
        p += 4;
      } else if (flags & 0x80) {
        [a, b, c, d] = [f2(p), f2(p + 2), f2(p + 4), f2(p + 6)];
        p += 8;
      }
      for (const ct of contours(gi, depth + 1)) {
        out.push(ct.map(q => ({ x: a * q.x + c * q.y + dx, y: b * q.x + d * q.y + dy, on: q.on })));
      }
      if (!(flags & 0x20)) break;
    }
    return out;
  }

  /** Contours → commands; each contour starts on an on-curve point and ends on it. */
  function pathOf(cs: Point[][]): PathCommand[] {
    const out: PathCommand[] = [];
    for (const c of cs) {
      if (c.length === 0) continue;
      const k0 = c.findIndex(q => q.on);
      let start: Point;
      let pts: Point[];
      if (k0 < 0) {
        start = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, on: true };
        pts = [...c.slice(1), c[0]];
      } else {
        start = c[k0];
        pts = [...c.slice(k0 + 1), ...c.slice(0, k0)];
      }
      out.push(['M', start.x, start.y]);
      let ctrl: Point | null = null;
      for (const q of [...pts, start]) {
        if (q.on) {
          out.push(ctrl ? ['Q', ctrl.x, ctrl.y, q.x, q.y] : ['L', q.x, q.y]);
          ctrl = null;
        } else if (ctrl) {
          out.push(['Q', ctrl.x, ctrl.y, (ctrl.x + q.x) / 2, (ctrl.y + q.y) / 2]);
          ctrl = q;
        } else ctrl = q;
      }
      out.push(['Z']);
    }
    return out;
  }

  // name: Windows (platform 3) UTF-16BE strings, by name id.
  const names = new Map<number, string>();
  if (tables.name !== undefined) {
    const base = tables.name;
    const strings = base + u16(base + 4);
    for (let i = 0; i < u16(base + 2); i++) {
      const rec = base + 6 + 12 * i;
      if (u16(rec) !== 3 || names.has(u16(rec + 6))) continue;
      const length = u16(rec + 8);
      const start = strings + u16(rec + 10);
      let text = '';
      for (let k = 0; k < length; k += 2) text += String.fromCharCode(u16(start + k));
      names.set(u16(rec + 6), text);
    }
  }

  return {
    unitsPerEm,
    name: id => names.get(id),
    glyph(cp) {
      const g = cmap.get(cp);
      return g === undefined ? undefined : { advance: advance(g), path: pathOf(contours(g)) };
    },
  };
}
