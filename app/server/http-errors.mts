// One exit for every API error: unmatched routes, deliberate Faults, body-parser rejections and
// unexpected failures all leave through the same JSON envelope. What went wrong is kept with the
// response so that the request's own log line (request-log.mts) can carry it: the error code
// always, and for anything the server did not plan for (a 5xx other than 501) the error class,
// a safe code and the top stack frames. The error message is left out on purpose: driver and
// parser messages can quote document values such as e-mail addresses, and logs must never
// carry them.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Fault } from './rules.mts';
import { isRecord } from './domain-types.mts';
import { errorFields, type LogFields } from './log.mts';

const MAX_FRAMES = 8;
const SAFE_CODE = /^[A-Z0-9_]{1,40}$/;

/** Unmatched `/api/v2` path: a missing route is not an outage. */
export const apiNotFound: RequestHandler = (_req, _res, next) =>
  next(new Fault(404, 'RESOURCE_NOT_FOUND'));

/** Contract operation that is deliberately not offered by this build (device push). */
export const notImplemented: RequestHandler = (_req, _res, next) =>
  next(new Fault(501, 'NOT_IMPLEMENTED'));

/** Class, safe code and stack frames only; never the message. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return 'non-error ' + typeof err;
  const raw = (err as { code?: unknown }).code;
  const code =
    typeof raw === 'number' || (typeof raw === 'string' && SAFE_CODE.test(raw))
      ? ' code=' + String(raw)
      : '';
  const frames = (err.stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, MAX_FRAMES);
  return err.name + code + (frames.length ? '\n    ' + frames.join('\n    ') : '');
}

/** Status and wire code for any thrown value, matching the previous inline handler. */
export function resolveError(err: unknown): { status: number; code: string } {
  if (err instanceof Fault) return { status: err.status, code: err.code };
  const type = isRecord(err) ? err.type : undefined;
  if (type === 'entity.parse.failed') return { status: 400, code: 'INVALID_REQUEST' };
  if (type === 'entity.too.large') return { status: 413, code: 'FILE_TOO_LARGE' };
  return { status: 503, code: 'DEPENDENCY_UNAVAILABLE' };
}

export const shouldLog = (status: number) => status >= 500 && status !== 501;

/** What a response's request line should say about the error that ended it. */
export type Failure = { code: string; error?: LogFields };
const failures = new WeakMap<Response, Failure>();
export const failureOf = (res: Response): Failure | undefined => failures.get(res);

/**
 * `log`, when given, also receives a one-line text description of each unplanned failure. The
 * running server passes none: its request log writes the structured line.
 */
export function errorHandler(log?: (line: string) => void) {
  return (err: unknown, req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) return next(err);
    const { status, code } = resolveError(err);
    failures.set(res, shouldLog(status) ? { code, error: errorFields(err) } : { code });
    if (log && shouldLog(status))
      log(
        'Request ' +
          req.requestId +
          ' ' +
          req.method +
          ' ' +
          req.originalUrl.split('?')[0] +
          ' failed with ' +
          status +
          ' ' +
          code +
          ': ' +
          describeError(err),
      );
    res
      .status(status)
      .json({ error: { code, message: code, details: {}, requestId: req.requestId } });
  };
}
