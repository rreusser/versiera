/**
 * The accuracy batteries (ticket 2578): hard curves, each at several views,
 * scored pixel by pixel against an oracle that shares nothing with the
 * samplers (`oracle.ts`). A view is right when no pixel of the true curve
 * is far from ink and no ink is far from the true curve.
 *
 * `KNOWN` lists the views that are wrong today, each with the ticket that
 * owns it. It only shrinks: a wrong view outside it fails, and so does a
 * view on it that is right, so the fix that earns a removal makes it.
 */
import test from 'tape';
import { runBattery } from './battery.js';

/** Wrong views by battery and by the ticket that owns them. */
const KNOWN: Record<string, Record<number, string>> = {
  'curves-explicit': {
    // Finer than the samples, and nothing says so.
    2613: `tan.zo sign.u saw.zo saw.zo3 spike4.w spike6.w spike8.w spike8.u
      lorentz.w lorentz.u sin100.w sin1000.w sin1000.u sin1e4.u sin1e6.u csc.zo
      sqrtsin.zo abssin.zo sqrtabs.u sqrtabs.z sq1x.u far15.b`,
  },
  'curves-parametric': {
    // More curve than samples.
    2614: 'manyturns.u bigrange.u',
  },
  'curves-implicit': {
    // Smaller than a pixel, or a zero with no change of sign.
    2615: 'point.u sqrtzero.u ray.u',
  },
  'curves-thresholds': {
    2613: 'alias-k100.w alias-k200.w alias-k300.w alias-k400.w alias-k500.w dpr2-sin100.w',
    2615: 'pair-parabola.u pair-lines.u annulus.u many-small.w',
  },
};

/** Views scored, and views the plot draws per pixel, which have no polyline to score. */
const VIEWS: Record<string, { scored: number; perPixel: string }> = {
  'curves-explicit': { scored: 88, perPixel: '' },
  'curves-parametric': { scored: 38, perPixel: '' },
  'curves-implicit': {
    scored: 56,
    perPixel: 'sinxy.w sinxy.zo sinxy.zo2 rings.w rings.zo grid.zo mod.w expdecay.w',
  },
  'curves-thresholds': { scored: 21, perPixel: 'many-small.u' },
};

/** `gamma` is the extended math library's, which this package does not have. */
const SKIP = ['gamma'];

/** Score one battery against its list. A test file each, so they run in parallel. */
export function checkBattery(name: string): void {
  const owners = KNOWN[name];
  test(`accuracy: ${name} against the oracle`, async t => {
    const known = new Map<string, string>();
    for (const [ticket, views] of Object.entries(owners))
      for (const view of views.split(/\s+/)) known.set(view, ticket);

    const { scored, perPixel } = await runBattery(name, SKIP);
    t.equal(scored.length, VIEWS[name].scored, 'every view is scored');
    t.equal(perPixel.join(' '), VIEWS[name].perPixel, 'and these are drawn per pixel');
    for (const s of scored) {
      const wrong = s.missing + s.extra > 0;
      const ticket = known.get(s.view);
      known.delete(s.view);
      if (wrong && ticket === undefined)
        t.fail(`${s.view} (${s.source}): ${s.missing} px missing, ${s.extra} px extra`);
      if (!wrong && ticket !== undefined)
        t.fail(`${s.view} (${s.source}) is right now: take it off KNOWN (ticket ${ticket})`);
    }
    t.deepEqual([...known.keys()], [], 'every view on the list is in the battery');
    t.end();
  });
}
