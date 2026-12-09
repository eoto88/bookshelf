import { HttpClient, HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { catchError, firstValueFrom, throwError } from 'rxjs';
import { BOOK_CACHE_KEY } from './book-store';

export interface SessionUser {
  sub: string;
  name: string;
  email?: string;
  groups: string[];
}

/** Why nobody is signed in: the user signed out, or the sign-in failed (see server/auth.ts). */
export type SignedOutReason = 'signedOut' | 'denied' | 'failed' | 'unavailable';

export type Session =
  /** Sign-in is turned off on the server (or the server couldn't be asked). */
  | { kind: 'open' }
  | { kind: 'signedIn'; user: SessionUser }
  | { kind: 'signedOut'; reason: SignedOutReason };

/** The session found at start-up (see loadSession). Tests and servers without sign-in get "open". */
export const SESSION = new InjectionToken<Session>('SESSION', { providedIn: 'root', factory: () => ({ kind: 'open' }) });

const REASONS: SignedOutReason[] = ['signedOut', 'denied', 'failed', 'unavailable'];

/**
 * Asks the API who is signed in, before the app starts. Without a session, the browser goes to the
 * sign-in page right away (the promise then never resolves), unless it just came back from a
 * failed sign-in or a sign-out: the app then explains, instead of looping through the provider.
 */
export async function loadSession(fetchFn: typeof fetch = fetch, loc: Location = location): Promise<Session> {
  let res: Response;
  try {
    res = await fetchFn('/api/auth/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
  } catch {
    return { kind: 'open' }; // offline: the app shows its cached books and says it can't sync
  }
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { authEnabled?: boolean; user?: SessionUser };
    return body.authEnabled && body.user ? { kind: 'signedIn', user: body.user } : { kind: 'open' };
  }
  if (res.status !== 401) return { kind: 'open' };

  const params = new URLSearchParams(loc.search);
  const error = params.get('authError');
  if (error !== null || params.has('signedOut')) {
    forgetCachedBooks();
    const reason = REASONS.find((r) => r === error) ?? (error === null ? 'signedOut' : 'failed');
    return { kind: 'signedOut', reason };
  }
  loc.assign(loginUrl(loc));
  return new Promise<never>(() => {});
}

/** Sign-in address that comes back to the current page, without the sign-in's own parameters. */
export function loginUrl(loc: Pick<Location, 'pathname' | 'search'>): string {
  const params = new URLSearchParams(loc.search);
  params.delete('authError');
  params.delete('signedOut');
  const query = params.toString();
  return `/api/auth/login?returnTo=${encodeURIComponent(loc.pathname + (query ? `?${query}` : ''))}`;
}

/** The books kept for offline use must not stay on a device once its user is signed out. */
function forgetCachedBooks(): void {
  try {
    localStorage.removeItem(BOOK_CACHE_KEY);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly http = inject(HttpClient);
  readonly session = inject(SESSION);
  readonly user = this.session.kind === 'signedIn' ? this.session.user : null;
  readonly signedOutReason = this.session.kind === 'signedOut' ? this.session.reason : null;

  signIn(): void {
    location.assign(loginUrl(location));
  }

  async signOut(): Promise<void> {
    let redirectTo = '/?signedOut=1';
    try {
      redirectTo = (await firstValueFrom(this.http.post<{ redirectTo: string }>('/api/auth/logout', null))).redirectTo;
    } catch {
      // Already signed out on the server: still forget everything here.
    }
    forgetCachedBooks();
    location.assign(redirectTo);
  }
}

/** A session that ends while the app is open (expired cookie) sends the user back through sign-in. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(Auth);
  return next(req).pipe(
    catchError((e: unknown) => {
      const expired = e instanceof HttpErrorResponse && e.status === 401 && req.url.startsWith('/api/') && !req.url.startsWith('/api/auth/');
      if (expired && auth.session.kind !== 'signedOut') auth.signIn();
      return throwError(() => e);
    }),
  );
};
