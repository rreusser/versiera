/**
 * The renderer alone (ticket 0083, vision goal 3): the page
 * `render-alone.html` draws with `@versiera/plot/render` only. Build it
 * with Vite, as the site's build does, and check that its bundle holds
 * no module from `@versiera/core` (or a math library), while it does hold
 * the renderer.
 */
import test from 'tape';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Rollup } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('render-alone: the page bundles the renderer and no math', async t => {
  const result = await build({
    root: ROOT,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      target: 'es2022',
      rollupOptions: { input: join(ROOT, 'render-alone.html') },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const modules = outputs.flatMap(o =>
    o.output.flatMap(c => (c.type === 'chunk' ? Object.keys(c.modules) : []))
  );
  t.ok(modules.length > 0, `${modules.length} modules bundled`);
  const fromMath = modules.filter(m =>
    /[\\/]packages[\\/](math|mathlib-[^\\/]+)[\\/]|@versiera[\\/]math/.test(m)
  );
  t.deepEqual(fromMath, [], 'no module from @versiera/core or a math library');
  const declarative = modules.filter(m =>
    /[\\/]packages[\\/]plot[\\/]dist[\\/]declarative[\\/]/.test(m)
  );
  t.deepEqual(declarative, [], "no module from the plot's declarative side");
  t.ok(
    modules.some(m =>
      /[\\/]packages[\\/]plot[\\/]dist[\\/]render[\\/]webgpu[\\/]data-lines\.js$/.test(m)
    ),
    'the line renderer is in the bundle'
  );
  t.end();
});
