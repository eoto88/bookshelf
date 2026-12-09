import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { I18n } from '../i18n/i18n';
import { Auth } from '../services/auth';

/** Shown instead of the library when nobody is signed in: after a sign-out or a failed sign-in. */
@Component({
  selector: 'app-signed-out',
  imports: [MatButtonModule, MatIconModule],
  template: `
    <section class="card" role="alert">
      <mat-icon class="lock">lock</mat-icon>
      <h1>{{ t.appTitle }}</h1>
      <p>{{ t.signedOut[auth.signedOutReason ?? 'signedOut'] }}</p>
      <button mat-flat-button (click)="auth.signIn()"><mat-icon>login</mat-icon>{{ t.signIn }}</button>
    </section>
  `,
  styles: `
    :host { display: grid; place-items: center; min-height: 100dvh; padding: 16px; box-sizing: border-box; }
    .card {
      max-width: 420px; padding: 32px 28px; border-radius: 8px; text-align: center;
      color: var(--cream);
      background: var(--grain), linear-gradient(180deg, #5a3519 0%, #3d2311 55%, #2e1a0d 100%);
      border: 2px solid var(--brass-2);
      box-shadow: 0 1px 0 var(--brass-1) inset, 0 10px 30px rgba(0, 0, 0, 0.45);
    }
    .lock { color: var(--brass-1); font-size: 40px; width: 40px; height: 40px; }
    h1 { font-family: var(--serif); font-size: 2rem; margin: 8px 0 12px; }
    p { margin: 0 0 24px; line-height: 1.5; }
  `,
})
export class SignedOut {
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
}
