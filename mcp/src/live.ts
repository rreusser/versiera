/**
 * The live pages (ticket 2877): a plot's file in an editor in the person's
 * browser, both kept the same. The page saves edits here, and is told when
 * the file changes; it reports what is on screen, which `look` reads.
 *
 * Only this computer can connect, and only with the secret in the path,
 * which another page or website does not have. The page can read and write
 * only files that were opened.
 */
import { createHash, randomBytes } from 'node:crypto';
import { unwatchFile, watchFile } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, join, normalize } from 'node:path';
import { TYPES } from './files.ts';
import type { LiveState } from './live-state.ts';

export interface LiveFile {
  path: string;
  state: LiveState | null;
  /** Whether the page wrote the file since this was last cleared. */
  edited: boolean;
}

interface Entry extends LiveFile {
  id: string;
  text: string;
  version: string;
  pages: Set<ServerResponse>;
  /** When the page last said anything, to find the one in use. */
  heard: number;
}

const MAX_BODY = 1024 * 1024;
const POLL_MS = 250;
const versionOf = (text: string) => createHash('sha256').update(text).digest('base64url');

const CSP = [
  "default-src 'none'",
  // The library compiles a curve's sampling to a JavaScript function.
  "script-src 'self' 'unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new Error('too large');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export interface Live {
  /** Serve `path`; its page's address, and whether a page shows it already. */
  open(path: string): Promise<{ url: string; shown: boolean }>;
  /** The file at `path`, or the one whose page was used last; null when no page is open. */
  shown(path?: string): LiveFile | null;
  close(): void;
}

export function createLive(pageDir: string, site: string): Live {
  const secret = randomBytes(24).toString('base64url');
  const entries = new Map<string, Entry>();
  let server: Promise<Server> | undefined;
  let host = '';

  const tell = (entry: Entry) => {
    const data = JSON.stringify({ version: entry.version, text: entry.text });
    for (const page of entry.pages) page.write(`data: ${data}\n\n`);
  };
  /** Read the file again; the pages hear of it when it changed. */
  const refresh = async (entry: Entry) => {
    let text: string;
    try {
      text = await readFile(entry.path, 'utf8');
    } catch {
      return; // Gone for now, as while an editor replaces it.
    }
    const version = versionOf(text);
    if (version === entry.version) return;
    entry.text = text;
    entry.version = version;
    tell(entry);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const end = (status: number, body: string | Buffer = '', type = 'text/plain; charset=utf-8') =>
      res
        .writeHead(status, {
          'content-type': type,
          'cache-control': 'no-store',
          'content-security-policy': CSP,
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        })
        .end(body);
    const url = new URL(req.url ?? '/', `http://${host}`);
    const [, given, ...rest] = url.pathname.split('/');
    // A name that resolves to this computer is still another site.
    if (req.headers.host !== host || given !== secret) return end(404, 'not found');
    const { origin } = req.headers;
    if (origin !== undefined && origin !== `http://${host}`) return end(403, 'another site');
    const [api, id] = rest;
    if (api !== 'api') {
      const path = normalize(rest.join('/'));
      if (req.method !== 'GET' || path.startsWith('..')) return end(404, 'not found');
      try {
        return end(200, await readFile(join(pageDir, path)), TYPES[extname(path)]);
      } catch {
        return end(404, 'not found');
      }
    }
    const entry = entries.get(id ?? '');
    if (!entry) return end(404, 'not found');
    entry.heard = Date.now();
    if (req.method === 'GET') {
      // The file now, then each change to it, for as long as the page is open.
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const about = { name: basename(entry.path), path: entry.path, site };
      res.write(`event: about\ndata: ${JSON.stringify(about)}\n\n`);
      res.write(`data: ${JSON.stringify({ version: entry.version, text: entry.text })}\n\n`);
      entry.pages.add(res);
      req.on('close', () => entry.pages.delete(res));
      return;
    }
    if (req.method === 'PUT') {
      const { base, text } = (await bodyOf(req)) as { base: string; text: string };
      const value: unknown = JSON.parse(text);
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return end(400, 'not a definition');
      await refresh(entry);
      if (entry.version !== base) return end(409, 'the file has changed');
      await writeFile(entry.path, text);
      entry.text = text;
      entry.version = versionOf(text);
      entry.edited = true;
      tell(entry);
      return end(200, JSON.stringify({ version: entry.version }), TYPES['.json']);
    }
    if (req.method === 'POST') {
      entry.state = (await bodyOf(req)) as LiveState;
      return end(204);
    }
    return end(405, 'no such method');
  };

  const start = () =>
    (server ??= new Promise((resolve, reject) => {
      const s = createServer((req, res) => {
        handle(req, res).catch(() => {
          if (!res.headersSent) res.writeHead(400);
          res.end();
        });
      });
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => {
        host = `127.0.0.1:${(s.address() as AddressInfo).port}`;
        resolve(s);
      });
    }));

  return {
    async open(path) {
      await start();
      let entry = [...entries.values()].find(e => e.path === path);
      if (!entry) {
        const text = await readFile(path, 'utf8');
        entry = {
          id: randomBytes(6).toString('base64url'),
          path,
          text,
          version: versionOf(text),
          pages: new Set(),
          state: null,
          edited: false,
          heard: 0,
        };
        entries.set(entry.id, entry);
        const watched = entry;
        watchFile(path, { interval: POLL_MS }, () => void refresh(watched));
      }
      entry.heard = Date.now();
      const url = `http://${host}/${secret}/live.html?plot=${entry.id}`;
      return { url, shown: entry.pages.size > 0 };
    },
    shown(path) {
      return (
        [...entries.values()]
          .filter(e => e.pages.size > 0 && (path === undefined || e.path === path))
          .sort((a, b) => b.heard - a.heard)[0] ?? null
      );
    },
    close() {
      for (const e of entries.values()) unwatchFile(e.path);
      void server?.then(s => {
        s.close();
        s.closeAllConnections();
      });
    },
  };
}
