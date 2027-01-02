// Problems the screen ran into (a crash, a promise nobody handled, a failed render), reported
// so that they appear in the same log stream as the server's own lines. The endpoint takes no
// token, because a screen can fail before anyone has signed in; it is limited to the app's own
// origin, a few reports a minute per address, and a small fixed shape: the error's class, where
// it was thrown, which view was open and, for a failed request, that request's id. It never
// takes an error message or anything a person typed, and it stores nothing.
import type { Router } from 'express';
import { input } from './contracts.mts';
import type { Logger } from './log.mts';
import { originAllowed } from './origin.mts';
import { ensure } from './rules.mts';

export const CLIENT_LOG_PATH = '/client-logs';
export const CLIENT_LOGS_PER_MINUTE = 20;

/** Counts calls per key in fixed windows; false once a key is over `max` in its window. */
export function createRateLimit(max: number, windowMs: number, now: () => number = Date.now) {
  const seen = new Map<string, { count: number; until: number }>();
  return (key: string): boolean => {
    const at = now();
    for (const [other, entry] of seen) if (entry.until <= at) seen.delete(other);
    const entry = seen.get(key) ?? { count: 0, until: at + windowMs };
    entry.count++;
    seen.set(key, entry);
    return entry.count <= max;
  };
}

// A frame as the screen sends it: an optional function name and a file of the built app.
const SCREEN_FRAME =
  /^at (?:[A-Za-z0-9_$.<>]{1,80} )?\(?\/[A-Za-z0-9_./-]{1,200}:\d{1,7}:\d{1,7}\)?$/;

type ClientLogBody = {
  level: 'warn' | 'error';
  kind: string;
  errorName: string;
  frames?: string[];
  view?: string;
  appVersion?: string;
  requestId?: string;
};

export function mountClientLog(
  api: Router,
  logger: Logger,
  allow: (key: string) => boolean = createRateLimit(CLIENT_LOGS_PER_MINUTE, 60000),
) {
  api.post(CLIENT_LOG_PATH, (req, res) => {
    ensure(originAllowed(req.get('Origin') ?? ''), 403, 'INVALID_ORIGIN');
    ensure(allow(req.ip ?? 'unknown'), 429, 'RATE_LIMITED');
    input(CLIENT_LOG_PATH, 'post', req.body);
    const body = req.body as ClientLogBody;
    // The logger checks every field again and drops whatever does not have its shape.
    logger[body.level]('client', {
      source: 'screen',
      kind: body.kind,
      errorName: body.errorName,
      frames: body.frames?.filter((frame) => SCREEN_FRAME.test(frame)),
      view: body.view,
      appVersion: body.appVersion,
      failedRequestId: body.requestId,
    });
    res.status(204).end();
  });
}
