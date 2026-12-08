import type { Messages } from '../i18n/messages';
import type { ApiErrorBody } from '../models/api-error';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Book } from '../models/book';

const BASE = '/api/books';

/** Thin client for the Node.js API (see server/app.ts). */
@Injectable({ providedIn: 'root' })
export class BookApi {
  private readonly http = inject(HttpClient);

  list(): Promise<Book[]> {
    return firstValueFrom(this.http.get<Book[]>(BASE));
  }

  create(book: Book): Promise<Book> {
    return firstValueFrom(this.http.post<Book>(BASE, book));
  }

  /** Saves a book. With its version, the server refuses (409) if someone changed it in between. */
  replace(book: Book): Promise<Book> {
    const headers = book.version === undefined ? undefined : new HttpHeaders({ 'If-Match': `"${book.version}"` });
    return firstValueFrom(this.http.put<Book>(`${BASE}/${encodeURIComponent(book.id)}`, book, { headers }));
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${encodeURIComponent(id)}`));
  }

  /** Asks the server to download the cover at `url` and keep it; returns the updated book. */
  cacheCover(id: string, url: string): Promise<Book> {
    return firstValueFrom(this.http.put<Book>(`${BASE}/${encodeURIComponent(id)}/cover`, { url }));
  }

  import(books: unknown[]): Promise<{ added: Book[]; skipped: number }> {
    return firstValueFrom(this.http.post<{ added: Book[]; skipped: number }>(`${BASE}/import`, books));
  }
}

/** True when a save was refused because the book had been changed elsewhere (by another device, or by Claude). */
export function isVersionConflict(e: unknown): boolean {
  return e instanceof HttpErrorResponse && e.status === 409 && (e.error as Partial<ApiErrorBody> | null)?.code === 'versionConflict';
}

/** User-facing description of a failed API call, in the current language. */
export function describeError(e: unknown, t: Messages): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return t.serverUnreachable;
    const body = e.error as Partial<ApiErrorBody> | null;
    if (body?.code && body.code in t.apiErrors) return t.apiErrors[body.code](body.params ?? {});
    if (typeof body?.error === 'string') return body.error;
    return t.httpError(e.status);
  }
  return e instanceof Error ? e.message : String(e);
}
