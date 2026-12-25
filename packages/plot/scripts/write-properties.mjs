// Write the property specification (D47 N6, ticket 2103) to
// dist/properties.json, for a UI that is not this repository's. Run by
// `npm run build` after tsc; the specification is plain data, so the
// JSON is all of it. Exported as `@versiera/plot/properties.json`.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROPERTY_SPEC } from '../dist/declarative/properties.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
writeFileSync(join(root, 'dist/properties.json'), `${JSON.stringify(PROPERTY_SPEC, null, 2)}\n`);
