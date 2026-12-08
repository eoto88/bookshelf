import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { BookDialog } from '../dialogs/book-dialog';
import { ConfirmData, ConfirmDialog } from '../dialogs/confirm-dialog';
import { LendDialog } from '../dialogs/lend-dialog';
import { LookupDialog } from '../dialogs/lookup-dialog';
import { Book, BookDraft, Loan } from '../models/book';
import { BookStore } from './book-store';
import { I18n } from '../i18n/i18n';

/** What can be done to a book, with its dialogs and confirmations. Used by the table, the shelves and the viewer. */
@Injectable({ providedIn: 'root' })
export class BookActions {
  private readonly store = inject(BookStore);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  private readonly t = inject(I18n).t;

  async add(): Promise<void> {
    const draft = await firstValueFrom(
      this.dialog.open<BookDialog, Book | null, BookDraft>(BookDialog, { data: null, width: '560px', maxWidth: '95vw' }).afterClosed(),
    );
    if (!draft) return;
    this.store.add(draft);
    this.snack.open(this.t.added(draft.title), undefined, { duration: 2500 });
  }

  async edit(book: Book): Promise<void> {
    const draft = await firstValueFrom(
      this.dialog.open<BookDialog, Book | null, BookDraft>(BookDialog, { data: book, width: '560px', maxWidth: '95vw' }).afterClosed(),
    );
    if (draft) this.store.update(book.id, draft);
  }

  async lend(book: Book): Promise<void> {
    const loan = await firstValueFrom(
      this.dialog.open<LendDialog, Book, Loan>(LendDialog, { data: book, width: '480px', maxWidth: '95vw' }).afterClosed(),
    );
    if (!loan) return;
    this.store.lend(book.id, loan);
    this.snack.open(this.t.lentSnack(book.title, loan.friend), undefined, { duration: 2500 });
  }

  giveBack(book: Book): void {
    const friend = book.loan?.friend ?? '';
    this.store.returnBook(book.id);
    this.snack.open(this.t.returnedSnack(book.title, friend), undefined, { duration: 2500 });
  }

  confirmRemove(book: Book): Promise<boolean | undefined> {
    return firstValueFrom(
      this.dialog
        .open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, {
          data: { title: this.t.confirmDeleteTitle, message: this.t.confirmDeleteMessage(book.title), confirm: this.t.delete },
        })
        .afterClosed(),
    );
  }

  /** Removes a book, with an undo button to put it back. */
  remove(book: Book): void {
    const removed = this.store.remove(book.id);
    this.snack
      .open(this.t.deleted(book.title), this.t.cancel, { duration: 5000 })
      .onAction()
      .subscribe(() => removed && this.store.restore(removed));
  }

  /** Searches the online catalogues and applies the fields the user picked. */
  async lookUp(book: Book): Promise<void> {
    const patch = await firstValueFrom(
      this.dialog.open<LookupDialog, Book, Partial<BookDraft>>(LookupDialog, { data: book, width: '640px', maxWidth: '95vw' }).afterClosed(),
    );
    if (!patch || !Object.keys(patch).length) return;
    // A new cover hasn't been measured yet.
    this.store.update(book.id, patch.coverUrl ? { ...patch, coverWidth: undefined } : patch);
    const n = Object.keys(patch).length;
    let message = this.t.fieldsUpdated(n);
    if (patch.coverUrl) {
      // Keep a copy of the new cover on our server rather than linking to the catalogue.
      try {
        await this.store.cacheCover(book.id);
      } catch (e) {
        message += ` · ${this.t.coverNotSaved((e as Error).message)}`;
      }
    }
    this.snack.open(message, undefined, { duration: patch.coverUrl ? 4000 : 2500 });
  }
}
