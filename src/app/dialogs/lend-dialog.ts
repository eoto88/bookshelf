import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatChipsModule } from '@angular/material/chips';
import { Book, Loan } from '../models/book';
import { BookStore } from '../services/book-store';
import { I18n } from '../i18n/i18n';

function dueAfterBorrow(group: AbstractControl): ValidationErrors | null {
  const { borrowedOn, dueDate } = group.value as { borrowedOn: Date | null; dueDate: Date | null };
  return borrowedOn && dueDate && dueDate < borrowedOn ? { dueBeforeBorrow: true } : null;
}

@Component({
  selector: 'app-lend-dialog',
  imports: [
    ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule,
    MatDatepickerModule, MatAutocompleteModule, MatChipsModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ t.lendTitle(book.title) }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="grid">
        <mat-form-field class="full">
          <mat-label>{{ t.friendName }}</mat-label>
          <input matInput formControlName="friend" [matAutocomplete]="friendAuto" cdkFocusInitial required />
          <mat-autocomplete #friendAuto="matAutocomplete">
            @for (f of friendOptions(); track f) {
              <mat-option [value]="f">{{ f }}</mat-option>
            }
          </mat-autocomplete>
          @if (form.controls.friend.hasError('required')) {
            <mat-error>{{ t.friendRequired }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field class="full">
          <mat-label>{{ t.contact }}</mat-label>
          <input matInput formControlName="contact" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.borrowedOn }}</mat-label>
          <input matInput [matDatepicker]="borrowPicker" formControlName="borrowedOn" required />
          <mat-datepicker-toggle matIconSuffix [for]="borrowPicker" />
          <mat-datepicker #borrowPicker />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ t.dueBy }}</mat-label>
          <input matInput [matDatepicker]="duePicker" formControlName="dueDate" [min]="form.controls.borrowedOn.value" />
          <mat-datepicker-toggle matIconSuffix [for]="duePicker" />
          <mat-datepicker #duePicker />
          <mat-hint>{{ t.optional }}</mat-hint>
        </mat-form-field>
        <mat-chip-set class="full" [attr.aria-label]="t.quickDueDates">
          @for (w of [1, 2, 4, 8]; track w) {
            <mat-chip (click)="setDueInWeeks(w)">{{ t.plusWeeks(w) }}</mat-chip>
          }
        </mat-chip-set>
        @if (form.hasError('dueBeforeBorrow')) {
          <p class="error full">{{ t.dueBeforeBorrow }}</p>
        }
        <mat-form-field class="full">
          <mat-label>{{ t.notes }}</mat-label>
          <textarea matInput formControlName="notes" rows="2" [placeholder]="t.loanNotesPlaceholder"></textarea>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ t.cancel }}</button>
        <button mat-flat-button type="submit" [disabled]="form.invalid">{{ t.lend }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; padding-top: 8px !important; }
    .full { grid-column: 1 / -1; }
    mat-chip-set { margin: 4px 0 16px; }
    .error { color: var(--mat-sys-error); font: var(--mat-sys-body-small); margin: 0 0 12px; }
    @media (max-width: 520px) { .grid { grid-template-columns: 1fr; } }
  `,
})
export class LendDialog {
  protected readonly book = inject<Book>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<LendDialog, Loan>);
  private readonly store = inject(BookStore);
  protected readonly t = inject(I18n).t;

  protected readonly form = inject(FormBuilder).group(
    {
      friend: ['', Validators.required],
      contact: [''],
      borrowedOn: [new Date() as Date | null, Validators.required],
      dueDate: [null as Date | null],
      notes: [''],
    },
    { validators: dueAfterBorrow },
  );

  private readonly friendInput = toSignal(this.form.controls.friend.valueChanges, { initialValue: '' });
  protected readonly friendOptions = computed(() => {
    const q = (this.friendInput() ?? '').toLowerCase();
    return this.store.friends().filter((f) => f.toLowerCase().includes(q));
  });

  setDueInWeeks(weeks: number): void {
    const base = this.form.controls.borrowedOn.value ?? new Date();
    const due = new Date(base);
    due.setDate(due.getDate() + weeks * 7);
    this.form.controls.dueDate.setValue(due);
  }

  save(): void {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.ref.close({
      friend: v.friend!.trim(),
      contact: v.contact?.trim() || undefined,
      borrowedOn: v.borrowedOn!.toISOString(),
      dueDate: v.dueDate?.toISOString(),
      notes: v.notes?.trim() || undefined,
    });
  }
}
