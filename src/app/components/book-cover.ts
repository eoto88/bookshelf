import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../i18n/i18n';
import { Book } from '../models/book';
import { spineLook } from '../models/spine';

/**
 * A book's cover. Books without one (or whose image fails to load) get a cover made
 * on the spot: leather in the colour of their spine, title and author in gilt letters.
 */
@Component({
  selector: 'app-book-cover',
  host: {
    class: 'book-cover',
    '[style.--leather]': 'color()',
  },
  template: `
    @if (src(); as url) {
      <img [src]="url" [alt]="t.coverOf(book().title)" referrerpolicy="no-referrer" (error)="failed.set(url)" />
    } @else {
      <div class="made" role="img" [attr.aria-label]="t.coverOf(book().title)">
        <span class="title">{{ book().title }}</span>
        <span class="ornament" aria-hidden="true">❦</span>
        <span class="author">{{ book().author }}</span>
      </div>
    }
  `,
  styles: `
    :host {
      display: block; aspect-ratio: 2 / 3; container-type: inline-size;
      border-radius: 2px 4px 4px 2px; overflow: hidden;
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.08) inset, 0 10px 24px rgba(0, 0, 0, 0.55), 0 2px 4px rgba(0, 0, 0, 0.4);
      background: #1a0f08;
    }
    img { display: block; width: 100%; height: 100%; object-fit: cover; }

    .made {
      position: relative; height: 100%; box-sizing: border-box;
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5cqi;
      padding: 14cqi 12cqi 12cqi 16cqi; text-align: center;
      color: #e9cd8c; font-family: var(--serif);
      background:
        linear-gradient(90deg, rgba(0, 0, 0, 0.45) 0 5%, rgba(255, 255, 255, 0.12) 5.5%, transparent 7%), /* hinge */
        radial-gradient(ellipse at 30% 20%, rgba(255, 255, 255, 0.16), transparent 60%),
        radial-gradient(ellipse at 80% 100%, rgba(0, 0, 0, 0.4), transparent 60%),
        var(--leather);
    }
    /* Gilt double frame. */
    .made::before, .made::after {
      content: ''; position: absolute; pointer-events: none;
      border: 1px solid rgba(233, 205, 140, 0.7);
    }
    .made::before { inset: 6cqi 5cqi 5cqi 10cqi; }
    .made::after { inset: 8cqi 7cqi 7cqi 12cqi; border-color: rgba(233, 205, 140, 0.35); }

    .title {
      font-size: 10cqi; font-weight: 700; line-height: 1.1; letter-spacing: 0.02em;
      text-shadow: 0 1px 0 rgba(0, 0, 0, 0.6);
      display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden;
    }
    .ornament { font-size: 9cqi; opacity: 0.8; }
    .author { font-size: 7cqi; font-style: italic; font-weight: 600; opacity: 0.9; }
  `,
})
export class BookCover {
  readonly book = input.required<Book>();
  protected readonly t = inject(I18n).t;
  protected readonly failed = signal<string | null>(null);
  protected readonly color = computed(() => spineLook(this.book()).color);
  protected readonly src = computed(() => {
    const url = this.book().coverUrl;
    return url && url !== this.failed() ? url : null;
  });
}
