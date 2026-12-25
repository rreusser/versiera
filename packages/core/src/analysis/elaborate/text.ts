/** A string's parts and holes (D52 §6), and what is computed on them alone. */

import type { FormatHole, Hole, LiveHole, StringValue, TextHole } from './values.js';
import { isHoleFormat, type DrawingArg, type HoleTexts, type Node } from '../ir.js';

/** A text chosen when it runs, of those it may be. */
export const isTextHole = (h: Hole): h is TextHole => 'of' in h && h.of !== 'live';

export const isLiveHole = (h: Hole): h is LiveHole => 'of' in h && h.of === 'live';

/** Whether a string holds an editable string's text. */
export const isLive = (s: StringValue): boolean => s.holes.some(isLiveHole);

/** A number `format` writes. */
export const isFormatHole = (h: Hole): h is FormatHole => 'format' in h;

export const holeNode = (h: Hole): Node<object> => ('op' in h ? h : h.at);

/** As `DrawingArg.texts`, when a hole is a text or has a format. */
export const holeTexts = (holes: readonly Hole[]): { texts?: HoleTexts } =>
  holes.some(h => !('op' in h))
    ? {
        texts: holes.map(h => ('of' in h ? h.of : isFormatHole(h) ? { format: h.format } : null)),
      }
    : {};

/** `s` with its text hole `k` read as `text`, the next hole's number where that is null. */
export function fillHole(s: StringValue, k: number, text: string | null): StringValue {
  // A number in the next hole that is not chosen goes with it.
  const last = text !== null && (s.holes[k] as TextHole).of.includes(null) ? k + 1 : k;
  const around = s.parts[k] + (text ?? '') + s.parts.slice(k + 1, last + 2).join('');
  return {
    kind: 'string',
    written: s.written,
    parts: [...s.parts.slice(0, k), around, ...s.parts.slice(last + 2)],
    holes: s.holes.filter((_, j) => j < k || j > last),
  };
}

/** A place in a string: a number, a text, or one of some texts with a number among them. */
export interface Place {
  text?: TextHole | LiveHole;
  number?: Node<object>;
  /** How `format` writes the number. */
  format?: string;
}

const numberPlace = (h: Hole): Place => ({
  number: holeNode(h),
  ...(isFormatHole(h) ? { format: h.format } : {}),
});

/** A string's holes as places: a text hole that may show the next hole's number is one with it. */
export function placesOf(s: StringValue): { parts: readonly string[]; places: readonly Place[] } {
  const parts = [s.parts[0]];
  const places: Place[] = [];
  for (let k = 0; k < s.holes.length; k++) {
    const h = s.holes[k];
    if (!('of' in h)) places.push(numberPlace(h));
    else if (isTextHole(h) && h.of.includes(null))
      places.push({ text: h, ...numberPlace(s.holes[++k]) });
    else places.push({ text: h });
    parts.push(s.parts[k + 1]);
  }
  return { parts, places };
}

/** The most strings a joined one is written out as (`StringValue.oneOf`). */
export const JOINED_CHOICES_MAX = 64;

/** Strings one after another. */
export function joinedStrings(strings: readonly StringValue[], written: string): StringValue {
  const parts = [...strings[0].parts];
  const holes = [...strings[0].holes];
  for (const t of strings.slice(1)) {
    parts[parts.length - 1] += t.parts[0];
    parts.push(...t.parts.slice(1));
    holes.push(...t.holes);
  }
  const choices = strings.reduce((n, t) => n * (t.oneOf?.strings.length ?? 1), 1);
  const k = strings.findIndex(t => t.oneOf);
  if (k < 0 || choices > JOINED_CHOICES_MAX) return { kind: 'string', parts, holes, written };
  const { at, strings: each } = strings[k].oneOf!;
  const around = (s: StringValue) =>
    joinedStrings([...strings.slice(0, k), s, ...strings.slice(k + 1)], written);
  return { kind: 'string', parts, holes, written, oneOf: { at, strings: each.map(around) } };
}

/** A string as a drawing's argument. */
export function stringArg(v: StringValue): Extract<DrawingArg<object>, { slot: 'string' }> {
  if (v.holes.length === 0) return { slot: 'string', value: v.parts.join('') };
  return {
    slot: 'string',
    value: v.written,
    parts: v.parts,
    holes: v.holes.map(holeNode),
    ...holeTexts(v.holes),
  };
}

/** The string a drawing's argument holds. */
export function argString(a: Extract<DrawingArg<object>, { slot: 'string' }>): StringValue {
  return {
    kind: 'string',
    parts: a.parts ?? [a.value],
    holes: (a.holes ?? []).map((node, k): Hole => {
      const of = a.texts?.[k];
      if (of === 'live') return { at: node, of };
      if (isHoleFormat(of)) return { at: node, format: of.format };
      return of ? { at: node, of } : node;
    }),
    written: a.value,
  };
}
