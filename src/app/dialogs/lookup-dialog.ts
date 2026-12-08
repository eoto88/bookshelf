import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Book, BookDraft } from '../models/book';
import { BookLookup, LookupResult } from '../services/book-lookup';

type FieldKey = 'title' | 'author' | 'year' | 'publisher' | 'isbn' | 'coverUrl';

interface FieldChange {
  key: FieldKey;
  label: string;
  current?: string | number;
  proposed: string | number;
  selected: boolean;
}

const FIELDS: { key: FieldKey; label: string }[] = [
  { key: 'title', label: 'Titre' },
  { key: 'author', label: 'Auteur' },
  { key: 'year', label: 'Année' },
  { key: 'publisher', label: 'Éditeur' },
  { key: 'isbn', label: 'ISBN' },
  { key: 'coverUrl', label: 'Couverture' },
];

/**
 * Searches online catalogues for a book, lets the user pick the right edition,
 * then choose which fields to update. Closes with the fields to merge into the book.
 */
@Component({
  selector: 'app-lookup-dialog',
  imports: [
    FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressBarModule,
  ],
  template: `
    <h2 mat-dialog-title>Rechercher en ligne</h2>

    <mat-dialog-content>
      @if (!chosen()) {
        <form class="query" (ngSubmit)="search()">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Titre</mat-label>
            <input matInput name="title" [(ngModel)]="title" required />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Auteur</mat-label>
            <input matInput name="author" [(ngModel)]="author" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>ISBN</mat-label>
            <input matInput name="isbn" [(ngModel)]="isbn" />
            <mat-hint>Prioritaire s'il est rempli</mat-hint>
          </mat-form-field>
          <button mat-flat-button type="submit" [disabled]="loading() || !title.trim()">
            <mat-icon>search</mat-icon>Rechercher
          </button>
        </form>

        @if (loading()) {
          <mat-progress-bar mode="indeterminate" />
        } @else if (searched()) {
          @if (failedSources().length) {
            <p class="warn">
              <mat-icon>cloud_off</mat-icon>
              {{ failedSources().join(' et ') }} indisponible pour le moment.
            </p>
          }
          @if (results().length) {
            <p class="hint">{{ results().length }} édition(s) trouvée(s). Choisissez celle qui correspond à votre livre :</p>
            <ul class="results">
              @for (r of results(); track $index) {
                <li>
                  <button type="button" class="result" (click)="choose(r)">
                    @if (r.coverUrl) {
                      <img [src]="r.coverUrl" alt="" loading="lazy" referrerpolicy="no-referrer" />
                    } @else {
                      <span class="no-cover"><mat-icon>menu_book</mat-icon></span>
                    }
                    <span class="info">
                      <strong>{{ r.title }}</strong>
                      <span>{{ r.author || 'Auteur inconnu' }}</span>
                      <span class="muted">
                        {{ details(r) }}
                      </span>
                      @if (r.isbn) { <span class="muted">ISBN {{ r.isbn }}</span> }
                    </span>
                    <span class="source">{{ r.source }}</span>
                  </button>
                </li>
              }
            </ul>
          } @else {
            <p class="hint">Aucun résultat. Essayez un titre plus court, sans sous-titre, ou seulement le nom de famille de l'auteur.</p>
          }
        }
      } @else {
        <p class="hint">Cochez les informations à mettre à jour :</p>
        <div class="changes">
          @for (c of changes(); track c.key) {
            <mat-checkbox [checked]="c.selected" (change)="toggle(c.key, $event.checked)">
              <span class="label">{{ c.label }}</span>
            </mat-checkbox>
            <div class="values">
              @if (c.key === 'coverUrl') {
                <div class="covers">
                  @if (c.current) { <img [src]="c.current" alt="Couverture actuelle" referrerpolicy="no-referrer" /> }
                  @else { <span class="no-cover small"><mat-icon>hide_image</mat-icon></span> }
                  <mat-icon>arrow_forward</mat-icon>
                  <img [src]="c.proposed" alt="Nouvelle couverture" referrerpolicy="no-referrer" />
                </div>
              } @else {
                @if (c.current !== undefined && c.current !== '') {
                  <span class="old">{{ c.current }}</span>
                } @else {
                  <span class="old empty">(vide)</span>
                }
                <mat-icon>arrow_forward</mat-icon>
                <span class="new">{{ c.proposed }}</span>
              }
            </div>
          } @empty {
            <p class="hint">Cette édition n'apporte aucune information nouvelle.</p>
          }
        </div>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      @if (chosen()) {
        <button mat-button (click)="chosen.set(null)"><mat-icon>arrow_back</mat-icon>Autres résultats</button>
        <button mat-flat-button [disabled]="!selectedCount()" (click)="apply()">
          Mettre à jour ({{ selectedCount() }})
        </button>
      } @else {
        <button mat-button mat-dialog-close>Annuler</button>
      }
    </mat-dialog-actions>
  `,
  styles: `
    .query { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; align-items: start; padding-top: 8px; margin-bottom: 16px; }
    .query button { align-self: center; }
    mat-progress-bar { margin: 8px 0; }
    .hint { color: var(--mat-sys-on-surface-variant); }
    .warn { display: flex; align-items: center; gap: 8px; color: var(--mat-sys-error); font: var(--mat-sys-body-small); }
    .muted { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }

    .results { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .result {
      all: unset; box-sizing: border-box; width: 100%; cursor: pointer;
      display: grid; grid-template-columns: 52px 1fr auto; gap: 12px; align-items: center;
      padding: 8px; border-radius: 8px; border: 1px solid var(--mat-sys-outline-variant);
      &:hover, &:focus-visible { background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent); border-color: var(--mat-sys-primary); }
    }
    .result img, .no-cover { width: 52px; height: 76px; object-fit: cover; border-radius: 2px; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
    .no-cover { display: grid; place-items: center; background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface-variant); box-shadow: none; }
    .no-cover.small { width: 60px; height: 88px; }
    .info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .info strong { font-family: var(--serif); font-size: 1.1rem; }
    .source {
      font: var(--mat-sys-label-small); padding: 2px 8px; border-radius: 999px; white-space: nowrap;
      background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container);
    }

    .changes { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; align-items: center; }
    .label { font-weight: 600; }
    .values { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
    .values mat-icon { color: var(--mat-sys-on-surface-variant); flex: none; }
    .old { color: var(--mat-sys-on-surface-variant); text-decoration: line-through; }
    .old.empty { text-decoration: none; font-style: italic; }
    .new { font-weight: 600; }
    .covers { display: flex; align-items: center; gap: 12px; padding: 6px 0; }
    .covers img { width: 60px; height: 88px; object-fit: cover; border-radius: 2px; box-shadow: 0 1px 4px rgba(0,0,0,.35); }

    @media (max-width: 520px) {
      .query { grid-template-columns: 1fr; }
      .result { grid-template-columns: 44px 1fr; }
      .result img, .result .no-cover { width: 44px; height: 64px; }
      .source { grid-column: 2; justify-self: start; }
    }
  `,
})
export class LookupDialog implements OnInit {
  private readonly book = inject<Book>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<LookupDialog, Partial<BookDraft>>);
  private readonly lookup = inject(BookLookup);

  protected title = this.book.title;
  protected author = this.book.author;
  protected isbn = this.book.isbn ?? '';

  protected readonly loading = signal(false);
  protected readonly searched = signal(false);
  protected readonly results = signal<LookupResult[]>([]);
  protected readonly failedSources = signal<string[]>([]);
  protected readonly chosen = signal<LookupResult | null>(null);
  private readonly selection = signal<Partial<Record<FieldKey, boolean>>>({});

  /** Fields where the chosen edition differs from the book. Empty fields are pre-ticked, existing ones are not. */
  protected readonly changes = computed<FieldChange[]>(() => {
    const r = this.chosen();
    if (!r) return [];
    const picked = this.selection();
    return FIELDS.flatMap(({ key, label }) => {
      const proposed = r[key];
      const current = this.book[key];
      if (proposed === undefined || proposed === '' || String(proposed) === String(current ?? '')) return [];
      if (key === 'coverUrl' && proposed === this.book.coverSource) return []; // that cover is already saved on the server
      const isEmpty = current === undefined || current === '';
      return [{ key, label, current, proposed, selected: picked[key] ?? isEmpty }];
    });
  });
  protected readonly selectedCount = computed(() => this.changes().filter((c) => c.selected).length);

  ngOnInit(): void {
    this.search();
  }

  async search(): Promise<void> {
    if (!this.title.trim()) return;
    this.loading.set(true);
    try {
      const outcome = await this.lookup.search({ title: this.title, author: this.author, isbn: this.isbn.trim() || undefined });
      this.results.set(outcome.results);
      this.failedSources.set(outcome.failedSources);
    } finally {
      this.loading.set(false);
      this.searched.set(true);
    }
  }

  protected details(r: LookupResult): string {
    return [r.year, r.publisher, r.language?.toUpperCase()].filter((x) => x).join(' · ');
  }

  choose(result: LookupResult): void {
    this.selection.set({});
    this.chosen.set(result);
  }

  toggle(key: FieldKey, checked: boolean): void {
    this.selection.update((s) => ({ ...s, [key]: checked }));
  }

  apply(): void {
    const patch: Partial<BookDraft> = {};
    for (const c of this.changes()) {
      if (c.selected) (patch as Record<string, unknown>)[c.key] = c.proposed;
    }
    this.ref.close(patch);
  }
}
