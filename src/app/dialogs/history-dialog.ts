import { Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { Book, BookDraft } from '../models/book';
import { BookStore } from '../services/book-store';
import { LookupDialog } from './lookup-dialog';

@Component({
  selector: 'app-history-dialog',
  imports: [DatePipe, MatDialogModule, MatButtonModule, MatListModule, MatIconModule],
  template: `
    @let book = this.book();
    <h2 mat-dialog-title>{{ book.title }}</h2>
    <mat-dialog-content>
      <div class="header">
        @if (book.coverUrl) {
          <img class="cover" [src]="book.coverUrl" alt="Couverture" referrerpolicy="no-referrer" />
        }
        <p class="meta">
          {{ book.author }}@if (book.year) { · {{ book.year }} }@if (book.genre) { · {{ book.genre }} }
          @if (book.publisher) { <br />{{ book.publisher }} }
          @if (book.location) { <br />📍 {{ book.location }} }
          @if (book.isbn) { <br />ISBN {{ book.isbn }} }
        </p>
      </div>
      @if (book.notes) { <p class="notes">{{ book.notes }}</p> }

      @if (book.loan; as loan) {
        <h3>Prêt en cours</h3>
        <mat-list>
          <mat-list-item>
            <mat-icon matListItemIcon>person</mat-icon>
            <span matListItemTitle>{{ loan.friend }}@if (loan.contact) { — {{ loan.contact }} }</span>
            <span matListItemLine>
              Depuis le {{ loan.borrowedOn | date: 'longDate' }}
              @if (loan.dueDate) { · à rendre le {{ loan.dueDate | date: 'longDate' }} }
            </span>
            @if (loan.notes) { <span matListItemLine>{{ loan.notes }}</span> }
          </mat-list-item>
        </mat-list>
      }

      <h3>Historique des prêts</h3>
      @if (book.history.length) {
        <mat-list>
          @for (h of book.history; track $index) {
            <mat-list-item>
              <mat-icon matListItemIcon>history</mat-icon>
              <span matListItemTitle>{{ h.friend }}</span>
              <span matListItemLine>
                {{ h.borrowedOn | date: 'longDate' }} → {{ h.returnedOn | date: 'longDate' }}
              </span>
            </mat-list-item>
          }
        </mat-list>
      } @else {
        <p class="empty">Ce livre n'a jamais été prêté.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="lookUp()"><mat-icon>travel_explore</mat-icon>Rechercher en ligne</button>
      <button mat-button mat-dialog-close>Fermer</button>
    </mat-dialog-actions>
  `,
  styles: `
    .header { display: flex; gap: 16px; align-items: flex-start; }
    .cover { width: 90px; height: auto; max-height: 140px; object-fit: contain; border-radius: 2px; box-shadow: 0 2px 6px rgba(0,0,0,.35); flex: none; }
    .meta { color: var(--mat-sys-on-surface-variant); margin-top: 0; }
    .notes { font-style: italic; }
    h3 { font: var(--mat-sys-title-small); margin: 16px 0 0; }
    .empty { color: var(--mat-sys-on-surface-variant); }
  `,
})
export class HistoryDialog {
  private readonly initial = inject<Book>(MAT_DIALOG_DATA);
  private readonly store = inject(BookStore);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  /** Live view of the book, so updates show up immediately. */
  protected readonly book = computed(() => this.store.books().find((b) => b.id === this.initial.id) ?? this.initial);

  lookUp(): void {
    this.dialog
      .open<LookupDialog, Book, Partial<BookDraft>>(LookupDialog, { data: this.book(), width: '640px', maxWidth: '95vw' })
      .afterClosed()
      .subscribe(async (patch) => {
        if (!patch || !Object.keys(patch).length) return;
        this.store.update(this.initial.id, patch);
        const n = Object.keys(patch).length;
        let message = `${n} information${n > 1 ? 's' : ''} mise${n > 1 ? 's' : ''} à jour`;
        if (patch.coverUrl) {
          // Keep a copy of the new cover on our server rather than linking to the catalogue.
          try {
            await this.store.cacheCover(this.initial.id);
          } catch (e) {
            message += ` · couverture non enregistrée sur le serveur (${(e as Error).message})`;
          }
        }
        this.snack.open(message, undefined, { duration: patch.coverUrl ? 4000 : 2500 });
      });
  }
}
