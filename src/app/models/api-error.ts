/**
 * Errors returned by the API, shared by the server and the app.
 * The server answers `{ error, code, params }`: `error` is an English message for other clients,
 * `code` and `params` let the app show the message in the user's language.
 */
export interface ApiErrorParams {
  /** Book id, for `duplicateId`. */
  id?: string;
  /** Name of the invalid field, for `invalidField`. */
  field?: string;
  /** Cover site, for `hostNotAllowed`, `hostUnreachable` and `hostResponded`. */
  host?: string;
  /** HTTP status answered by the cover site, for `hostResponded`. */
  status?: number;
  /** Size limit in MB, for `imageTooLarge`. */
  maxMb?: number;
  /** Current version of the book, for `versionConflict`. */
  version?: number;
}

export type ApiErrorCode =
  | 'unauthenticated'
  | 'notFound'
  | 'bookNotFound'
  | 'coverNotFound'
  | 'methodNotAllowed'
  | 'forbidden'
  | 'internalError'
  | 'jsonRequired'
  | 'invalidJson'
  | 'bodyTooLarge'
  | 'bodyNotList'
  | 'invalidBook'
  | 'titleRequired'
  | 'invalidField'
  | 'duplicateId'
  | 'versionConflict'
  | 'urlMissing'
  | 'invalidCoverUrl'
  | 'hostNotAllowed'
  | 'hostUnreachable'
  | 'hostResponded'
  | 'tooManyRedirects'
  | 'notAnImage'
  | 'imageTooLarge'
  | 'queryMissing'
  | 'googleUnreachable';

export interface ApiErrorBody {
  error: string;
  code: ApiErrorCode;
  params?: ApiErrorParams;
}

export type ApiErrorMessages = Record<ApiErrorCode, (p: ApiErrorParams) => string>;
