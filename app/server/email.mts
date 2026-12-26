// Transactional email for identity challenges (verification and password reset).
// Dependency-free: providers are called over HTTPS with the built-in fetch, because free
// hosting tiers commonly block outbound SMTP. Never log API keys, recipients or codes.
import { isChallengeCode } from './challenge-policy.mts';
import { isMailbox } from './pilot-identifiers.mts';
import { realFlow } from './app-env.mts';
import { log } from './log.mts';
import { invitationLink, invitedAs, mailName } from './invitation-rules.mts';

export type EmailProvider = 'resend' | 'brevo';
export type EmailConfig =
  | { enabled: false }
  | {
      enabled: true;
      provider: EmailProvider;
      apiKey: string;
      fromAddress: string;
      fromName: string;
      dailyLimit: number;
      appOrigin: string | null;
    };
export type EmailMessage = { to: string; subject: string; text: string; html: string };
export type Mailer = { send(message: EmailMessage): Promise<{ providerId: string | null }> };
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type ChallengeKind = 'verify' | 'reset';

const PROVIDERS: Record<EmailProvider, string> = {
  resend: 'https://api.resend.com/emails',
  brevo: 'https://api.brevo.com/v3/smtp/email',
};
const DEFAULT_DAILY_LIMIT = 80;
const SEND_TIMEOUT_MS = 10000;

export type DeliveryFailure = 'PROVIDER_REJECTED' | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_TIMEOUT';
export class EmailDeliveryError extends Error {
  readonly code: DeliveryFailure;
  readonly status: number | null;
  constructor(code: DeliveryFailure, status: number | null = null) {
    super('Email delivery failed: ' + code + (status === null ? '' : ' (' + status + ')'));
    this.name = 'EmailDeliveryError';
    this.code = code;
    this.status = status;
  }
}

function dailyLimit(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_DAILY_LIMIT;
  if (!/^[1-9][0-9]{0,3}$/.test(value))
    throw new Error('EMAIL_DAILY_LIMIT must be an integer from 1 to 9999.');
  return Number(value);
}

export function emailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const provider = env.EMAIL_PROVIDER ?? '';
  if (provider === '' || provider === 'none') return { enabled: false };
  if (provider !== 'resend' && provider !== 'brevo')
    throw new Error('EMAIL_PROVIDER must be resend, brevo or none.');
  if (env.NODE_ENV === 'test' || env.CARE_CIRCLE_STAGE === 'synthetic-qa')
    throw new Error('Email delivery cannot be enabled for automated QA runs.');
  const apiKey = env.EMAIL_API_KEY ?? '';
  if (!/^[\x21-\x7e]{20,512}$/.test(apiKey))
    throw new Error('Set EMAIL_API_KEY to the provider API key (20-512 printable characters).');
  const fromAddress = (env.EMAIL_FROM ?? '').trim().toLowerCase();
  if (!isMailbox(fromAddress))
    throw new Error('Set EMAIL_FROM to a sender address verified with the email provider.');
  const fromName = (env.EMAIL_FROM_NAME || 'Ovi').trim();
  if (!/^[\p{L}\p{N} .'-]{1,64}$/u.test(fromName))
    throw new Error("EMAIL_FROM_NAME must be 1-64 letters, digits, spaces or . ' -");
  return {
    enabled: true,
    provider,
    apiKey,
    fromAddress,
    fromName,
    dailyLimit: dailyLimit(env.EMAIL_DAILY_LIMIT),
    appOrigin: env.CARE_CIRCLE_PUBLIC_ORIGIN || null,
  };
}

function providerRequest(
  config: Extract<EmailConfig, { enabled: true }>,
  message: EmailMessage,
): RequestInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (config.provider === 'resend') {
    headers.Authorization = 'Bearer ' + config.apiKey;
    return {
      method: 'POST',
      headers,
      body: JSON.stringify({
        from: config.fromName + ' <' + config.fromAddress + '>',
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    };
  }
  headers['api-key'] = config.apiKey;
  return {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sender: { name: config.fromName, email: config.fromAddress },
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html,
    }),
  };
}

