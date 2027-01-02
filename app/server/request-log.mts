// One log line per request, written when the response has been sent: who asked for what, what
// the answer was and how long it took. A refused request (4xx) is a warning carrying the error
// code; a failed one (5xx) is an error carrying the error's class and where it was thrown. The
// line never holds a query string, a body, or a path segment that is not a plain word or an id.
import type { RequestHandler, Response } from 'express';
import { failureOf } from './http-errors.mts';
import type { Logger, LogLevel } from './log.mts';
import { currentContext } from './request-context.mts';

const ID = /^(?:[a-f0-9]{24}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i,
  // Route words are short and lower-case ("sync-status", "v2"); anything else in a path could
  // be a value someone typed or a secret, so it is not written.
  ROUTE_WORD = /^[a-z][a-z0-9-]{0,23}$/;
const GROUP = /^\/api\/v2\/groups\/([a-f0-9]{24})(?:\/|$)/i;

/** The path as a route: no query string, ids as ":id", any other value as ":value". */
export function safeRoute(url: string): string {
  const path = url.split(/[?#]/)[0];
  // Everything that is not the API or a health check is a file of the built app.
  if (!/^\/(?:api|health|internal)(?:\/|$)/.test(path)) return '/:file';
  const route = path
    .split('/')
    .filter(Boolean)
    .slice(0, 12)
    .map((part) => (ID.test(part) ? ':id' : ROUTE_WORD.test(part) ? part : ':value'))
    .join('/');
  return '/' + route;
}

/** The care circle a request is about, when its path names one. */
export const groupIdOf = (url: string): string | undefined => GROUP.exec(url)?.[1];

// Asked for every few seconds by every open screen, or for every file of the app: a line for
// each success would bury everything else, so these are written at debug level only.
const QUIET = new Set([
  '/:file',
  '/health/live',
  '/health/redis',
  '/api/v2/groups/:id/sync-status',
  '/api/v2/notifications/unread-count',
]);
export const quietRoute = (method: string, route: string) =>
  (method === 'GET' || method === 'HEAD') && QUIET.has(route);

export const SLOW_REQUEST_MS = 1000;

/** How loudly a finished request is logged. 501 is a planned answer, not a failure. */
export function requestLevel(status: number, quiet: boolean, slow: boolean): LogLevel {
  if (status >= 500 && status !== 501) return 'error';
  if (status >= 400 || slow) return 'warn';
  return quiet ? 'debug' : 'info';
}

type Options = { slowMs?: number; clock?: () => number };

export function requestLog(logger: Logger, options: Options = {}): RequestHandler {
  const slowMs = options.slowMs ?? SLOW_REQUEST_MS,
    clock = options.clock ?? (() => performance.now());
  return (req, res: Response, next) => {
    const started = clock(),
      // Kept now: the context is not reachable from the event that ends the response.
      context = currentContext();
    let written = false;
    const write = (aborted: boolean) => {
      if (written) return;
      written = true;
      const durationMs = Math.max(0, Math.round(clock() - started)),
        route = safeRoute(req.originalUrl),
        slow = durationMs >= slowMs,
        failure = failureOf(res);
      const fields = {
        requestId: req.requestId,
        userId: context?.actor,
        groupId: groupIdOf(req.originalUrl),
        method: req.method,
        route,
        durationMs,
        slow: slow || undefined,
        code: failure?.code,
        ...failure?.error,
      };
      // The connection closed before an answer was sent: there is no status to report.
      if (aborted) logger.warn('request', { ...fields, aborted: true });
      else
        logger[requestLevel(res.statusCode, quietRoute(req.method, route), slow)]('request', {
          ...fields,
          status: res.statusCode,
        });
    };
    res.once('finish', () => write(false));
    res.once('close', () => write(!res.writableFinished));
    next();
  };
}
