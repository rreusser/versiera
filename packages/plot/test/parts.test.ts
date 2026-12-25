/**
 * Ticket 2265 (D58 P1, P2.5): a drawing's parts, each built from one
 * template, checked against the specification so that the tests hold
 * for every ticket of epic 2263.
 *
 * 1. Complete parts (P1.5): a part a type declares in `DRAWINGS` has
 *    every attribute of its template.
 * 2. Opacity and width read what color reads (P2.5): where a paint's
 *    color may vary over the drawing, so may its opacity and width.
 *
 * Each test lists what does not comply yet, with the ticket that fixes
 * it; a ticket that fixes one removes it, and both lists are empty when
 * the epic closes.
 *
 * Run with: npx tsx test/parts.test.ts | tap-spec
 */

import test from 'tape';
import {
  PART_ATTRIBUTES,
  PROPERTY_SPEC,
  contourPart,
  fillPart,
  haloPart,
  headPart,
  linePart,
  partPropertyName,
  partPropertyNames,
  type PartAttribute,
  type PartDeclaration,
  type PartName,
  type PropertySpec,
} from '../src/declarative/properties.js';

const display = PROPERTY_SPEC.properties.filter(p => p.scope === 'display');
const byName = new Map(display.map(p => [p.name, p]));

/** The tickets of epic 2263 that build a part or fix a gap. */
const EPIC_TICKETS = new Set([2266, 2267, 2268, 2269, 2270, 2271, 2272, 2273, 2274, 2275]);

/** Whether `p` may vary over the drawing on renderer kind `kind`. */
function perSampleOn(p: PropertySpec, kind: string): boolean {
  return p.kinds?.[kind]?.perSample ?? p.perSample ?? false;
}

/** The parts a type declares, once each, over its renderer kinds. */
function declaredParts(type: string): PartDeclaration[] {
  const seen = new Map<string, PartDeclaration>();
  for (const d of PROPERTY_SPEC.drawings.filter(x => x.type === type)) {
    for (const p of d.parts ?? []) seen.set(`${p.part}:${p.prefix}`, p);
  }
  return [...seen.values()];
}

const TYPES = [...new Set(PROPERTY_SPEC.drawings.map(d => d.type))];

// ---- the templates ----

test('2265: each template writes every attribute of its part, in order, with no `only`', t => {
  const templates: Record<PartName, (prefix: string) => PropertySpec[]> = {
    line: prefix => linePart({ drawing: 'circle', prefix, group: 'Outline', what: 'it' }),
    fill: prefix => fillPart({ drawing: 'circle', prefix, group: 'Fill', what: 'it' }),
    contour: prefix =>
      contourPart({ drawing: 'scalar-field', prefix, group: 'Contours', what: 'them' }),
    halo: prefix => haloPart({ drawing: 'point', prefix, group: 'Halo', what: 'it' }),
    head: prefix => headPart({ drawing: 'line', prefix, group: 'Head', what: 'it' }),
  };
  for (const [part, make] of Object.entries(templates) as [
    PartName,
    (p: string) => PropertySpec[],
  ][]) {
    const prefix = `x-${part}`;
    const entries = make(prefix);
    t.deepEqual(
      entries.map(p => p.name),
      partPropertyNames({ part, prefix }),
      `${part}: ${PART_ATTRIBUTES[part].join(', ')}`
    );
    for (const p of entries) {
      t.ok(
        p.description.trim() !== '' && p.label.trim() !== '',
        `${p.name}: described and labeled`
      );
      t.ok(!p.label.includes(p.name), `${p.name}: its label is not its name`);
      t.equal(
        JSON.stringify(JSON.parse(JSON.stringify(p))),
        JSON.stringify(p),
        `${p.name}: plain data`
      );
    }
  }
  t.end();
});

test('2265: a template varies color, width and opacity together (D58 P2.5)', t => {
  const line = linePart({
    drawing: 'line',
    prefix: 'x',
    group: 'Line',
    what: 'it',
    perSample: true,
  });
  const contour = contourPart({
    drawing: 'scalar-field',
    prefix: 'y',
    group: 'Contours',
    what: 'them',
    perSample: true,
  });
  for (const p of [...line, ...contour].filter(p => /-(color|width|opacity)$/.test(p.name))) {
    if (/halo-/.test(p.name)) continue;
    t.equal(p.perSample, true, `${p.name}: per sample`);
  }
  const fixed = linePart({ drawing: 'line', prefix: 'x', group: 'Line', what: 'it' });
  t.deepEqual(
    fixed.filter(p => p.perSample && p.name !== 'x-dash-scale').map(p => p.name),
    [],
    'without `perSample`, none varies but the dash scale, which varies per member'
  );
  const only = linePart({
    drawing: 'line',
    prefix: 'x',
    group: 'Line',
    what: 'it',
    only: ['opacity', 'color'],
    attributes: { opacity: { default: 0.5, summary: undefined } },
  });
  t.deepEqual(
    only.map(p => [p.name, p.default]),
    [
      ['x-opacity', 0.5],
      ['x-color', '#1f77b4'],
    ],
    '`only` picks and orders the attributes; an override changes one'
  );
  t.end();
});

// ---- 1. complete parts (P1.5) ----

