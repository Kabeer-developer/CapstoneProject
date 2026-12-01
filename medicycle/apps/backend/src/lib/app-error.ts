import { ERROR_MESSAGES, ERROR_STATUS, type ErrorDetail, type ServerErrorCode } from '@medicycle/shared';

export interface AppErrorOptions {
  details?: ErrorDetail[];
  /** Extra response headers, e.g. Retry-After for lockouts. */
  headers?: Record<string, string>;
}

/** Operational error that maps directly onto the standard error envelope. */
export class AppError extends Error {
  readonly status: number;
  readonly details?: ErrorDetail[];
  readonly headers?: Record<string, string>;

  constructor(
    readonly code: ServerErrorCode,
    message: string = ERROR_MESSAGES[code],
    detailsOrOptions?: ErrorDetail[] | AppErrorOptions,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_STATUS[code];
    const options = Array.isArray(detailsOrOptions) ? { details: detailsOrOptions } : detailsOrOptions;
    this.details = options?.details;
    this.headers = options?.headers;
  }
}
