import { Component, TemplateRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { map } from 'rxjs';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Book, BookDraft, Loan, isOverdue } from './models/book';
import { compareValues } from './collation';
import { BookStore } from './services/book-store';
import { BookDialog } from './dialogs/book-dialog';
import { LendDialog } from './dialogs/lend-dialog';
import { HistoryDialog } from './dialogs/history-dialog';
import { ConfirmDialog, ConfirmData } from './dialogs/confirm-dialog';

type StatusFilter = 'all' | 'available' | 'lent' | 'overdue';

/** Leather colours used for the book spines drawn on the shelves. */
const SPINE_COLORS = ['#7b1e1e', '#1f4d3a', '#1e3557', '#8a6a1f', '#4b2346', '#245c5f', '#5b3a1e', '#2f2f35', '#6b2f12', '#3d4f1c'];

@Component({
  selector: 'app-root',
  imports: [
    DatePipe, FormsModule, MatToolbarModule, MatTableModule, MatSortModule, MatPaginatorModule,
    MatFormFieldModule, MatInputModule, MatButtonModule, MatButtonToggleModule, MatIconModule,
    MatMenuModule, MatTooltipModule, MatChipsModule,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly store = inject(BookStore);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  protected readonly isOverdue = isOverdue;
  protected readonly compact = toSignal(
    inject(BreakpointObserver).observe('(max-width: 720px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );
  protected readonly columns = computed(() =>
    this.compact()
      ? ['title', 'status', 'actions']
      : ['title', 'author', 'genre', 'location', 'status', 'actions'],
  );
  protected readonly search = signal('');
  protected readonly status = signal<StatusFilter>('all');
  protected readonly dataSource = new MatTableDataSource<Book>([]);

  /** Progress of "Enregistrer les couvertures", null when not running. */
  protected readonly coverProgress = signal<{ done: number; total: number } | null>(null);

  private readonly coverSnack = viewChild.required<TemplateRef<unknown>>('coverSnack');
  private readonly sort = viewChild.required(MatSort);
  private readonly paginator = viewChild.required(MatPaginator);

  constructor() {
    this.dataSource.filterPredicate = (book, raw) => {
      const { q, status } = JSON.parse(raw) as { q: string; status: StatusFilter };
      const matchesStatus =
        status === 'all' ||
        (status === 'available' && !book.loan) ||
        (status === 'lent' && !!book.loan) ||
        (status === 'overdue' && isOverdue(book));
      if (!matchesStatus) return false;
      if (!q) return true;
      return [book.title, book.author, book.genre, book.location, book.isbn, book.loan?.friend]
        .some((v) => v?.toLowerCase().includes(q));
    };
    this.dataSource.sortData = (books, sort) => {
      const direction = sort.direction === 'asc' ? 1 : sort.direction === 'desc' ? -1 : 0;
      if (!sort.active || !direction) return books;
      const value = (book: Book): string | number | undefined => {
        switch (sort.active) {
          case 'status': return book.loan ? (isOverdue(book) ? 2 : 1) : 0;
          case 'title': return book.title;
          case 'author': return book.author;
          case 'genre': return book.genre;
          case 'location': return book.location;
          default: return undefined;
        }
      };
      return [...books].sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        const blank = (v: unknown) => v === undefined || v === '';
        // Books without a value stay at the end, whatever the direction.
        if (blank(va) || blank(vb)) return compareValues(va, vb);
        return direction * compareValues(va, vb) || compareValues(a.title, b.title);
      });
    };

    effect(() => (this.dataSource.data = this.store.books()));
    effect(() => {
      this.dataSource.filter = JSON.stringify({ q: this.search().trim().toLowerCase(), status: this.status() });
      this.dataSource.paginator?.firstPage();
    });
    effect(() => {
      const error = this.store.syncError();
      if (!error) return;
      this.snack
        .open(`Sauvegarde impossible : ${error}`, 'Recharger', { duration: 8000 })
        .onAction()
        .subscribe(() => this.store.refresh());
    });
    effect(() => {
      this.dataSource.sort = this.sort();
      this.dataSource.paginator = this.paginator();
    });
  }

  /** Stable colour and height for a book's spine, derived from its title. */
  protected spine(book: Book): { color: string; height: number } {
    let h = 0;
    for (const ch of book.title) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    h = Math.abs(h);
    return { color: SPINE_COLORS[h % SPINE_COLORS.length], height: 78 + ((h >> 5) % 20) };
  }

  addBook(): void {
    this.dialog
      .open<BookDialog, Book | null, BookDraft>(BookDialog, { data: null, width: '560px', maxWidth: '95vw' })
      .afterClosed()
      .subscribe((draft) => {
        if (!draft) return;
        this.store.add(draft);
        this.snack.open(`« ${draft.title} » ajouté`, undefined, { duration: 2500 });
      });
  }

  editBook(book: Book): void {
    this.dialog
      .open<BookDialog, Book | null, BookDraft>(BookDialog, { data: book, width: '560px', maxWidth: '95vw' })
      .afterClosed()
      .subscribe((draft) => draft && this.store.update(book.id, draft));
  }

  lendBook(book: Book): void {
    this.dialog
      .open<LendDialog, Book, Loan>(LendDialog, { data: book, width: '480px', maxWidth: '95vw' })
      .afterClosed()
      .subscribe((loan) => {
        if (!loan) return;
        this.store.lend(book.id, loan);
        this.snack.open(`« ${book.title} » prêté à ${loan.friend}`, undefined, { duration: 2500 });
      });
  }

  returnBook(book: Book): void {
    const friend = book.loan?.friend;
    this.store.returnBook(book.id);
    this.snack.open(`« ${book.title} » rendu par ${friend}`, undefined, { duration: 2500 });
  }

  showDetails(book: Book): void {
    this.dialog.open(HistoryDialog, { data: book, width: '480px', maxWidth: '95vw' });
  }

  deleteBook(book: Book): void {
    this.dialog
      .open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, {
        data: { title: 'Supprimer ce livre ?', message: `Retirer « ${book.title} » de la bibliothèque ?`, confirm: 'Supprimer' },
      })
      .afterClosed()
      .subscribe((ok) => {
        if (!ok) return;
        const removed = this.store.remove(book.id);
        this.snack
          .open(`« ${book.title} » supprimé`, 'Annuler', { duration: 5000 })
          .onAction()
          .subscribe(() => removed && this.store.restore(removed));
      });
  }

  exportBooks(): void {
    const blob = new Blob([this.store.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bibliotheque-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /** Downloads every cover still linked to Open Library or Google Books onto our server. */
  async cacheCovers(): Promise<void> {
    if (this.coverProgress()) return;
    this.coverProgress.set({ done: 0, total: this.store.remoteCovers().length });
    const progress = this.snack.openFromTemplate(this.coverSnack());
    try {
      const { saved, failed } = await this.store.cacheAllCovers((done, total) => this.coverProgress.set({ done, total }));
      progress.dismiss();
      let message = `${saved} couverture${saved > 1 ? 's' : ''} enregistrée${saved > 1 ? 's' : ''} sur le serveur`;
      if (failed) message += ` · ${failed} échec${failed > 1 ? 's' : ''}, réessayez plus tard`;
      this.snack.open(message, 'OK', { duration: failed ? undefined : 4000 });
    } finally {
      this.coverProgress.set(null);
    }
  }

  async importBooks(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const { added, skipped } = await this.store.importJson(await file.text());
      const msg = `${added} livre${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''}`;
      this.snack.open(skipped ? `${msg}, ${skipped} déjà présent${skipped > 1 ? 's' : ''}` : msg, undefined, { duration: 3500 });
    } catch (e) {
      this.snack.open(`Échec de l'import : ${(e as Error).message}`, 'OK');
    }
  }
}
