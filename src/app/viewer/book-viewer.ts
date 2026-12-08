import { Component, DestroyRef, computed, effect, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { BookCover } from '../components/book-cover';
import { RatingStars } from '../components/rating-stars';
import { READING_ICONS } from '../components/reading-badge';
import { Book, dayToDate, isOverdue, type StatusChoice } from '../models/book';
import { BookActions } from '../services/book-actions';
import { BookBrowser, sortBooks } from '../services/book-browser';
import { BookStore } from '../services/book-store';
import { ViewerNav, preload } from './viewer-nav';
import { I18n } from '../i18n/i18n';

const SWIPE_MIN = 60; // px

/**
 * One book at a time, on a lectern: big cover, its card, its loans.
 * Pages through the books in the order they are shown (table or shelves),
 * with the arrows, the keyboard (← → Esc) or a swipe.
 */
@Component({
  selector: 'app-book-viewer',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, BookCover, RatingStars],
  host: {
    class: 'viewer',
    role: 'dialog',
    'aria-modal': 'true',
    '[attr.aria-label]': 'book()?.title ?? t.book',
    '(document:keydown)': 'onKey($event)',
  },
  template: `
    <button mat-icon-button class="close" (click)="close()" [matTooltip]="t.closeKey" [attr.aria-label]="t.close">
      <mat-icon>close</mat-icon>
    </button>

    @if (book(); as b) {
      <div class="stage" (pointerdown)="swipeStart($event)" (pointerup)="swipeEnd($event)" (pointercancel)="swipeX = null">
        <button mat-icon-button class="nav prev" [disabled]="!previous()" (click)="go('prev')" [matTooltip]="t.previousBookKey" [attr.aria-label]="t.previousBook">
          <mat-icon>chevron_left</mat-icon>
        </button>
        <div class="lectern">
          <app-book-cover class="cover" [book]="b" />
          <div class="ledge" aria-hidden="true"></div>
        </div>
        <button mat-icon-button class="nav next" [disabled]="!following()" (click)="go('next')" [matTooltip]="t.nextBookKey" [attr.aria-label]="t.nextBook">
          <mat-icon>chevron_right</mat-icon>
        </button>
      </div>

      <article class="sheet">
        <p class="counter">{{ index() + 1 }} / {{ sequence().length }}</p>
        <h1>{{ b.title }}</h1>
        @if (b.author) { <p class="author">{{ b.author }}</p> }

        <dl>
          @if (b.year) { <dt>{{ t.year }}</dt><dd>{{ b.year }}</dd> }
          @if (b.genre) { <dt>{{ t.genre }}</dt><dd>{{ b.genre }}</dd> }
          @if (b.publisher) { <dt>{{ t.publisher }}</dt><dd>{{ b.publisher }}</dd> }
          @if (b.location) { <dt>{{ t.location }}</dt><dd>{{ b.location }}</dd> }
          @if (b.isbn) { <dt>{{ t.isbn }}</dt><dd>{{ b.isbn }}</dd> }
        </dl>

        @let r = b.reading;
        @let status = r?.status ?? 'unset';
        <section class="reading" [attr.aria-label]="t.reading">
          <button mat-stroked-button class="reading-status" [class.reading]="status === 'reading'" [class.read]="status === 'read'" [matMenuTriggerFor]="readingMenu"
            [matTooltip]="t.changeReadingStatus" [attr.aria-label]="t.changeReadingStatus + ' : ' + t.readingStatus[status]">
            <mat-icon>{{ readingIcons[status] }}</mat-icon>{{ t.readingStatus[status] }}<mat-icon iconPositionEnd>arrow_drop_down</mat-icon>
          </button>
          <mat-menu #readingMenu="matMenu">
            @for (s of readingChoices; track s) {
              <button mat-menu-item [disabled]="s === status" (click)="store.setReadingStatus(b.id, s)">
                <mat-icon>{{ readingIcons[s] }}</mat-icon>{{ t.readingStatus[s] }}
              </button>
            }
          </mat-menu>
          <app-rating-stars [rating]="r?.rating" editable (rate)="store.rate(b.id, $event)" />
          @if (r?.startedOn || r?.finishedOn) {
            <p class="reading-dates">
              @if (r?.startedOn) { {{ t.startedOn }} {{ day(r!.startedOn!) | date: 'longDate' }} }
              @if (r?.startedOn && r?.finishedOn) { · }
              @if (r?.finishedOn) { {{ r?.startedOn ? t.finishedOnLower((day(r!.finishedOn!) | date: 'longDate')!) : t.finishedOn + ' ' + (day(r!.finishedOn!) | date: 'longDate') }} }
            </p>
          }
        </section>

        @if (b.notes) { <p class="notes">{{ b.notes }}</p> }

        @if (b.loan; as loan) {
          <div class="status lent" [class.overdue]="overdue()">
            <mat-icon>{{ overdue() ? 'warning' : 'person' }}</mat-icon>
            <div>
              <strong>{{ t.lentTo(loan.friend) }}</strong>@if (loan.contact) { · {{ loan.contact }} }
              <div>
                {{ t.loanSinceLower((loan.borrowedOn | date: 'longDate')!) }}
                @if (loan.dueDate) { · {{ t.dueOn((loan.dueDate | date: 'longDate')!) }} }
              </div>
              @if (loan.notes) { <div class="loan-notes">{{ loan.notes }}</div> }
            </div>
          </div>
        } @else {
          <div class="status"><mat-icon>check</mat-icon><span>{{ t.onShelf }}</span></div>
        }

        <div class="actions">
          @if (b.loan) {
            <button mat-flat-button (click)="actions.giveBack(b)"><mat-icon>assignment_return</mat-icon>{{ t.giveBack }}</button>
          } @else {
            <button mat-flat-button (click)="actions.lend(b)"><mat-icon>handshake</mat-icon>{{ t.lend }}</button>
          }
          <button mat-stroked-button (click)="actions.edit(b)"><mat-icon>edit</mat-icon>{{ t.edit }}</button>
          <button mat-icon-button [matMenuTriggerFor]="more" [attr.aria-label]="t.moreActions"><mat-icon>more_vert</mat-icon></button>
          <mat-menu #more="matMenu">
            <button mat-menu-item (click)="actions.lookUp(b)"><mat-icon>travel_explore</mat-icon>{{ t.lookUp }}</button>
            <button mat-menu-item (click)="remove(b)"><mat-icon>delete</mat-icon>{{ t.delete }}</button>
          </mat-menu>
        </div>

        <h2>{{ t.loanHistory }}</h2>
        @for (h of b.history; track $index) {
          <p class="past">
            <mat-icon>history</mat-icon>
            <span><strong>{{ h.friend }}</strong> · {{ h.borrowedOn | date: 'mediumDate' }} → {{ h.returnedOn | date: 'mediumDate' }}</span>
          </p>
        } @empty {
          <p class="muted">{{ t.neverLent }}</p>
        }
      </article>
    } @else {
      <div class="missing">
        <p>{{ t.bookMissing }}</p>
        <button mat-flat-button (click)="close()">{{ t.backToLibrary }}</button>
      </div>
    }
  `,
  styleUrl: './book-viewer.scss',
})
export class BookViewer {
  readonly id = input.required<string>();

