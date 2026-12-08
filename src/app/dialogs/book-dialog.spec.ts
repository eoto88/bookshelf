import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { appConfig } from '../app.config';
import { Book, BookDraft, localDay } from '../models/book';
import { BookApi } from '../services/book-api';
import { APP_LANG } from '../i18n/i18n';
import { BookDialog } from './book-dialog';

describe('BookDialog reading fields', () => {
  let closed: BookDraft | undefined;

  const open = (data: Book | null) => {
    closed = undefined;
    TestBed.configureTestingModule({
      imports: [BookDialog],
      providers: [
        ...appConfig.providers,
        { provide: APP_LANG, useValue: 'fr' },
        { provide: BookApi, useValue: { list: async () => [] } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: (v: BookDraft) => (closed = v) } },
      ],
    });
    const fixture = TestBed.createComponent(BookDialog);
    fixture.detectChanges();
    // The form is protected: reach it the way the template does.
    const form = (fixture.componentInstance as unknown as { form: BookDialog['form'] }).form;
    return { fixture, form, save: () => fixture.componentInstance.save() };
  };
  const dune: Book = { id: 'd', title: 'Dune', author: 'Frank Herbert', addedOn: '', history: [], reading: { status: 'to-read', rating: 4 } };

  it('fills in the dates when the status changes, like the MCP server', () => {
    const { form, save } = open(dune);
    form.controls.status.setValue('reading');
    expect(localDay(form.controls.startedOn.value!)).toBe(localDay());
    form.controls.status.setValue('read');
    expect(localDay(form.controls.finishedOn.value!)).toBe(localDay());
    save();
    expect(closed?.reading).toEqual({ status: 'read', startedOn: localDay(), finishedOn: localDay(), rating: 4 });
  });

  it('refuses a finish before the start, with a translated message', async () => {
    const { fixture, form } = open(dune);
    form.patchValue({ startedOn: new Date(2026, 2, 10), finishedOn: new Date(2026, 2, 1) });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(form.invalid).toBe(true);
    expect((fixture.nativeElement as HTMLElement).querySelector('.error')?.textContent).toContain('La fin est avant le début');
  });

  it('removes the reading part when everything is cleared', () => {
    const { form, save } = open(dune);
    form.patchValue({ status: 'unset', rating: null });
    save();
    expect(closed?.reading).toBeUndefined();
  });
});
