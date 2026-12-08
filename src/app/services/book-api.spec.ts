import { HttpErrorResponse } from '@angular/common/http';
import { en, fr } from '../i18n/messages';
import { describeError, isVersionConflict } from './book-api';

describe('describeError', () => {
  const apiError = (error: unknown) => new HttpErrorResponse({ status: 400, error });

  it('translates the code sent by the API', () => {
    const e = apiError({ error: 'Invalid field "year"', code: 'invalidField', params: { field: 'year' } });
    expect(describeError(e, fr)).toBe('champ « year » invalide');
    expect(describeError(e, en)).toBe('invalid field “year”');
  });

  it('falls back on the message, then on the status', () => {
    expect(describeError(apiError({ error: 'Something new', code: 'unknownCode' }), fr)).toBe('Something new');
    expect(describeError(apiError(null), en)).toBe('error 400');
    expect(describeError(new HttpErrorResponse({ status: 0 }), fr)).toBe('serveur injoignable');
  });
});

describe('isVersionConflict', () => {
  it('recognises a refused save and translates it', () => {
    const e = new HttpErrorResponse({ status: 409, error: { error: 'changed', code: 'versionConflict', params: { version: 3 } } });
    expect(isVersionConflict(e)).toBe(true);
    expect(isVersionConflict(new HttpErrorResponse({ status: 409, error: { code: 'duplicateId' } }))).toBe(false);
    expect(describeError(e, fr)).toBe('ce livre a été modifié ailleurs entre-temps ; la version à jour a été rechargée');
  });
});