  protected readonly actions = inject(BookActions);
  protected readonly store = inject(BookStore);
  private readonly browser = inject(BookBrowser);
  private readonly nav = inject(ViewerNav);
  private readonly dialog = inject(MatDialog);
  protected readonly t = inject(I18n).t;
  protected readonly readingIcons = READING_ICONS;
  protected readonly readingChoices: StatusChoice[] = ['to-read', 'reading', 'read', 'unset'];
  protected readonly day = dayToDate;

  protected readonly book = computed(() => this.store.books().find((b) => b.id === this.id()));
  protected readonly overdue = computed(() => {
    const b = this.book();
    return !!b && isOverdue(b);
  });

  /** The books as shown on the page; all books by title if this one is filtered out (e.g. opened from a link). */
  protected readonly sequence = computed(() => {
    const shown = this.browser.sequence();
    return shown.some((b) => b.id === this.id())
      ? shown
      : sortBooks(this.store.books(), { active: 'title', direction: 'asc' });
  });
  protected readonly index = computed(() => this.sequence().findIndex((b) => b.id === this.id()));
  protected readonly previous = computed<Book | undefined>(() => this.sequence()[this.index() - 1]);
  protected readonly following = computed<Book | undefined>(() => this.sequence()[this.index() + 1]);

  protected swipeX: number | null = null;
  private swipeY = 0;

  constructor() {
    // Load the neighbours' covers ahead of time so paging is instant.
    effect(() => {
      for (const b of [this.previous(), this.following()]) if (b?.coverUrl) preload(b.coverUrl, 0);
    });
    // The page behind must not scroll while the viewer is open.
    const body = document.body;
    const overflow = body.style.overflow;
    body.style.overflow = 'hidden';
    inject(DestroyRef).onDestroy(() => (body.style.overflow = overflow));
  }

  protected go(direction: 'next' | 'prev'): void {
    const target = direction === 'next' ? this.following() : this.previous();
    if (target) this.nav.go(target, direction);
  }

  protected close(): void {
    this.nav.close(this.id());
  }

  protected async remove(book: Book): Promise<void> {
    if (!(await this.actions.confirmRemove(book))) return;
    const neighbour = this.following() ?? this.previous();
    if (neighbour) await this.nav.go(neighbour, this.following() ? 'next' : 'prev');
    else await this.nav.close(book.id);
    this.actions.remove(book);
  }

  protected onKey(event: KeyboardEvent): void {
    if (this.dialog.openDialogs.length || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], .mat-mdc-menu-panel')) return;
    if (event.key === 'ArrowRight') this.go('next');
    else if (event.key === 'ArrowLeft') this.go('prev');
    else if (event.key === 'Escape') this.close();
    else return;
    event.preventDefault();
  }

  protected swipeStart(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    this.swipeX = event.clientX;
    this.swipeY = event.clientY;
  }

  protected swipeEnd(event: PointerEvent): void {
    if (this.swipeX === null) return;
    const dx = event.clientX - this.swipeX;
    const dy = event.clientY - this.swipeY;
    this.swipeX = null;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    this.go(dx < 0 ? 'next' : 'prev');
  }
}
