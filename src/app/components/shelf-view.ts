import { Component, inject } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Book } from '../models/book';
import { spineLook } from '../models/spine';
import { BookBrowser, NO_LOCATION } from '../services/book-browser';
import { I18n } from '../i18n/i18n';
import { BookStore } from '../services/book-store';
import { ViewerNav } from '../viewer/viewer-nav';

/**
 * The bookcase as it stands: one shelf per location, book spines side by side.
 * Books not matching the search are dimmed rather than removed, so the shelves keep their shape.
 */
@Component({
  selector: 'app-shelf-view',
  imports: [MatTooltipModule],
  template: `
    @for (shelf of browser.shelves(); track shelf.location) {
      @let name = shelf.location === noLocation ? t.noLocation : shelf.location;
      <section class="shelf" [attr.aria-label]="name">
        <h3 class="label"><span>{{ name }}</span><small>{{ shelf.books.length }}</small></h3>
        <div class="row">
          @for (b of shelf.books; track b.id) {
            @let look = spine(b);
            @let shown = browser.matches()(b);
            <button class="slot" [class.dim]="!shown" [attr.tabindex]="shown ? 0 : -1"
              (click)="nav.open(b, spineEl)"
              [matTooltip]="b.title + (b.author ? ' — ' + b.author : '') + (b.location && b.location !== shelf.location ? ' · ' + b.location : '') + (b.loan ? ' (' + t.lentToShort(b.loan.friend) + ')' : '')"
              [attr.aria-label]="b.title + (b.loan ? t.lentSuffix : '')">
              <span #spineEl class="spine" [class.missing]="!!b.loan" [attr.data-spine]="b.id"
                [style.--leather]="look.color" [style.--h]="look.height" [style.--w]="look.width">
                <span class="title">{{ b.title }}</span>
              </span>
            </button>
          }
        </div>
      </section>
    } @empty {
      <p class="empty">{{ t.emptyLibrary }}</p>
    }
  `,
  styles: `
    :host { display: block; padding: 6px 10px 2px; --row: 172px; --plank: 12px; }

    .shelf + .shelf { margin-top: 18px; }
    // Small brass label screwed to the shelf.
    .label {
      display: inline-flex; align-items: baseline; gap: 8px; margin: 6px 0 4px 6px; padding: 3px 12px;
      font-family: var(--serif); font-size: 1.05rem; font-weight: 700; font-style: italic; color: var(--brass-ink);
      border-radius: 3px; border: 1px solid #6b4f1d;
      background: linear-gradient(135deg, var(--brass-1), var(--brass-2) 50%, #e9cd8c 60%, var(--brass-3));
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 2px 4px rgba(0, 0, 0, 0.4);
      small { font-family: Roboto, sans-serif; font-size: 0.75rem; font-style: normal; opacity: 0.75; }
    }

    // Each line of books stands on its own plank, drawn in the background every --row pixels.
    .row {
      display: flex; flex-wrap: wrap; padding: 0 8px;
      background:
        linear-gradient(180deg,
          rgba(0, 0, 0, 0.45), transparent 14px,
          transparent calc(100% - var(--plank)),
          #d9a56f calc(100% - var(--plank)) calc(100% - var(--plank) + 2px),
          #a8713f calc(100% - var(--plank) + 2px) calc(100% - 6px),
          #7d4e28 calc(100% - 6px) calc(100% - 2px),
          #3a2212 calc(100% - 2px))
        0 0 / 100% var(--row) repeat-y;
    }

    .slot {
      all: unset; box-sizing: border-box; cursor: pointer;
      height: var(--row); padding: 0 1px var(--plank);
      display: flex; align-items: flex-end;
      &:focus-visible .spine { outline: 2px solid var(--brass-1); outline-offset: 2px; }
      &:hover .spine, &:focus-visible .spine { transform: translateY(-8px); }
      &.dim { cursor: default; .spine { opacity: 0.18; filter: grayscale(0.7); transform: none; } }
    }

    .spine {
      position: relative; box-sizing: border-box; display: flex; align-items: center; justify-content: center;
      width: calc(var(--w) * var(--thickness, 1px));
      height: calc((var(--row) - var(--plank) - 16px) * var(--h) / 100);
      padding: 10px 0; border-radius: 2px 2px 0 0;
      background:
        linear-gradient(180deg,
          transparent 5%, #d8b46a 5% 7%, transparent 7% 9%, #d8b46a 9% 10%, transparent 10%
          90%, #d8b46a 90% 91%, transparent 91% 93%, #d8b46a 93% 95%, transparent 95%),
        linear-gradient(90deg, rgba(0, 0, 0, 0.45), rgba(255, 255, 255, 0.16) 35%, rgba(0, 0, 0, 0.05) 60%, rgba(0, 0, 0, 0.5)),
        var(--leather);
      box-shadow: 2px 0 3px rgba(0, 0, 0, 0.5), -1px 0 0 rgba(0, 0, 0, 0.35);
      transition: transform 0.18s ease-out, opacity 0.2s;

      &.missing {
        background: rgba(0, 0, 0, 0.25); box-shadow: none;
        border: 1px dashed rgba(243, 228, 198, 0.25); border-bottom: 0;
        .title { opacity: 0.35; }
      }
    }
    // French spines read from bottom to top, English ones from top to bottom.
    .title {
      writing-mode: vertical-rl; transform: rotate(180deg);
      :host-context(html[lang|='en']) & { transform: none; }
      max-height: 76%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
      font-family: var(--serif); font-size: 0.82rem; font-weight: 700; letter-spacing: 0.03em;
      color: #ecd598; text-shadow: 0 1px 0 rgba(0, 0, 0, 0.7);
    }

    .empty { padding: 40px; text-align: center; color: rgba(243, 228, 198, 0.7); font-family: var(--serif); font-size: 1.2rem; font-style: italic; }

    @media (max-width: 720px) {
      :host { --row: 136px; --thickness: 0.8px; padding: 4px 4px 0; }
      .row { padding: 0 4px; }
      .spine { padding: 6px 0; }
      .title { font-size: 0.72rem; }
    }
  `,
})
export class ShelfView {
  protected readonly browser = inject(BookBrowser);
  protected readonly nav = inject(ViewerNav);
  protected readonly store = inject(BookStore);
  protected readonly t = inject(I18n).t;
  protected readonly noLocation = NO_LOCATION;
  protected readonly spine = (book: Book) => spineLook(book);
}
