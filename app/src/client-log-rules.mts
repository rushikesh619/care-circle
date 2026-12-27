// What the screen reports about its own problems (a crash, a promise nobody handled, a failed
// render) and how it refers to a failed request. A report holds the error's class and where it
// was thrown, never its message: a message can quote something a person typed (docs/04,
// "Logging"). Sending is in logger.ts; everything here is pure.

export const MAX_FRAMES = 8;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i,
  WORD = /^[A-Za-z][A-Za-z0-9_.-]{0,59}$/,
  NAME = /^[A-Za-z0-9_$.<>]{1,80}$/,
  FILE = /^\/[A-Za-z0-9_./-]{1,200}$/,
  // The end of a stack line in every browser: "<address>:<line>:<column>", possibly in brackets.
  LOCATION = /(https?:\/\/[^\s()]+?):(\d{1,7}):(\d{1,7})\)?$/;

/**
 * One line of a browser's stack as "at name (/file.js:1:2)", or null when it is not a place in
 * this app's own files (another site's script, an extension, native code). Chrome writes
 * "at name (address:1:2)", Firefox and Safari "name@address:1:2".
 */
export function frameOf(line: string, origin: string): string | null {
  const text = line.trim(),
    found = LOCATION.exec(text);
  if (!found || !found[1].startsWith(origin + '/')) return null;
  const file = found[1].slice(origin.length).split(/[?#]/)[0];
  if (!FILE.test(file)) return null;
  const before = text.slice(0, found.index).replace(/\($/, '').trim();
  // Chrome: "at name", "at async name", "at new Name" or a bare "at". Others: "name@".
  const chrome = before === 'at' || before.startsWith('at ');
  const name = chrome ? (before.slice(2).trim().split(' ').at(-1) ?? '') : before.replace(/@$/, '');
  const place = file + ':' + found[2] + ':' + found[3];
  return NAME.test(name) ? 'at ' + name + ' (' + place + ')' : 'at ' + place;
}

/** The first frames of a stack that are in this app's files. */
export function framesOf(stack: unknown, origin: string): string[] {
  if (typeof stack !== 'string') return [];
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const frame = frameOf(line, origin);
    if (frame) frames.push(frame);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames;
}

/** The error's class as a plain word ("TypeError"); "NonError" for a thrown non-error. */
export function errorNameOf(error: unknown): string {
  if (!(error instanceof Error)) return 'NonError';
  return WORD.test(error.name) ? error.name : 'Error';
}

export type ProblemKind = 'error' | 'unhandledrejection' | 'render';
export type ScreenReport = {
  level: 'error';
  kind: ProblemKind;
  errorName: string;
  frames?: string[];
  view?: string;
  requestId?: string;
};

/** The report for a problem, in the shape `POST /client-logs` accepts. */
export function screenReport(
  kind: ProblemKind,
  error: unknown,
  origin: string,
  view = '',
): ScreenReport {
  const frames = framesOf(error instanceof Error ? error.stack : undefined, origin);
  const requestId = (error as { requestId?: unknown } | null)?.requestId;
  // A view is named by its tab ("Vault", "Account security"): written as one lower-case word.
  const joined = view.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const word = joined.replace(/^_+|_+$/g, '');
  return {
    level: 'error',
    kind,
    errorName: errorNameOf(error),
    ...(frames.length ? { frames } : {}),
    ...(WORD.test(word) && word.length <= 40 ? { view: word } : {}),
    ...(typeof requestId === 'string' && UUID.test(requestId) ? { requestId } : {}),
  };
}

/**
 * Whether a problem is worth a report. A lost connection, a timeout, a cancelled request and a
 * request the server refused (4xx) are ordinary and are handled where they happen; the server
 * has its own line for each refusal.
 */
export function worthReporting(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return true;
  const { name, status } = error as { name?: unknown; status?: unknown };
  if (name === 'AbortError' || name === 'TimeoutError' || name === 'ConnectionError') return false;
  return !(typeof status === 'number' && status >= 400 && status < 500);
}

const signature = (report: ScreenReport) =>
  report.kind + '|' + report.errorName + '|' + (report.frames?.[0] ?? '');

/**
 * Decides which reports are sent: the same problem once a minute, and at most `max` reports a
 * minute in all, so a screen stuck in a loop cannot flood the server.
 */
export function createReportGate(max = 5, windowMs = 60000, now: () => number = Date.now) {
  let sent: { at: number; signature: string }[] = [];
  return (report: ScreenReport): boolean => {
    const at = now(),
      mark = signature(report);
    sent = sent.filter((entry) => at - entry.at < windowMs);
    if (sent.length >= max || sent.some((entry) => entry.signature === mark)) return false;
    sent.push({ at, signature: mark });
    return true;
  };
}

/**
 * The short code shown to a person for a failed request: the first eight characters of the
 * request's id, which is enough to find its line in the server's log. Empty when there is no id.
 */
export const shortReference = (requestId: unknown): string =>
  typeof requestId === 'string' && UUID.test(requestId) ? requestId.slice(0, 8).toUpperCase() : '';

/** How long after a server failure an error message is taken to be about that failure. */
export const REFERENCE_WINDOW_MS = 3000;
