// The screen's one place for diagnostics. Nothing else in src may call `console` (lint rule).
//
// - `logger.debug/info` print only while developing; `logger.warn/error` always print.
// - `reportProblem` also sends the problem to the server's log (POST /client-logs), so that a
//   crash on someone's phone can be found next to the server's own lines. A report holds the
//   error's class and where it was thrown, never its message (client-log-rules.mts).
// - `installCrashCapture` reports errors nothing caught and promises nobody handled.
import {
  createReportGate,
  screenReport,
  shortReference,
  worthReporting,
  type ProblemKind,
} from './client-log-rules.mts';

const developing = import.meta.env.DEV;
type Detail = Record<string, string | number | boolean | undefined>;

/* eslint-disable no-console -- this module is the screen's logger */
export const logger = {
  debug(event: string, detail?: Detail) {
    if (developing) console.debug('[ovi] ' + event, detail ?? '');
  },
  info(event: string, detail?: Detail) {
    if (developing) console.info('[ovi] ' + event, detail ?? '');
  },
  warn(event: string, detail?: Detail) {
    console.warn('[ovi] ' + event, detail ?? '');
  },
  error(event: string, detail?: Detail) {
    console.error('[ovi] ' + event, detail ?? '');
  },
};
/* eslint-enable no-console */

let view = '';
/** Names the view that is open, so a report can say where the problem happened. */
export function setReportedView(name: string): void {
  view = name;
}

const mayReport = createReportGate();

/**
 * Reports a problem to the server's log. Resolves to the short reference of the report (to show
 * to the person), or to an empty text when the report was not sent or got no answer. Never
 * throws and never rejects: reporting a problem must not cause another one.
 */
export async function reportProblem(kind: ProblemKind, error: unknown): Promise<string> {
  try {
    const report = screenReport(kind, error, window.location.origin, view);
    logger.error(kind, { errorName: report.errorName, at: report.frames?.[0] });
    if (!navigator.onLine || !mayReport(report)) return '';
    const answer = await fetch('/api/v2/client-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
      cache: 'no-store',
      credentials: 'omit',
      keepalive: true,
      signal: AbortSignal.timeout(10000),
    });
    return answer.ok ? shortReference(answer.headers.get('X-Request-Id')) : '';
  } catch {
    return '';
  }
}

let installed = false;
/** Reports errors nothing caught and promises nobody handled. Safe to call more than once. */
export function installCrashCapture(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('error', (event) => {
    // A failed image or script load also arrives here, without an error: nothing to report.
    if (event.error !== undefined && event.error !== null && worthReporting(event.error))
      void reportProblem('error', event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (worthReporting(event.reason)) void reportProblem('unhandledrejection', event.reason);
  });
}
