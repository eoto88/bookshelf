import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DbError } from './db.ts';

/** Public path under which saved covers are served. */
export const COVERS_PATH = '/api/covers/';
const MAX_SIZE = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;

/**
 * Sites covers may be downloaded from. Open Library redirects to archive.org, Google Books
 * sometimes to googleusercontent.com. Anything else is refused, so the server can't be
 * made to fetch arbitrary addresses (e.g. other machines on the local network).
 */
const ALLOWED_HOSTS = [/^covers\.openlibrary\.org$/, /^(.+\.)?archive\.org$/, /^books\.google\.com$/, /^(.+\.)?googleusercontent\.com$/];

type ImageType = { ext: 'jpg' | 'png' | 'webp'; mime: string };

/** Recognises an image from its first bytes, whatever the file name or headers claim. */
export function sniffImage(data: Uint8Array): ImageType | undefined {
  const starts = (bytes: number[], offset = 0) => bytes.every((b, i) => data[offset + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return { ext: 'jpg', mime: 'image/jpeg' };
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: 'png', mime: 'image/png' };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return { ext: 'webp', mime: 'image/webp' };
  return undefined;
}

export function isLocalCover(url: string | undefined): url is string {
  return !!url?.startsWith(COVERS_PATH);
}

export interface CoverOptions {
  fetch?: typeof fetch;
  isAllowedHost?: (host: string) => boolean;
}

/** Cover images, stored as files next to the JSON database (data/covers/). */
export class CoverStore {
  private readonly dir: string;
  private readonly fetch: typeof fetch;
  private readonly isAllowedHost: (host: string) => boolean;

  private constructor(dir: string, options: CoverOptions) {
    this.dir = dir;
    this.fetch = options.fetch ?? fetch;
    this.isAllowedHost = options.isAllowedHost ?? ((host) => ALLOWED_HOSTS.some((re) => re.test(host)));
  }

  static async open(dir: string, options: CoverOptions = {}): Promise<CoverStore> {
    await mkdir(dir, { recursive: true });
    return new CoverStore(dir, options);
  }

  /** Downloads an image from an allowed site and saves it; returns its local URL. */
  async download(bookId: string, url: string): Promise<string> {
    const data = await this.fetchImage(url);
    const type = sniffImage(data);
    if (!type) throw new DbError(422, "Le fichier téléchargé n'est pas une image JPEG, PNG ou WebP");
    // A new name for every version: browsers may cache each file forever.
    const name = `${fileStem(bookId)}-${Date.now().toString(36)}.${type.ext}`;
    const tmp = join(this.dir, `${name}.tmp`);
    await writeFile(tmp, data);
    await rename(tmp, join(this.dir, name));
    return COVERS_PATH + name;
  }

  /** Deletes a saved cover; external URLs and missing files are ignored. */
  async remove(url: string | undefined): Promise<void> {
    if (!isLocalCover(url)) return;
    const name = url.slice(COVERS_PATH.length);
    if (isSafeName(name)) await unlink(join(this.dir, name)).catch(() => undefined);
  }

  async serve(name: string, res: ServerResponse): Promise<boolean> {
    if (!isSafeName(name)) return false;
    const file = join(this.dir, name);
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) return false;
    const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[name.split('.').pop()!];
    res.writeHead(200, {
      'Content-Type': mime ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(file).pipe(res);
    return true;
  }

  /** Follows redirects by hand so that every hop is checked against the allowed sites. */
  private async fetchImage(address: string): Promise<Uint8Array> {
    let url = parseUrl(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new DbError(400, 'Adresse de couverture invalide');
      if (!this.isAllowedHost(url.hostname)) {
        throw new DbError(400, `Site non autorisé pour les couvertures : ${url.hostname}`);
      }
      let res: Response;
      try {
        res = await this.fetch(url, {
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { 'User-Agent': 'Bookshelf/1.0', Accept: 'image/*' },
        });
      } catch {
        throw new DbError(502, `Impossible de joindre ${url.hostname}`);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = parseUrl(res.headers.get('location')!, url);
        continue;
      }
      if (!res.ok || !res.body) throw new DbError(502, `${url.hostname} a répondu ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_SIZE) throw new DbError(413, 'Image trop volumineuse (5 Mo maximum)');
      return readLimited(res.body);
    }
    throw new DbError(502, 'Trop de redirections');
  }
}

async function readLimited(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MAX_SIZE) throw new DbError(413, 'Image trop volumineuse (5 Mo maximum)');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseUrl(value: string, base?: URL): URL {
  try {
    return new URL(value, base);
  } catch {
    throw new DbError(400, 'Adresse de couverture invalide');
  }
}

/** Book ids are usually safe already; anything unusual is replaced by a hash. */
function fileStem(id: string): string {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 32);
}

function isSafeName(name: string): boolean {
  return /^[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(name);
}
