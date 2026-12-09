import { Component, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { map } from 'rxjs';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatSortModule } from '@angular/material/sort';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Book, isOverdue, type StatusChoice } from './models/book';
import { spineLook } from './models/spine';
import { BookStore } from './services/book-store';
import { BookActions } from './services/book-actions';
import { BookBrowser } from './services/book-browser';
import { ShelfView } from './components/shelf-view';
import { SignedOut } from './components/signed-out';
import { Auth } from './services/auth';
import { READING_ICONS, ReadingBadge } from './components/reading-badge';
import { ViewerNav } from './viewer/viewer-nav';
import { I18n } from './i18n/i18n';

@Component({
  selector: 'app-root',
  imports: [
    DatePipe, FormsModule, RouterOutlet, MatToolbarModule, MatTableModule, MatSortModule, MatPaginatorModule,
    MatFormFieldModule, MatInputModule, MatButtonModule, MatButtonToggleModule, MatIconModule,
    MatMenuModule, MatTooltipModule, MatChipsModule, MatSelectModule, ShelfView, ReadingBadge, SignedOut,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly store = inject(BookStore);
  protected readonly browser = inject(BookBrowser);
  protected readonly actions = inject(BookActions);
  protected readonly nav = inject(ViewerNav);
  protected readonly auth = inject(Auth);
  private readonly snack = inject(MatSnackBar);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly isOverdue = isOverdue;
  protected readonly readingFilterIcon = computed(() => {
    const reading = this.browser.reading();
    return reading === 'all' ? 'menu_book' : READING_ICONS[reading];
  });
  protected readonly readingChoices: StatusChoice[] = ['reading', 'to-read', 'read', 'unset'];
  protected readonly spine = spineLook;
  protected readonly compact = toSignal(
    inject(BreakpointObserver).observe('(max-width: 720px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );
  protected readonly columns = computed(() =>
    this.compact()
      ? ['title', 'status', 'actions']
      : ['title', 'author', 'genre', 'reading', 'location', 'status', 'actions'],
  );
  protected readonly dataSource = new MatTableDataSource<Book>([]);

  /** Progress of the "High-quality covers" download, null when not running. */
  protected readonly coverProgress = signal<{ done: number; total: number } | null>(null);

  private readonly coverSnack = viewChild.required<TemplateRef<unknown>>('coverSnack');
  private readonly paginator = viewChild(MatPaginator);

  constructor() {
    // Filtering and sorting are done by BookBrowser, shared with the shelves and the viewer.
    effect(() => (this.dataSource.data = this.browser.ordered()));
    effect(() => (this.dataSource.paginator = this.paginator() ?? null));
    effect(() => {
      this.browser.search();
      this.browser.status();
      this.browser.sort();
      untracked(() => this.paginator()?.firstPage());
    });
    effect(() => {
      const error = this.store.syncError();
      if (!error) return;
      this.snack
        .open(this.t.saveFailed(error), this.t.reload, { duration: 8000 })
        .onAction()
        .subscribe(() => this.store.refresh());
    });

    // When the viewer closes, show the table page holding the last book seen.
    this.browser.revealHandler = (id) => {
      const paginator = this.paginator();
      if (this.browser.view() !== 'table' || !paginator) return;
      const index = this.dataSource.data.findIndex((b) => b.id === id);
      if (index < 0) return;
      const page = Math.floor(index / paginator.pageSize);
      if (page === paginator.pageIndex) return;
      const previousPageIndex = paginator.pageIndex;
      paginator.pageIndex = page;
      paginator.page.emit({ pageIndex: page, previousPageIndex, pageSize: paginator.pageSize, length: paginator.length });
    };
  }

  exportBooks(): void {
    const blob = new Blob([this.store.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.t.exportFileName}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async deleteBook(book: Book): Promise<void> {
    if (await this.actions.confirmRemove(book)) this.actions.remove(book);
  }

  /** Downloads every external or low-quality cover onto our server, in high quality. */
  async cacheCovers(): Promise<void> {
    if (this.coverProgress()) return;
    this.coverProgress.set({ done: 0, total: this.store.coversToFetch().length });
    const progress = this.snack.openFromTemplate(this.coverSnack());
    try {
      const { saved, failed } = await this.store.cacheAllCovers((done, total) => this.coverProgress.set({ done, total }));
      progress.dismiss();
      let message = this.t.coversSaved(saved);
      if (failed) message += ` · ${this.t.coversFailed(failed)}`;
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
      const msg = this.t.imported(added);
      this.snack.open(skipped ? `${msg}, ${this.t.alreadyThere(skipped)}` : msg, undefined, { duration: 3500 });
    } catch (e) {
      this.snack.open(this.t.importFailed((e as Error).message), 'OK');
    }
  }
}
