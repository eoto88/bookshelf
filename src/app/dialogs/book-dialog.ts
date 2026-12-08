import { Component, computed, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import {
  Book, BookDraft, MAX_RATING, type Reading, type ReadingDateProblem, type StatusChoice, dayToDate, localDay, readingDateProblem, withStatus,
} from '../models/book';
import { READING_ICONS } from '../components/reading-badge';
import { BookStore } from '../services/book-store';
import { I18n } from '../i18n/i18n';

@Component({
  selector: 'app-book-dialog',
  imports: [
    ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatAutocompleteModule,
    MatDatepickerModule, MatSelectModule, MatIconModule,
  ],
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
        <mat-form-field>
          <mat-label>{{ t.reading }}</mat-label>
          <mat-select formControlName="status">
            @for (s of statuses; track s) {
              <mat-option [value]="s"><mat-icon>{{ icons[s] }}</mat-icon>{{ t.readingStatus[s] }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.rating }}</mat-label>
          <mat-select formControlName="rating">
            <mat-option [value]="null">{{ t.noRating }}</mat-option>
            @for (n of ratings; track n) {
              <mat-option [value]="n"><span class="stars">{{ '★'.repeat(n) }}</span> {{ t.ratingOutOf(n) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.startedOn }}</mat-label>
          <input matInput [matDatepicker]="startPicker" formControlName="startedOn" [max]="today" />
          <mat-datepicker-toggle matIconSuffix [for]="startPicker" />
          <mat-datepicker #startPicker />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.finishedOn }}</mat-label>
          <input matInput [matDatepicker]="finishPicker" formControlName="finishedOn" [max]="today" [min]="form.controls.startedOn.value" />
          <mat-datepicker-toggle matIconSuffix [for]="finishPicker" />
          <mat-datepicker #finishPicker />
        </mat-form-field>
        @if (dateProblem(); as problem) {
          <p class="error full">{{ t.readingDateProblems[problem] }}</p>
        }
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
    .stars { color: var(--brass-2); }
    .error { color: var(--mat-sys-error); font: var(--mat-sys-body-small); margin: 0 0 12px; }
    @media (max-width: 520px) { .grid { grid-template-columns: 1fr; } }
  `,
})
export class BookDialog {
  protected readonly data = inject<Book | null>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<BookDialog, BookDraft>);
  private readonly store = inject(BookStore);
  protected readonly t = inject(I18n).t;

  protected readonly statuses: StatusChoice[] = ['unset', 'to-read', 'reading', 'read'];
  protected readonly icons = READING_ICONS;
  protected readonly ratings = Array.from({ length: MAX_RATING }, (_, i) => i + 1);
  protected readonly today = new Date();

  protected readonly form = inject(FormBuilder).nonNullable.group({
    title: [this.data?.title ?? '', Validators.required],
    author: [this.data?.author ?? '', Validators.required],
    genre: [this.data?.genre ?? ''],
    year: [this.data?.year as number | null | undefined ?? null, [Validators.min(0), Validators.max(3000)]],
    isbn: [this.data?.isbn ?? ''],
    publisher: [this.data?.publisher ?? ''],
    location: [this.data?.location ?? ''],
    notes: [this.data?.notes ?? ''],
    status: [(this.data?.reading?.status ?? 'unset') as StatusChoice],
    startedOn: [toDate(this.data?.reading?.startedOn)],
    finishedOn: [toDate(this.data?.reading?.finishedOn)],
    rating: [(this.data?.reading?.rating ?? null) as number | null],
  }, { validators: readingDates });

  private readonly formValue = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly dateProblem = computed<ReadingDateProblem | undefined>(() => {
    this.formValue();
    return this.form.errors?.['reading'];
  });

  constructor() {
    // Changing the status fills in the dates the way the MCP server would (withStatus); they stay editable.
    let previous = this.form.controls.status.value;
    this.form.controls.status.valueChanges.pipe(takeUntilDestroyed()).subscribe((status) => {
      const before = this.readingFromForm({ status: previous });
      const after = withStatus(before, { status }, localDay());
      this.form.patchValue({ startedOn: toDate(after?.startedOn), finishedOn: toDate(after?.finishedOn) }, { emitEvent: false });
      this.form.updateValueAndValidity();
      previous = status;
    });
  }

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
      reading: this.readingFromForm(),
    });
  }

  /** The reading part as the form shows it (with another status when given). */
  private readingFromForm(override: { status?: StatusChoice } = {}): Reading | undefined {
    const v = { ...this.form.getRawValue(), ...override };
    const reading: Reading = {
      ...(v.status !== 'unset' && { status: v.status }),
      ...(v.startedOn && { startedOn: localDay(v.startedOn) }),
      ...(v.finishedOn && { finishedOn: localDay(v.finishedOn) }),
      ...(v.rating && { rating: v.rating }),
    };
    return Object.keys(reading).length ? reading : undefined;
  }
}

const toDate = (day: string | undefined): Date | null => (day ? dayToDate(day) : null);

/** Same date checks as the API and the MCP server (readingDateProblem). */
function readingDates(group: AbstractControl): ValidationErrors | null {
  const { startedOn, finishedOn } = group.value as { startedOn: Date | null; finishedOn: Date | null };
  const problem = readingDateProblem(
    { ...(startedOn && { startedOn: localDay(startedOn) }), ...(finishedOn && { finishedOn: localDay(finishedOn) }) },
    localDay(),
  );
  return problem ? { reading: problem } : null;
}
