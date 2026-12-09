import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { Auth, SESSION, type Session, authInterceptor, loadSession, loginUrl } from './auth';
import { BOOK_CACHE_KEY } from './book-store';

describe('loadSession', () => {
  const answer = (status: number, body: unknown = {}) =>
    (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const at = (search = '', pathname = '/livre/7') => ({ search, pathname, assign: vi.fn() }) as unknown as Location & { assign: ReturnType<typeof vi.fn> };

  it('knows the signed-in user', async () => {
    const user = { sub: 'u-1', name: 'Marie', groups: [] };
    expect(await loadSession(answer(200, { authEnabled: true, user }), at())).toEqual({ kind: 'signedIn', user });
  });

  it('leaves the app open when sign-in is off or the server is unreachable', async () => {
    expect(await loadSession(answer(200, { authEnabled: false }), at())).toEqual({ kind: 'open' });
    const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect(await loadSession(offline, at())).toEqual({ kind: 'open' });
  });

  it('goes to the sign-in page without a session, and never starts the app', async () => {
    const loc = at('?x=1');
    let settled = false;
    void loadSession(answer(401), loc).then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(loc.assign).toHaveBeenCalledWith('/api/auth/login?returnTo=%2Flivre%2F7%3Fx%3D1');
    expect(settled).toBe(false);
  });

  it('explains a failed sign-in or a sign-out instead of looping, and forgets the cached books', async () => {
    localStorage.setItem(BOOK_CACHE_KEY, '[{"title":"secret"}]');
    const loc = at('?authError=denied');
    expect(await loadSession(answer(401), loc)).toEqual({ kind: 'signedOut', reason: 'denied' });
    expect(loc.assign).not.toHaveBeenCalled();
    expect(localStorage.getItem(BOOK_CACHE_KEY)).toBeNull();
    expect(await loadSession(answer(401), at('?signedOut=1'))).toEqual({ kind: 'signedOut', reason: 'signedOut' });
    expect(await loadSession(answer(401), at('?authError=<script>'))).toEqual({ kind: 'signedOut', reason: 'failed' });
  });
});

describe('loginUrl', () => {
  it('comes back to the current page without the sign-in parameters', () => {
    expect(loginUrl({ pathname: '/', search: '?authError=failed' })).toBe('/api/auth/login?returnTo=%2F');
    expect(loginUrl({ pathname: '/livre/2', search: '?signedOut=1&a=b' })).toBe('/api/auth/login?returnTo=%2Flivre%2F2%3Fa%3Db');
  });
});

describe('authInterceptor', () => {
  function setup(session: Session) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), { provide: SESSION, useValue: session }],
    });
    const signIn = vi.spyOn(TestBed.inject(Auth), 'signIn').mockImplementation(() => {});
    return { http: TestBed.inject(HttpClient), ctrl: TestBed.inject(HttpTestingController), signIn };
  }

  it('signs in again when the session expires', async () => {
    const { http, ctrl, signIn } = setup({ kind: 'signedIn', user: { sub: 'u', name: 'U', groups: [] } });
    const call = firstValueFrom(http.get('/api/books'));
    ctrl.expectOne('/api/books').flush({ code: 'unauthenticated' }, { status: 401, statusText: 'Unauthorized' });
    await expect(call).rejects.toBeTruthy();
    expect(signIn).toHaveBeenCalled();
  });

  it('stays on the signed-out screen', async () => {
    const { http, ctrl, signIn } = setup({ kind: 'signedOut', reason: 'denied' });
    const call = firstValueFrom(http.get('/api/books'));
    ctrl.expectOne('/api/books').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(call).rejects.toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('ignores errors other than 401', async () => {
    const { http, ctrl, signIn } = setup({ kind: 'signedIn', user: { sub: 'u', name: 'U', groups: [] } });
    const call = firstValueFrom(http.get('/api/books'));
    ctrl.expectOne('/api/books').flush({}, { status: 500, statusText: 'Error' });
    await expect(call).rejects.toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });
});