/**
 * The parts D58 gives a type that it does not declare yet, with the
 * ticket that completes each. A ticket that declares one in `DRAWINGS`
 * removes it here.
 */
const PENDING_PARTS: readonly { type: string; part: PartName; prefix: string; ticket: number }[] = [
  // Not pending: a point's border (`point-line-color`, `point-line-width`)
  // is built by the `line` template but never declared, since D58 P5 gives
  // it only those two (ticket 2269); test 2 checks them by name.
];

test('2265: every part a type declares has every attribute of its template (D58 P1.5)', t => {
  let declared = 0;
  for (const type of TYPES) {
    for (const part of declaredParts(type)) {
      declared++;
      t.ok(
        part.prefix.startsWith(`${type}-`) || part.prefix === type,
        `${type} ${part.part}: \`${part.prefix}\` is the type's`
      );
      for (const name of partPropertyNames(part)) {
        t.equal(byName.get(name)?.drawing, type, `${type} ${part.part}: \`${name}\``);
      }
    }
  }
  t.ok(declared > 0, `${declared} parts declared`);
  // Every kind of a type declares the same parts.
  for (const type of TYPES) {
    const kinds = PROPERTY_SPEC.drawings.filter(d => d.type === type);
    const key = (d: (typeof kinds)[number]) => JSON.stringify(d.parts ?? []);
    t.equal(new Set(kinds.map(key)).size, 1, `${type}: its kinds declare the same parts`);
  }
  t.end();
});

test('2265: the parts D58 gives that are not declared yet are listed, each with its ticket', t => {
  for (const p of PENDING_PARTS) {
    t.ok(EPIC_TICKETS.has(p.ticket), `${p.type} ${p.part}: ticket ${p.ticket} is of epic 2263`);
    t.ok(TYPES.includes(p.type), `${p.type}: a drawing type`);
    t.notOk(
      declaredParts(p.type).some(d => d.part === p.part && d.prefix === p.prefix),
      `${p.type} ${p.part} (\`${p.prefix}\`): not declared yet; once it is, remove it from PENDING_PARTS`
    );
  }
  t.end();
});

// ---- 2. opacity and width read what color reads (P2.5) ----

/**
 * Today's paints whose color is a property of another stem: a part D58
 * names by its part is painted by the type's body color until its ticket
 * gives it a color of its own. A renaming ticket removes its row.
 */
const PAINTED_BY: readonly { color: string; reads: string }[] = [];

/**
 * `<kind>: <property>`, where the property does not vary where its
 * paint's color does, with the ticket of epic 2263 that fixes it.
 */
const KNOWN_GAPS: Readonly<Record<string, number>> = {};

/** Every paint of a type: its color, and the opacity and width that go with it. */
function paints(type: string): { color: string; reads: string }[] {
  const out: { color: string; reads: string }[] = [];
  // A declared part's.
  for (const part of declaredParts(type)) {
    const attributes: readonly PartAttribute[] = PART_ATTRIBUTES[part.part];
    if (!attributes.includes('color')) continue;
    const color = partPropertyName(part.prefix, 'color');
    for (const a of ['opacity', 'width'] as const) {
      if (attributes.includes(a)) out.push({ color, reads: partPropertyName(part.prefix, a) });
    }
  }
  // By name: `<stem>-color` with `<stem>-opacity` and `<stem>-width`.
  for (const p of display.filter(p => p.drawing === type && p.name.endsWith('-color'))) {
    const stem = p.name.slice(0, -'-color'.length);
    for (const n of [`${stem}-opacity`, `${stem}-width`]) {
      if (byName.get(n)?.drawing === type) out.push({ color: p.name, reads: n });
    }
  }
  for (const row of PAINTED_BY) {
    if (byName.get(row.color)?.drawing === type) out.push(row);
  }
  return out.filter((x, i) => out.findIndex(y => y.color === x.color && y.reads === x.reads) === i);
}

test('2265: what a color may read, its opacity and width may read (D58 P2.5)', t => {
  for (const row of PAINTED_BY) {
    t.ok(
      byName.has(row.color) && byName.has(row.reads),
      `PAINTED_BY ${row.color} › ${row.reads}: both exist`
    );
  }
  const gaps = new Set<string>();
  let checked = 0;
  for (const d of PROPERTY_SPEC.drawings) {
    for (const { color, reads } of paints(d.type)) {
      checked++;
      if (!perSampleOn(byName.get(color)!, d.kind)) continue;
      const key = `${d.kind}: ${reads}`;
      if (perSampleOn(byName.get(reads)!, d.kind)) {
        t.notOk(Object.hasOwn(KNOWN_GAPS, key), `${key}: varies as \`${color}\` does`);
      } else {
        gaps.add(key);
        t.ok(
          Object.hasOwn(KNOWN_GAPS, key),
          `${key}: \`${color}\` may vary, so it must (or list it with its ticket)`
        );
      }
    }
  }
  t.ok(checked > 10, `${checked} pairs checked`);
  for (const [key, ticket] of Object.entries(KNOWN_GAPS)) {
    t.ok(gaps.has(key), `${key}: still a gap; fixed, it leaves KNOWN_GAPS`);
    t.ok(EPIC_TICKETS.has(ticket), `${key}: ticket ${ticket} is of epic 2263`);
  }
  t.end();
});
