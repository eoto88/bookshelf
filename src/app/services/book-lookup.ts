import { Injectable } from '@angular/core';

/** One edition found by an online catalogue. */
export interface LookupResult {
  source: 'Google Books' | 'Open Library';
  title: string;
  author: string;
  year?: number;
  publisher?: string;
  isbn?: string;
  coverUrl?: string;
  language?: string;
}

export interface LookupQuery {
  title: string;
  author?: string;
  isbn?: string;
}

export interface LookupOutcome {
  results: LookupResult[];
  /** Sources that could not be reached (quota, network…). */
  failedSources: string[];
}

const TIMEOUT_MS = 10_000;
const MAX_PER_SOURCE = 8;

/**
 * Searches Google Books and Open Library in parallel.
 * Google goes through our server, which adds the API key when one is configured;
 * if Google fails anyway (quota…), Open Library results are still returned.
 */
@Injectable({ providedIn: 'root' })
export class BookLookup {
  async search(query: LookupQuery): Promise<LookupOutcome> {
    const sources = [
      { name: 'Google Books', run: () => this.fetchJson(googleUrl(query)).then(parseGoogle) },
      { name: 'Open Library', run: () => this.fetchJson(openLibraryUrl(query)).then(parseOpenLibrary) },
    ];
    const settled = await Promise.allSettled(sources.map((s) => s.run()));
    const failedSources = sources.filter((_, i) => settled[i].status === 'rejected').map((s) => s.name);
    const results = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    return { results: dedupe(results), failedSources };
  }

  private async fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
}

// ── Query building ──────────────────────────────────────────────────────────

/** "Black Hat Python (2e édition)" → "Black Hat Python"; "Série, tome 2 : Titre" → "Titre". */
export function cleanTitle(title: string): string {
  return title
    .replace(/\([^)]*\)/g, '')
    .replace(/^.*\btome\s+\d+\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Justin Seitz, Tim Arnold" → "Justin Seitz". */
export function firstAuthor(author?: string): string {
  return (author ?? '').split(/[,;&]| et /)[0].replace(/\(.*\)/, '').trim();
}

function googleUrl(q: LookupQuery): string {
  const terms = q.isbn
    ? `isbn:${q.isbn.replace(/[^0-9X]/gi, '')}`
    : [`intitle:${cleanTitle(q.title)}`, firstAuthor(q.author) && `inauthor:${firstAuthor(q.author)}`]
        .filter(Boolean)
        .join(' ');
  const params = new URLSearchParams({ q: terms, maxResults: String(MAX_PER_SOURCE), printType: 'books' });
  // Through our server, which adds the API key (see server/google-books.ts).
  return `/api/lookup/google?${params}`;
}

function openLibraryUrl(q: LookupQuery): string {
  const params = new URLSearchParams({
    limit: String(MAX_PER_SOURCE),
    fields: 'title,author_name,first_publish_year,publisher,isbn,cover_i,language',
  });
  if (q.isbn) {
    params.set('isbn', q.isbn.replace(/[^0-9X]/gi, ''));
  } else {
    params.set('title', cleanTitle(q.title));
    if (firstAuthor(q.author)) params.set('author', firstAuthor(q.author));
  }
  return `https://openlibrary.org/search.json?${params}`;
}

// ── Response parsing (pure, unit-tested) ────────────────────────────────────

interface GoogleVolume {
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publishedDate?: string;
    publisher?: string;
    language?: string;
    industryIdentifiers?: { type: string; identifier: string }[];
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
}

export function parseGoogle(json: unknown): LookupResult[] {
  const items = ((json as { items?: GoogleVolume[] })?.items ?? []);
  return items.flatMap(({ volumeInfo: v }) => {
    if (!v?.title) return [];
    const ids = v.industryIdentifiers ?? [];
    const isbn = ids.find((i) => i.type === 'ISBN_13')?.identifier ?? ids.find((i) => i.type === 'ISBN_10')?.identifier;
    const thumb = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail;
    return [
      {
        source: 'Google Books' as const,
        title: v.subtitle ? `${v.title} : ${v.subtitle}` : v.title,
        author: (v.authors ?? []).join(', '),
        year: parseYear(v.publishedDate),
        publisher: v.publisher,
        isbn,
        language: v.language,
        coverUrl: thumb?.replace(/^http:/, 'https:').replace('&edge=curl', ''),
      },
    ];
  });
}

interface OpenLibraryDoc {
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  isbn?: string[];
  cover_i?: number;
  language?: string[];
}

export function parseOpenLibrary(json: unknown): LookupResult[] {
  const docs = ((json as { docs?: OpenLibraryDoc[] })?.docs ?? []);
  return docs.flatMap((d) => {
    if (!d.title) return [];
    const isbns = d.isbn ?? [];
    return [
      {
        source: 'Open Library' as const,
        title: d.title,
        author: (d.author_name ?? []).join(', '),
        year: d.first_publish_year,
        publisher: d.publisher?.[0],
        isbn: isbns.find((i) => /^97[89]\d{10}$/.test(i)) ?? isbns[0],
        language: d.language?.includes('fre') ? 'fr' : d.language?.[0],
        coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : undefined,
      },
    ];
  });
}

function parseYear(date?: string): number | undefined {
  const y = Number(date?.slice(0, 4));
  return Number.isFinite(y) && y > 0 ? y : undefined;
}

/** Same ISBN, or same title + year, counts as one edition (Google's entry wins). */
function dedupe(results: LookupResult[]): LookupResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const keys = [r.isbn, `${r.title.toLowerCase()}|${r.year ?? ''}`].filter(Boolean) as string[];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}
