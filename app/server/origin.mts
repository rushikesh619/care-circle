// Which browser origins may call the endpoints that do not carry a bearer token.
import { hostingConfig } from './hosting.mts';

const allowedOrigins = new Set(hostingConfig().allowedOrigins);

/** The app's own origin, or the QA runner's loopback port while the test stage is running. */
export function originAllowed(value: string): boolean {
  const qaOrigin =
    process.env.NODE_ENV === 'test' &&
    process.env.CARE_CIRCLE_STAGE === 'synthetic-qa' &&
    /^[1-9][0-9]{0,4}$/.test(process.env.PORT ?? '') &&
    value === 'http://127.0.0.1:' + process.env.PORT;
  return allowedOrigins.has(value) || qaOrigin;
}
