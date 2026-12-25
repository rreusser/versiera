/**
 * The editor page's stored state and divider limits (ticket 1375):
 * pure, so the unit tests can load it without the page.
 */
import type { Mode } from './example.js';

/** The `localStorage` key for the editor's content. */
export const EDITOR_STATE_KEY = 'versiera-docs-editor';
/** The `localStorage` key for the editor panel's width, in CSS pixels. */
export const EDITOR_WIDTH_KEY = 'versiera-docs-editor-width';

/** The narrowest editor panel, and the narrowest plot beside it, in CSS pixels. */
export const MIN_EDITOR_WIDTH = 240;
export const MIN_PLOT_WIDTH = 200;

/** What a new reader starts with, and what Reset returns to. */
export const STARTER_TEXT = `{
  "cells": [
    { "text": "# Untitled Plot\\n\\nWrite cells here. Drag the point or move the sliders. What you write is kept in this browser." },
    { "value": "k := 2", "slider": { "min": 0.5, "max": 6 } },
    { "value": "a := 1.5", "slider": { "min": -6, "max": 6 } },
    { "value": "y = sin(k * x) / (k * x)" },
    { "value": "(a, sin(k * a) / (k * a))" }
  ]
}`;

/** A stored state, ready for `renderExample`'s `start`. */
export interface StoredState {
  mode: Mode;
  text: string;
  /** The parsed text; `undefined` when it does not parse. */
  definition?: unknown;
}

/**
 * Read a stored `{ mode, text }`. `null` for nothing stored or anything
 * that is not one, so the page falls back to the starter.
 */
export function parseStoredState(raw: string | null): StoredState | null {
  if (raw === null) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof stored !== 'object' || stored === null) return null;
  const { mode, text } = stored as Record<string, unknown>;
  if ((mode !== 'cells' && mode !== 'json') || typeof text !== 'string') return null;
  try {
    return { mode, text, definition: JSON.parse(text) as unknown };
  } catch {
    return { mode, text };
  }
}

/** `width` kept between the editor's and the plot's minimums, for a workspace `total` wide. */
export function clampWidth(width: number, total: number): number {
  const max = Math.max(MIN_EDITOR_WIDTH, total - MIN_PLOT_WIDTH);
  return Math.round(Math.min(max, Math.max(MIN_EDITOR_WIDTH, width)));
}
