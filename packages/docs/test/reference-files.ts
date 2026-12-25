/**
 * The reference pages as the site reads them (ticket 2746): the files in
 * `reference/`, through the pages' own loaders. The site reads the same
 * files through `src/pages/reference-pages.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { loadApiReference } from '../src/pages/api.js';
import { loadDefinitionReference } from '../src/pages/definition.js';
import { systemNamesTable } from '../src/pages/language.js';
import { loadLanguageReference } from '../src/pages/language-markdown.js';

const read = (name: string): string =>
  readFileSync(new URL(`../reference/${name}`, import.meta.url), 'utf8');

export const definitionReference = loadDefinitionReference(
  'reference/definition.md',
  read('definition.md')
);
export const DEFINITION_SECTIONS = definitionReference.sections;

export const apiReference = loadApiReference('reference/api.md', read('api.md'));
export const API_ENTRIES = apiReference.entries;
export const API_GROUPS = apiReference.groups;

export const languageReference = loadLanguageReference(
  { file: 'reference/language.md', text: read('language.md') },
  Object.fromEntries(
    readdirSync(new URL('../reference/language/', import.meta.url))
      .filter(f => f.endsWith('.md'))
      .map(f => [f.slice(0, -'.md'.length), read(`language/${f}`)])
  ),
  systemNamesTable()
);
export const LANGUAGE_SECTIONS = languageReference.sections;
