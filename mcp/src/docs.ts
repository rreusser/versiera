/**
 * The `docs` tool (ticket 2876): the site's reference, guide and gallery
 * (`dist/docs.json`, written by the build), and what the code itself
 * knows: the functions, the display properties and the limits.
 */
import { readFileSync } from 'node:fs';
import { catalog, FUNCTION_GROUPS } from '../../packages/core/dist/main.js';
import { LIMITS, type Limit } from '../../packages/core/dist/analysis/limits.js';
import properties from '../../packages/plot/dist/properties.json' with { type: 'json' };
import { CONTEXT } from './check.ts';

interface Topic {
  topic: string;
  title: string;
  summary: string;
  text: string;
}

/** What a model gets wrong first, and where to read on. */
export const PRIMER = `A plot is JSON: {"view": {...}, "cells": [...]}. Every key is optional.
Example:
{
  "view": { "x-range": [-6, 6], "y-range": [-2, 2] },
  "cells": [
    { "text": "# Damped wave" },
    { "value": "k := 0.2", "slider": { "min": 0, "max": 1 } },
    { "value": "f(x) := exp(-k * abs(x)) * cos(3 * x)" },
    { "value": "y = f(x)", "display": { "line-color": "#1f77b4" } },
    { "value": "(1, f(1))" }
  ]
}
- A cell's "value" is one statement. There is no plot type: what is drawn follows from the value.
- ":=" defines a name (number, function, point, list); "=" is an equation to draw.
- Write every multiplication: 2 * x, not 2x. Powers are ^ or **.
- y = f(x) is a curve; an equation such as x^2 + y^2 = 1 is an implicit curve; an expression in x and y is a color field; one in z is a complex field.
- { (cos(t), sin(t)) : 0 <= t <= 2 * pi } is a parametric curve. (1, 2) is a point.
- The free names are x, y and z (z = x + i*y). Any other name needs a cell that defines it.
- The FIRST cell is drawn on top: put curves and points before a field, or it covers them.`;

const list = (items: { topic: string; title: string; summary: string }[]) =>
  items.map(t => `- ${t.topic}: ${t.title}${t.summary ? `. ${t.summary}` : ''}`).join('\n');

function functionTopics(): Topic[] {
  const entries = catalog(CONTEXT.registry);
  const own = entries.map(e => {
    const calls = e.calls?.length ? e.calls.join(', ') : e.name;
    return {
      topic: `functions/${e.name}`,
      title: calls,
      summary: e.summary ?? '',
      text: [
        `${calls}: ${e.description ?? e.summary ?? e.kind}`,
        e.documentation !== e.description ? e.documentation : undefined,
        e.realDomain && `Defined for: ${e.realDomain}`,
        e.sample &&
          `Example: ${e.sample.map(s => (typeof s === 'string' ? s : JSON.stringify(s))).join('; ')}`,
      ]
        .filter(Boolean)
        .join('\n'),
    };
  });
  const grouped = FUNCTION_GROUPS.map(g => {
    const calls = entries.filter(e => e.group === g.id).map(e => e.usage ?? e.name);
    return calls.length ? `${g.title}: ${calls.join(', ')}` : '';
  }).filter(Boolean);
  return [
    {
      topic: 'functions',
      title: 'Every function and constant',
      summary: 'One is functions/<name>',
      text: grouped.join('\n'),
    },
    ...own,
  ];
}

function displayTopics(): Topic[] {
  const all = properties.properties as {
    name: string;
    scope: string;
    drawing?: string;
    type: string;
    default?: unknown;
    summary?: string;
    description?: string;
  }[];
  const row = (p: (typeof all)[number]) =>
    `- ${p.name} (${p.type}${p.default === undefined ? '' : `, default ${JSON.stringify(p.default)}`}): ${p.summary ?? p.description ?? ''}`;
  const drawings = [...new Set(all.flatMap(p => p.drawing ?? []))];
  const any = all.filter(p => p.scope === 'display' && !p.drawing);
  return [
    {
      topic: 'display',
      title: 'Display properties',
      summary: 'What a cell\'s "display" takes, by what it draws',
      text: `On every drawing:\n${any.map(row).join('\n')}\n\nBy drawing:\n${drawings.map(d => `- display/${d}`).join('\n')}\n- display/style: the plot's own "style"`,
    },
    ...drawings.map(d => ({
      topic: `display/${d}`,
      title: `Display properties of a ${d}`,
      summary: '',
      text: all
        .filter(p => p.drawing === d)
        .map(row)
        .join('\n'),
    })),
    {
      topic: 'display/style',
      title: 'Style of the whole plot',
      summary: 'Grid, axes, ticks, labels, background',
      text: all
        .filter(p => p.scope === 'style')
        .map(row)
        .join('\n'),
    },
  ];
}

function limitsText(): string {
  const rows = Object.values(LIMITS as Record<string, Limit>).map(
    l => `- ${l.what}${l.instead ? `. Instead: ${l.instead}` : ''}`
  );
  return `What means something but does not run yet.\n${rows.join('\n')}`;
}

/** Every use of a word counts a little, one in the title or topic a lot. */
function score(t: Topic, words: string[]): number {
  let total = 0;
  const text = t.text.toLowerCase();
  const head = `${t.topic} ${t.title} ${t.summary}`.toLowerCase();
  for (const word of words) {
    const uses = text.split(word).length - 1;
    const inHead = head.includes(word);
    if (uses === 0 && !inHead) return 0;
    total += Math.min(uses, 5) + (inHead ? 10 : 0);
  }
  return total;
}

export function createDocs(file: URL): (ask: { topic?: string; search?: string }) => string {
  const pages = JSON.parse(readFileSync(file, 'utf8')) as Topic[];
  for (const p of pages) if (p.topic === 'language/limits') p.text = limitsText();
  const generated = [...functionTopics(), ...displayTopics()];
  const topics = [...pages, ...generated];
  const search = (words: string[], max = 12) =>
    topics
      .map(t => ({ t, s: score(t, words) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, max)
      .map(x => x.t);
  const wordsOf = (text: string) =>
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}_-]+/u)
      .filter(Boolean);

  return ask => {
    if (ask.search !== undefined) {
      const found = search(wordsOf(ask.search));
      return found.length ? list(found) : `Nothing found for ${JSON.stringify(ask.search)}.`;
    }
    if (ask.topic === undefined) {
      const main = topics.filter(t => !/^(examples|functions)\//.test(t.topic));
      return `${PRIMER}\n\nTopics:\n${list(main)}\n- examples: the gallery, complete plots to learn from`;
    }
    if (ask.topic.replace(/^\/|\/$/g, '') === 'examples')
      return list(pages.filter(t => t.topic.startsWith('examples/')));
    // A link in a page, `/language/calls?s=…`, and a diagnostic's `functions#fn-sin`.
    const [path, section] = ask.topic.replace(/^\/|\/$/g, '').split(/[?#]/, 2);
    const id = section?.replace(/^s=/, '');
    const wanted =
      path === 'functions' && id?.startsWith('fn-')
        ? `functions/${id.slice(3)}`
        : path === 'language' && id
          ? `language/${id.replace(/^lang-/, '')}`
          : path;
    const exact =
      topics.find(t => t.topic === wanted) ?? topics.find(t => t.topic === `functions/${wanted}`);
    if (exact) return `# ${exact.title}\n\n${exact.text}`;
    const near = search(wordsOf(id ?? path));
    return `No topic ${JSON.stringify(ask.topic)}.${near.length ? ` Nearest:\n${list(near)}` : ''}`;
  };
}
