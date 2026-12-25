// Copy the MSDF axis-label font atlas into dist/font/ (ticket 0097).
// tsc emits only compiled sources, so the atlas png + json have to be
// copied by hand to be part of the published package. They are exported
// as `@versiera/plot/font/roboto-regular.{png,json}`.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src/vendor/webgpu-text');
const out = join(root, 'dist/font');

mkdirSync(out, { recursive: true });
for (const file of ['roboto-regular.png', 'roboto-regular.json']) {
  cpSync(join(src, file), join(out, file));
}
