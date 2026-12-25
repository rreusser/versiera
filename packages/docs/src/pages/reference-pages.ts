/**
 * The reference pages' markdown (tickets 2747, 2789), `reference/*.md`, bundled
 * by Vite and read by each page's loader. Only this module imports the
 * files, so the pages stay testable in Node, where the docs test reads
 * the same files from disk (`test/reference-files.ts`).
 */
import { loadApiReference } from './api.js';
import { loadDefinitionReference } from './definition.js';
import apiText from '../../reference/api.md?raw';
import definitionText from '../../reference/definition.md?raw';
import languageText from '../../reference/language.md?raw';
import { loadLanguageReference } from './language-markdown.js';
import { systemNamesTable } from './language.js';

export const definitionReference = loadDefinitionReference(
  'reference/definition.md',
  definitionText
);
export const apiReference = loadApiReference('reference/api.md', apiText);

const sectionFiles = import.meta.glob<string>('../../reference/language/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});
export const languageReference = loadLanguageReference(
  { file: 'reference/language.md', text: languageText },
  Object.fromEntries(
    Object.entries(sectionFiles).map(([path, text]) => [/([\w-]+)\.md$/.exec(path)![1]!, text])
  ),
  systemNamesTable()
);
