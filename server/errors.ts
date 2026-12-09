import type { ApiErrorBody, ApiErrorCode, ApiErrorMessages, ApiErrorParams } from '../src/app/models/api-error.ts';

export type { ApiErrorCode };

/** English messages, for clients other than the app (which translates the code itself). */
const MESSAGES: ApiErrorMessages = {
  unauthenticated: () => 'Sign in first (GET /api/auth/login), or send Authorization: Bearer <API_TOKEN>',
  notFound: () => 'Not found',
  bookNotFound: () => 'Book not found',
  coverNotFound: () => 'Cover not found',
  methodNotAllowed: () => 'Method not allowed',
  forbidden: () => 'Forbidden',
  internalError: () => 'Internal server error',
  jsonRequired: () => 'The body must be JSON (Content-Type: application/json)',
  invalidJson: () => 'Invalid JSON',
  bodyTooLarge: () => 'Request too large',
  bodyNotList: () => 'The body must be a list of books',
  invalidBook: () => 'Invalid book',
  titleRequired: () => 'The title is required',
  invalidField: (p) => `Invalid field "${p.field}"`,
  duplicateId: (p) => `A book with id ${p.id} already exists`,
  versionConflict: (p) => `The book was changed by someone else in the meantime (it is now at version ${p.version}). Reload it and try again`,
  urlMissing: () => 'Missing "url" field',
  invalidCoverUrl: () => 'Invalid cover address',
  hostNotAllowed: (p) => `Site not allowed for covers: ${p.host}`,
  hostUnreachable: (p) => `Could not reach ${p.host}`,
  hostResponded: (p) => `${p.host} answered ${p.status}`,
  tooManyRedirects: () => 'Too many redirects',
  notAnImage: () => 'The downloaded file is not a JPEG, PNG or WebP image',
  imageTooLarge: (p) => `Image too large (${p.maxMb} MB maximum)`,
  queryMissing: () => 'Missing "q" parameter',
  googleUnreachable: () => 'Could not reach Google Books',
};

/** A request that can't be served: bad input, missing book, unreachable cover site… */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly params?: ApiErrorParams;

  constructor(status: number, code: ApiErrorCode, params?: ApiErrorParams) {
    super(MESSAGES[code](params ?? {}));
    this.status = status;
    this.code = code;
    this.params = params;
  }
}

/** JSON body of an error response. */
export function errorBody(code: ApiErrorCode, params?: ApiErrorParams): ApiErrorBody {
  return { error: MESSAGES[code](params ?? {}), code, ...(params && { params }) };
}
