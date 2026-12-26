// Lets an external scheduler start one reconcile pass over HTTPS. The free host has no background
// worker and GitHub's scheduled runs arrive hours apart, while a dose reminder is only created
// within 45 minutes of the dose, so passes must be started on time by something else.
// Open by owner decision (24 Dec 2026): a plain GET without a token, so a scheduler never stops
// because a credential expired. That is acceptable only because a caller can do nothing but start
// a pass that is due anyway: no input is read, no care data is returned, and however many calls
// arrive, at most one pass runs per MIN_INTERVAL_MS. Keep it that way.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { RequestHandler } from 'express';
import { log } from './log.mts';

export const TRIGGER_PATH = '/internal/reconcile';
/**
 * Calls closer together than this do not start another pass. Just under the scheduler's five
 * minutes, so strangers calling the link cannot cause more passes than the schedule itself.
 */
export const MIN_INTERVAL_MS = 4 * 60_000;
const PASS_TIMEOUT_MS = 8 * 60_000;

/** The link exists only on a hosted deployment; local and QA servers never spawn passes. */
export const triggerEnabled = (hosted: boolean, env: NodeJS.ProcessEnv = process.env): boolean =>
  hosted && env.CARE_CIRCLE_STAGE !== 'synthetic-qa';

/** Runs one pass in its own process, so a failing pass can never take the API down. */
export function runPass(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./reconcile.mjs', import.meta.url))],
      { stdio: ['ignore', 'inherit', 'inherit'], timeout: PASS_TIMEOUT_MS },
    );
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  });
}

export type TriggerState = {
  status: 'started' | 'running' | 'recent';
  /** How the previous pass started by this process ended; null before the first one ends. */
  lastPass: 'ok' | 'failed' | null;
};

/** Starts at most one pass at a time and at most one per MIN_INTERVAL_MS. */
export function createTrigger(run: () => Promise<boolean> = runPass, now = Date.now) {
  let running = false,
    startedAt = -Infinity,
    lastPass: TriggerState['lastPass'] = null;
  return (): TriggerState => {
    if (running) return { status: 'running', lastPass };
    if (now() - startedAt < MIN_INTERVAL_MS) return { status: 'recent', lastPass };
    const before = lastPass;
    running = true;
    startedAt = now();
    void run()
      .catch(() => false)
      .then((ok) => {
        running = false;
        lastPass = ok ? 'ok' : 'failed';
        if (!ok) log.error('job', { job: 'reconcile', outcome: 'failed', source: 'trigger' });
      });
    return { status: 'started', lastPass: before };
  };
}

/** Answers 200 at once; the pass continues after the response, so schedulers never time out. */
export function triggerHandler(trigger = createTrigger()): RequestHandler {
  return (_req, res) => {
    res.json(trigger());
  };
}
