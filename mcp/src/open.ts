/**
 * Hands a plot to the person's browser (ticket 2876): the site's editor,
 * filled in and not saved. The plot travels after the `#` of the address,
 * which a browser does not send, so the site's server never sees it.
 */
import { spawn } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';
import type { Definition } from './plot-input.ts';

/** The longest address browsers are known to take from the system. */
const MAX_URL = process.platform === 'win32' ? 30_000 : 1_000_000;

export function editorLink(definition: Definition, site: string): string {
  const payload = deflateRawSync(JSON.stringify(definition), { level: 9 }).toString('base64url');
  return `${site.replace(/\/+$/, '')}/editor#plot=${payload}`;
}

/**
 * Open `url` in the default browser; rejects when the system has no way to,
 * or when `VERSIERA_BROWSER=none` says not to, as on a remote computer.
 */
export function openUrl(url: string): Promise<void> {
  if (process.env.VERSIERA_BROWSER === 'none')
    return Promise.reject(new Error('VERSIERA_BROWSER is none'));
  if (url.length > MAX_URL) return Promise.reject(new Error('the plot is too large for a link'));
  // No shell: the address is one argument, whatever is in it.
  const [command, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', code =>
      code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`))
    );
  });
}