async function providerId(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const value = 'id' in body ? body.id : 'messageId' in body ? body.messageId : null;
      if (typeof value === 'string' && value.length <= 200) return value;
    }
  } catch {
    // A delivered message with an unparsable acknowledgement is still delivered.
  }
  return null;
}

export function createMailer(
  config: Extract<EmailConfig, { enabled: true }>,
  fetchImpl: FetchLike = fetch,
  timeoutMs = SEND_TIMEOUT_MS,
): Mailer {
  return {
    async send(message) {
      if (!isMailbox(message.to)) throw new EmailDeliveryError('PROVIDER_REJECTED');
      let response: Response;
      try {
        response = await fetchImpl(PROVIDERS[config.provider], {
          ...providerRequest(config, message),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error',
        });
      } catch (error) {
        const timedOut =
          error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
        throw new EmailDeliveryError(timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new EmailDeliveryError(
          response.status === 429 || response.status >= 500
            ? 'PROVIDER_UNAVAILABLE'
            : 'PROVIDER_REJECTED',
          response.status,
        );
      }
      return { providerId: await providerId(response) };
    },
  };
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );

export function challengeEmail(
  kind: ChallengeKind,
  to: string,
  code: string,
  appOrigin: string | null,
): EmailMessage {
  if (!isChallengeCode(code)) throw new Error('Challenge codes must be six digits.');
  const purpose = kind === 'verify' ? 'verify your email address' : 'reset your password';
  const subject = kind === 'verify' ? 'Your Ovi verification code' : 'Your Ovi password reset code';
  const where = appOrigin ? ' at ' + appOrigin : '';
  const ignore =
    kind === 'verify'
      ? 'If you did not create an Ovi account, you can ignore this email.'
      : 'If you did not ask to reset your password, you can ignore this email; your password is unchanged.';
  const notice = realFlow()
    ? 'Ovi is a care coordination tool. It is not an emergency or medical service.'
    : 'Ovi is a pilot using synthetic test data only. Never enter real patient information.';
  const text = [
    'Use this code to ' + purpose + where + ':',
    '',
    code,
    '',
    'The code expires in 10 minutes and can be used once. Never share it with anyone.',
    ignore,
    '',
    notice,
  ].join('\n');
  const html =
    '<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933">' +
    '<p>Use this code to ' +
    escapeHtml(purpose + where) +
    ':</p>' +
    '<p style="font-size:28px;font-weight:700;letter-spacing:4px">' +
    code +
    '</p>' +
    '<p>The code expires in 10 minutes and can be used once. Never share it with anyone.</p>' +
    '<p>' +
    escapeHtml(ignore) +
    '</p><p style="color:#52606d;font-size:13px">' +
    escapeHtml(notice) +
    '</p></body></html>';
  return { to, subject, text, html };
}

const RECOVERY_CODE = /^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/;

/** A backup copy of a freshly generated set of MFA recovery codes, for the account owner. */
export function recoveryCodesEmail(
  to: string,
  codes: readonly string[],
  createdAt: Date,
  appOrigin: string | null,
): EmailMessage {
  if (codes.length === 0 || !codes.every((code) => RECOVERY_CODE.test(code)))
    throw new Error('Recovery codes must be in the XXXX-XXXX-XXXX format.');
  const where = appOrigin ? ' at ' + appOrigin : '';
  const when = createdAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const intro =
    'These are your Ovi recovery codes, created ' +
    when +
    '. Each code works once and signs you in' +
    where +
    ' when your authenticator app is unavailable, for example after losing your phone.';
  const keep =
    'Keep this email private. Anyone who can read it and knows your password can sign in as ' +
    'you. Generating new codes from Account security makes every code below stop working.';
  const ignore =
    'If you did not set up two-step sign-in or ask for new codes, sign in and change your ' +
    'password, then generate new recovery codes.';
  const text = [intro, '', ...codes.map((code, i) => i + 1 + '. ' + code), '', keep, ignore].join(
    '\n',
  );
  const html =
    '<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933">' +
    '<p>' +
    escapeHtml(intro) +
    '</p><ol style="font-family:ui-monospace,monospace;font-size:16px;line-height:1.6">' +
    codes.map((code) => '<li>' + code + '</li>').join('') +
    '</ol><p>' +
    escapeHtml(keep) +
    '</p><p style="color:#52606d;font-size:13px">' +
    escapeHtml(ignore) +
    '</p></body></html>';
  return { to, subject: 'Your Ovi recovery codes', text, html };
}

/**
 * The email that carries one invitation to one person. It names who invited them (display name
 * only) and the circle, gives the link and the code, and says which address it works for. It
 * holds no health details, no other invited person and no member of the circle.
 */
export function invitationEmail(invitation: {
  to: string;
  inviterName: string;
  circleName: string;
  role: string;
  token: string;
  expiresAt: Date;
  appOrigin: string | null;
}): EmailMessage {
  const { to, token, appOrigin } = invitation;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invitation codes have 43 characters.');
  const inviter = mailName(invitation.inviterName) || 'Someone',
    circle = mailName(invitation.circleName),
    as = invitedAs(invitation.role),
    link = invitationLink(appOrigin, token);
  const intro =
    inviter +
    ' invited you to join ' +
    (circle ? 'the care circle “' + circle + '”' : 'a care circle') +
    ' on Ovi' +
    (as ? ' as ' + as : '') +
    '.';
  const how = link
    ? 'Open this link to join:'
    : 'To join, sign in to Ovi, choose “I have an invitation” and enter this code:';
  const fallback = link
    ? 'If the link does not open, choose “I have an invitation” in Ovi and enter this code:'
    : '';
  const bound =
    'This invitation works only for an Ovi account with this email address (' +
    to +
    '). Create your account with it, or sign in with it. The invitation expires on ' +
    invitation.expiresAt.toISOString().slice(0, 10) +
    '.';
  const ignore = 'If you were not expecting this, you can ignore this email.';
  const notice = realFlow()
    ? 'Ovi is a care coordination tool. It is not an emergency or medical service.'
    : 'Ovi is a pilot using synthetic test data only. Never enter real patient information.';
  const text = [
    intro,
    '',
    how,
    link ?? token,
    ...(link ? ['', fallback, token] : []),
    '',
    bound,
    ignore,
    '',
    notice,
  ].join('\n');
  const code =
    '<p style="font-family:ui-monospace,monospace;font-size:15px;word-break:break-all">' +
    token +
    '</p>';
  const html =
    '<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933">' +
    '<p>' +
    escapeHtml(intro) +
    '</p><p>' +
    escapeHtml(how) +
    '</p>' +
    (link
      ? '<p><a href="' +
        escapeHtml(link) +
        '" style="font-weight:700">Join the care circle</a></p><p>' +
        escapeHtml(fallback) +
        '</p>'
      : '') +
    code +
    '<p>' +
    escapeHtml(bound) +
    '</p><p>' +
    escapeHtml(ignore) +
    '</p><p style="color:#52606d;font-size:13px">' +
    escapeHtml(notice) +
    '</p></body></html>';
  return {
    to,
    subject: mailName(inviter + ' invited you to a care circle on Ovi', 120),
    text,
    html,
  };
}

/** What became of one invitation email once the provider was asked to send it. */
export type InvitationSendOutcome = 'SENT' | 'DAILY_LIMIT' | 'SEND_FAILED';
export type InvitationMail = {
  /**
   * Sends each message as an email of its own (never one email to several addresses) and
   * resolves with one outcome per message, in the same order. It never rejects.
   */
  send(messages: readonly EmailMessage[]): Promise<InvitationSendOutcome[]>;
};

export function createInvitationMail(deps: {
  mailer: Mailer;
  reserveBudget: () => Promise<boolean>;
  log?: DeliveryLog;
}): InvitationMail {
  const log = deps.log ?? ((event: string) => emailEvent('invitation', event));
  return {
    send: (messages) =>
      Promise.all(
        messages.map(async (message): Promise<InvitationSendOutcome> => {
          try {
            if (!(await deps.reserveBudget())) {
              log('DAILY_BUDGET_EXHAUSTED');
              return 'DAILY_LIMIT';
            }
            await deps.mailer.send(message);
            log('INVITATION_SENT');
            return 'SENT';
          } catch (error) {
            log(error instanceof EmailDeliveryError ? error.message : 'UNEXPECTED_FAILURE');
            return 'SEND_FAILED';
          }
        }),
      ),
  };
}

export type DeliveryLog = (event: string) => void;
export type ChallengeDelivery = {
  /** Issues and emails a challenge; resolves without revealing whether the account exists. */
  deliver(kind: ChallengeKind, email: string): Promise<'sent' | 'skipped' | 'budget'>;
  /**
   * Emails a backup copy of new recovery codes. Resolves true once the send is reserved in the
   * daily budget and started; the send itself finishes in the background.
   */
  recoveryCodes(email: string, codes: readonly string[], createdAt: Date): Promise<boolean>;
};

export function createChallengeDelivery(deps: {
  mailer: Mailer;
  appOrigin: string | null;
  issue: (kind: ChallengeKind, email: string) => Promise<string | null>;
  reserveBudget: () => Promise<boolean>;
  log?: DeliveryLog;
}): ChallengeDelivery {
  const log = deps.log ?? ((event: string) => emailEvent('account_code', event));
  return {
    async deliver(kind, email) {
      const code = await deps.issue(kind, email);
      if (code === null) return 'skipped';
      if (!(await deps.reserveBudget())) {
        log('DAILY_BUDGET_EXHAUSTED');
        return 'budget';
      }
      await deps.mailer.send(challengeEmail(kind, email, code, deps.appOrigin));
      log(kind === 'verify' ? 'VERIFY_SENT' : 'RESET_SENT');
      return 'sent';
    },
    async recoveryCodes(email, codes, createdAt) {
      const message = recoveryCodesEmail(email, codes, createdAt, deps.appOrigin);
      if (!(await deps.reserveBudget())) {
        log('DAILY_BUDGET_EXHAUSTED');
        return false;
      }
      inBackground(async () => {
        await deps.mailer.send(message);
        log('RECOVERY_CODES_SENT');
      }, log);
      return true;
    },
  };
}

/**
 * Writes the outcome of an e-mail hand-over to the log: a fixed word such as VERIFY_SENT or
 * PROVIDER_REJECTED, never an address or any content. A hand-over that worked is information;
 * anything else is a warning.
 */
export function emailEvent(
  channel: 'account_code' | 'notification' | 'invitation',
  outcome: string,
): void {
  // A provider failure arrives as EmailDeliveryError's message: its code and the HTTP status.
  const failure = /^Email delivery failed: ([A-Z_]+)(?: \((\d{3})\))?$/.exec(outcome);
  if (failure)
    log.warn('email', {
      channel,
      outcome: failure[1],
      status: failure[2] ? Number(failure[2]) : undefined,
    });
  else log[outcome.endsWith('_SENT') ? 'info' : 'warn']('email', { channel, outcome });
}

/** Runs work after the HTTP response with an explicit, privacy-safe failure path. */
export function inBackground(task: () => Promise<unknown>, log: DeliveryLog): void {
  task().catch((error: unknown) =>
    log(error instanceof EmailDeliveryError ? error.message : 'UNEXPECTED_FAILURE'),
  );
}

/** UTC day key for the persistent daily send budget. */
export const budgetDay = (now: Date) => now.toISOString().slice(0, 10);
