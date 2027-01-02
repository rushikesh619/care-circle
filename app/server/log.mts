// Structured logs: one JSON object per line on standard output, which is what the host's log
// view collects (docs/04, "Logging").
//
// Privacy rule: identifiers, codes and numbers only. Nothing a person typed, and no secret, may
// be logged: no passwords, codes, tokens, cookies, e-mail addresses, phone numbers, names,
// medicine names, notes, document titles, error messages or request and response bodies. The
// rule is enforced here and not left to each caller: a field is written only if its name is in
// `FIELDS` and its value has that field's shape; anything else is left out of the line.
import { currentContext } from './request-context.mts';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** The level named by LOG_LEVEL, or `fallback` when it is missing or not a level. */
export function logLevel(value: string | undefined, fallback: LogLevel = 'info'): LogLevel {
  const wanted = (value ?? '').trim().toLowerCase();
  return LOG_LEVELS.find((level) => level === wanted) ?? fallback;
}

type Kind = 'id' | 'word' | 'code' | 'int' | 'bool' | 'route' | 'frames';
const FIELDS = {
  // Who and what.
  requestId: 'id',
  userId: 'id',
  groupId: 'id',
  // A request.
  method: 'word',
  route: 'route',
  status: 'int',
  durationMs: 'int',
  code: 'code',
  slow: 'bool',
  aborted: 'bool',
  // A failure: the error's class, its numeric or symbolic code and where it was thrown.
  errorName: 'word',
  errorCode: 'code',
  frames: 'frames',
  // An event outside a request: a start-up step, a job, an e-mail hand-over.
  step: 'word',
  job: 'word',
  outcome: 'word',
  channel: 'word',
  env: 'word',
  flow: 'word',
  sent: 'int',
  skipped: 'int',
  deferred: 'int',
  failed: 'int',
  expired: 'int',
  refreshed: 'int',
  removed: 'int',
  // A problem reported by the screen (client-log.mts).
  source: 'word',
  kind: 'word',
  view: 'word',
  appVersion: 'word',
  failedRequestId: 'id',
} as const;
type FieldName = keyof typeof FIELDS;
const kinds: Record<FieldName, Kind> = FIELDS;
export type LogFields = { [K in FieldName]?: unknown };

const OBJECT_ID = /^[a-f0-9]{24}$/i,
  UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i,
  // Starts with a letter, so a run of digits (a one-time code, a phone number) is never a word.
  WORD = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/,
  CODE = /^[A-Z0-9_]{1,40}$/,
  ROUTE = /^\/[A-Za-z0-9_:/.-]{0,199}$/,
  // "at name (file:line:column)" or "at file:line:column", as V8 and the screen's reports
  // write them: a file location is required, and there are no quotes or free text, so a frame
  // cannot carry a message.
  FRAME =
    /^at (?:[A-Za-z0-9_$.<>[\] ]{1,120} )?\(?(?:file:\/\/|node:|https?:\/\/|\/)[A-Za-z0-9_$@:/.+~-]{1,400}:\d{1,7}:\d{1,7}\)?$/;
export const MAX_FRAMES = 8;

function clean(kind: Kind, value: unknown): unknown {
  switch (kind) {
    case 'id': {
      // Database ids arrive as objects; their text form is what is checked and written.
      const text =
        typeof value === 'string'
          ? value
          : typeof value === 'object' && value !== null
            ? (value as { toString(): string }).toString()
            : '';
      return OBJECT_ID.test(text) || UUID.test(text) ? text.toLowerCase() : undefined;
    }
    case 'word':
      return typeof value === 'string' && WORD.test(value) ? value : undefined;
    case 'code':
      if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
      return typeof value === 'string' && CODE.test(value) ? value : undefined;
    case 'int':
      return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'route':
      return typeof value === 'string' && ROUTE.test(value) ? value : undefined;
    case 'frames': {
      if (!Array.isArray(value)) return undefined;
      const frames = value
        .filter((frame): frame is string => typeof frame === 'string' && FRAME.test(frame))
        .slice(0, MAX_FRAMES);
      return frames.length ? frames : undefined;
    }
  }
}

/** The fields that may be written, each checked against its shape; the rest are dropped. */
export function safeFields(fields: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(kinds, name) || value === undefined || value === null) continue;
    const written = clean(kinds[name as FieldName], value);
    if (written !== undefined) safe[name] = written;
  }
  return safe;
}

/** Class, safe code and stack frames of a thrown value; never its message. */
export function errorFields(error: unknown): LogFields {
  if (!(error instanceof Error)) return { errorName: 'NonError' };
  const frames = (error.stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '));
  return { errorName: error.name, errorCode: (error as { code?: unknown }).code, frames };
}

export type Logger = Record<LogLevel, (event: string, fields?: LogFields) => void> & {
  level: LogLevel;
};
type LoggerOptions = {
  level?: LogLevel;
  write?: (line: string) => void;
  now?: () => Date;
  /** Fields added to every line, such as the request the line belongs to. */
  context?: () => LogFields;
};

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info',
    write = options.write ?? ((line: string) => void process.stdout.write(line + '\n')),
    now = options.now ?? (() => new Date()),
    context = options.context ?? (() => ({}));
  const threshold = LOG_LEVELS.indexOf(level);
  function line(lineLevel: LogLevel, event: string, fields: LogFields = {}) {
    if (LOG_LEVELS.indexOf(lineLevel) < threshold) return;
    try {
      write(
        JSON.stringify({
          time: now().toISOString(),
          level: lineLevel,
          event: WORD.test(event) ? event : 'unnamed',
          ...safeFields({ ...context(), ...fields }),
        }),
      );
    } catch {
      // Logging must never break the request or the job that asked for it.
    }
  }
  return {
    level,
    debug: (event, fields) => line('debug', event, fields),
    info: (event, fields) => line('info', event, fields),
    warn: (event, fields) => line('warn', event, fields),
    error: (event, fields) => line('error', event, fields),
  };
}

/** The request a line belongs to, when it is written while one is being handled. */
export function requestFields(): LogFields {
  const request = currentContext();
  return request ? { requestId: request.requestId, userId: request.actor } : {};
}

/** The server's logger. LOG_LEVEL chooses how much is written (default: info). */
export const log = createLogger({
  level: logLevel(process.env.LOG_LEVEL),
  context: requestFields,
});
