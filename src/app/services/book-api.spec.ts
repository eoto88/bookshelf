import { HttpErrorResponse } from '@angular/common/http';
import { en, fr } from '../i18n/messages';
import { describeError } from './book-api';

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
