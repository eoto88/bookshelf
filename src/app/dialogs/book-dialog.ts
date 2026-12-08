import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { Book, BookDraft } from '../models/book';
import { BookStore } from '../services/book-store';
import { I18n } from '../i18n/i18n';

@Component({
  selector: 'app-book-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatAutocompleteModule],
  template: `
    <h2 mat-dialog-title>{{ data ? t.editBook : t.addBook }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="grid">
        <mat-form-field class="full">
          <mat-label>{{ t.title }}</mat-label>
          <input matInput formControlName="title" cdkFocusInitial required />
          @if (form.controls.title.hasError('required')) {
            <mat-error>{{ t.titleRequired }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field class="full">
          <mat-label>{{ t.author }}</mat-label>
          <input matInput formControlName="author" required />
          @if (form.controls.author.hasError('required')) {
            <mat-error>{{ t.authorRequired }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.genre }}</mat-label>
          <input matInput formControlName="genre" [matAutocomplete]="genreAuto" />
          <mat-autocomplete #genreAuto="matAutocomplete">
            @for (g of genreOptions(); track g) {
              <mat-option [value]="g">{{ g }}</mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.year }}</mat-label>
          <input matInput type="number" formControlName="year" />
          @if (form.controls.year.invalid) {
            <mat-error>{{ t.yearInvalid }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.isbn }}</mat-label>
          <input matInput formControlName="isbn" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.publisher }}</mat-label>
          <input matInput formControlName="publisher" />
        </mat-form-field>
        <mat-form-field class="full">
          <mat-label>{{ t.location }}</mat-label>
          <input matInput formControlName="location" [placeholder]="t.locationPlaceholder" />
        </mat-form-field>
        <mat-form-field class="full">
          <mat-label>{{ t.notes }}</mat-label>
          <textarea matInput formControlName="notes" rows="2"></textarea>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ t.cancel }}</button>
        <button mat-flat-button type="submit" [disabled]="form.invalid">{{ t.save }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; padding-top: 8px !important; }
    .full { grid-column: 1 / -1; }
    @media (max-width: 520px) { .grid { grid-template-columns: 1fr; } }
  `,
})
export class BookDialog {
  protected readonly data = inject<Book | null>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<BookDialog, BookDraft>);
  private readonly store = inject(BookStore);
  protected readonly t = inject(I18n).t;

  protected readonly form = inject(FormBuilder).nonNullable.group({
    title: [this.data?.title ?? '', Validators.required],
    author: [this.data?.author ?? '', Validators.required],
    genre: [this.data?.genre ?? ''],
    year: [this.data?.year as number | null | undefined ?? null, [Validators.min(0), Validators.max(3000)]],
    isbn: [this.data?.isbn ?? ''],
    publisher: [this.data?.publisher ?? ''],
    location: [this.data?.location ?? ''],
    notes: [this.data?.notes ?? ''],
  });

  private readonly genreInput = toSignal(this.form.controls.genre.valueChanges, {
    initialValue: this.form.controls.genre.value,
  });
  protected readonly genreOptions = computed(() => {
    const q = this.genreInput().toLowerCase();
    return this.store.genres().filter((g) => g.toLowerCase().includes(q));
  });

  save(): void {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.ref.close({
      title: v.title.trim(),
      author: v.author.trim(),
      genre: v.genre.trim() || undefined,
      year: v.year ?? undefined,
      isbn: v.isbn.trim() || undefined,
      publisher: v.publisher.trim() || undefined,
      location: v.location.trim() || undefined,
      notes: v.notes.trim() || undefined,
    });
  }
}
