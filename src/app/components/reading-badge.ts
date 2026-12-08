import { Component, booleanAttribute, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Book, dayToDate, type StatusChoice } from '../models/book';
import { I18n } from '../i18n/i18n';
import { RatingStars } from './rating-stars';

/** Icon of each reading status, shared by the table, the viewer and the filters. */
export const READING_ICONS: Record<StatusChoice, string> = {
  'to-read': 'bookmark',
  reading: 'menu_book',
  read: 'task_alt',
  unset: 'remove',
};

/** Reading status and rating of a book, for the table. Shows nothing for a book never sorted. */
@Component({
  selector: 'app-reading-badge',
  imports: [DatePipe, MatIconModule, MatTooltipModule, RatingStars],
  template: `
    @let r = book().reading;
    @if (r?.status; as s) {
      <span class="badge" [class.reading]="s === 'reading'" [class.read]="s === 'read'" [class.to-read]="s === 'to-read'"
        [matTooltip]="t.readingStatus[s] + (r?.startedOn ? ' · ' + t.startedOnLower((day(r!.startedOn!) | date: 'longDate')!) : '')
          + (r?.finishedOn ? ' · ' + t.finishedOnLower((day(r!.finishedOn!) | date: 'longDate')!) : '')">
        <mat-icon [attr.aria-hidden]="!compact()" [attr.aria-label]="compact() ? t.readingStatus[s] : null">{{ icons[s] }}</mat-icon>
        @if (!compact()) { <span>{{ t.readingStatus[s] }}</span> }
      </span>
    }
    <app-rating-stars [rating]="r?.rating" />
  `,
  styles: `
    :host { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .badge { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
    mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .reading { color: var(--brass-1); }
    .read { color: #a9cfb2; }
    .to-read { color: rgba(243, 228, 198, 0.75); }
  `,
})
export class ReadingBadge {
  readonly book = input.required<Book>();
  /** Icon only, for narrow screens. */
  readonly compact = input(false, { transform: booleanAttribute });

  protected readonly t = inject(I18n).t;
  protected readonly icons = READING_ICONS;
  protected readonly day = dayToDate;
}
