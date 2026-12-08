import { Component, booleanAttribute, inject, input, output } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MAX_RATING } from '../models/book';
import { I18n } from '../i18n/i18n';

/**
 * A 1–5 rating as stars. Read-only by default (nothing shown without a rating); with `editable`,
 * each star is a button, and clicking the current rating removes it.
 * Plain ★/☆ characters: the icon font is loaded without its "filled" variant.
 */
@Component({
  selector: 'app-rating-stars',
  imports: [MatTooltipModule],
  template: `
    @if (editable()) {
      <span class="stars" role="group" [attr.aria-label]="t.rating">
        @for (n of scale; track n) {
          <button type="button" class="star" [class.on]="n <= (rating() ?? 0)" (click)="pick(n)"
            [attr.aria-pressed]="rating() === n" [attr.aria-label]="rating() === n ? t.clearRating : t.rateAs(n)"
            [matTooltip]="rating() === n ? t.clearRating : t.rateAs(n)">{{ n <= (rating() ?? 0) ? '★' : '☆' }}</button>
        }
      </span>
    } @else if (rating(); as r) {
      <span class="stars" role="img" [attr.aria-label]="t.ratingOutOf(r)" [matTooltip]="t.ratingOutOf(r)"
        >{{ '★'.repeat(r) }}<span class="off">{{ '☆'.repeat(max - r) }}</span></span
      >
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .stars { color: var(--brass-1); letter-spacing: 1px; white-space: nowrap; line-height: 1; }
    .off { opacity: 0.35; }
    .star {
      font: inherit; font-size: 1.5rem; line-height: 1; color: var(--brass-1); background: none; border: 0;
      padding: 2px; cursor: pointer; opacity: 0.45; transition: transform 0.1s, opacity 0.1s;
    }
    .star.on { opacity: 1; }
    .star:hover, .star:focus-visible { transform: scale(1.2); opacity: 1; }
    .star:focus-visible { outline: 2px solid var(--brass-1); outline-offset: 1px; border-radius: 4px; }
  `,
})
export class RatingStars {
  readonly rating = input<number | undefined>();
  readonly editable = input(false, { transform: booleanAttribute });
  /** The new rating, or undefined when the current one was clicked to remove it. */
  readonly rate = output<number | undefined>();

  protected readonly t = inject(I18n).t;
  protected readonly max = MAX_RATING;
  protected readonly scale = Array.from({ length: MAX_RATING }, (_, i) => i + 1);

  protected pick(n: number): void {
    this.rate.emit(this.rating() === n ? undefined : n);
  }
}
