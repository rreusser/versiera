/**
 * What the site and the editor (`@versiera/editor`) make of each other's
 * data: the corpus laid out as code, a definition with folders read by the
 * pages, and the site's highlighter read back as runs. The editor's own
 * tests are in `packages/editor/test/`.
 */
import test from 'tape';
import { coloredRuns, layOut, oneLine } from '@versiera/editor';
import { highlight } from '../src/highlight.js';
import { figureSliders } from '../src/pages/guide-sliders.js';
import { heroDefinition } from '../src/pages/landing-slides.js';
import { corpusFiles } from './corpus-files.js';

test('every expression in the corpus folds back from its layout, at any width', t => {
  let seen = 0;
  let broken = 0;
  const wrong: string[] = [];
  const visit = (v: unknown): void => {
    if (typeof v === 'string' && v.includes('(') && !/[\n$]/.test(v)) {
      seen++;
      for (const columns of [20, 36, 48, 60]) {
        const laid = layOut(v, columns);
        if (laid !== v) broken++;
        if (oneLine(laid).replace(/\s/g, '') !== v.replace(/\s/g, '')) wrong.push(v);
        // With a space after each comma and none inside a bracket, it is the same text.
        if (!/,\S|[([{]\s|\s[)\]}]|,\s\s/.test(v) && oneLine(laid) !== v) wrong.push(v);
      }
    } else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  for (const file of corpusFiles()) visit(file.load().definition);
  t.ok(seen > 500 && broken > 100, `${seen} expressions, ${broken} layouts with breaks`);
  t.deepEqual([...new Set(wrong)].slice(0, 5), []);
  t.end();
});

test('folders: the pages read the cells in them', t => {
  const d = {
    cells: [
      { folder: 'F', cells: [{ text: 'n' }, { value: 'k := 3', slider: { min: 0, max: 5 } }] },
      { text: 'm' },
    ],
  };
  t.deepEqual(
    figureSliders(d).map(s => s.name),
    ['k']
  );
  // The landing page's hero drops the notes, in a folder too.
  t.deepEqual(heroDefinition(d).cells, [
    { folder: 'F', cells: [{ value: 'k := 3', slider: { min: 0, max: 5 } }] },
  ]);
  t.end();
});

test('coloredRuns reads highlighted JSON back as text and runs (ticket 2128)', t => {
  const text = '{ "value": "y = a * sin(x)", "n": [1, true], "s": "<&>" }';
  const { text: back, runs } = coloredRuns(highlight(text, 'json'));
  t.equal(back, text, 'every character, unescaped, in order');
  const named = runs.map(r => [text.slice(r.start, r.end), r.name]);
  t.deepEqual(named.slice(0, 3), [
    ['{', 'hl-punctuation'],
    ['"value"', 'hl-key'],
    [':', 'hl-punctuation'],
  ]);
  t.ok(
    named.some(([s, k]) => s === 'sin' && k === 'hl-function'),
    'a value string is highlighted as an expression'
  );
  t.ok(named.some(([s, k]) => s === 'true' && k === 'hl-literal'));
  t.ok(
    named.some(([s, k]) => s === '"<&>"' && k === 'hl-string'),
    'escapes undone'
  );
  t.ok(
    runs.every((r, i) => r.start < r.end && (i === 0 || runs[i - 1].end <= r.start)),
    'runs are ordered and do not overlap'
  );
  t.end();
});

test('invalid JSON is still highlighted token by token (ticket 2128)', t => {
  const text = '{ "cells": [ { "value": "sin(x" ';
  const { text: back, runs } = coloredRuns(highlight(text, 'json'));
  t.equal(back, text);
  t.ok(runs.some(r => r.name === 'hl-key'));
  t.ok(runs.some(r => r.name === 'hl-function'));
  t.end();
});
