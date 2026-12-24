// Lets an external scheduler start one reconcile pass over HTTPS. The free host has no background
// worker and GitHub's scheduled runs arrive hours apart, while a dose reminder is only created
// within 45 minutes of the dose, so passes must be started on time by something else.
// Off unless RECONCILE_TRIGGER_SECRET is set. The caller can only start a pass: the response
// carries no care data, and the pass is the same `server/reconcile.mjs` that GitHub runs.
import { createHash, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { RequestHandler } from 'express';
import { ensure } from './rules.mts';

export const TRIGGER_PATH = '/internal/reconcile';
/** Triggers closer together than this do not start another pass. */
export const MIN_INTERVAL_MS = 60_000;
const PASS_TIMEOUT_MS = 8 * 60_000;

/** The configured secret, or null when the trigger is off. A weak secret stops the server. */
export function triggerSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = (env.RECONCILE_TRIGGER_SECRET ?? '').trim();
  if (!value) return null;
  if (!/^[\x21-\x7e]{32,256}$/.test(value))
    throw new Error('RECONCILE_TRIGGER_SECRET must be 32 to 256 characters without spaces.');
  return value;
}

const digest = (value: string) => createHash('sha256').update(value).digest();
/** Whether an Authorization header carries the secret; compared in constant time. */
export const authorized = (header: string | undefined, secret: string): boolean =>
  timingSafeEqual(digest(header ?? ''), digest('Bearer ' + secret));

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
        if (!ok) console.error('Triggered reconciliation pass failed.');
      });
    return { status: 'started', lastPass: before };
  };
}

/** Answers 202 at once; the pass continues after the response, so schedulers never time out. */
export function triggerHandler(secret: string, trigger = createTrigger()): RequestHandler {
  return (req, res) => {
    ensure(authorized(req.get('Authorization'), secret), 401, 'INVALID_TOKEN');
    res.status(202).json(trigger());
  };
}
