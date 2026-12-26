// A freshly generated set of recovery codes, shown once, with ways to keep them.
import { useState } from 'react';
import type { MfaRecoveryCodes } from './api-types';
import type { ApiRequest } from './api-response';
import { RECOVERY_FILE_NAME, recoveryCodesText } from './account-rules.mts';

function download(codes: MfaRecoveryCodes) {
  const url = URL.createObjectURL(
    new Blob([recoveryCodesText(codes.codes, codes.createdAt)], { type: 'text/plain' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = RECOVERY_FILE_NAME;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Plain words for a refused "Email me a copy". */
export function emailCopyProblem(code: unknown): string {
  if (code === 'EMAIL_UNAVAILABLE')
    return 'Email is not available right now. Download or copy the codes instead.';
  if (code === 'RATE_LIMITED') return 'Too many emails asked for. Try again in a few minutes.';
  if (code === 'RECOVERY_CODES_MISMATCH')
    return 'These codes are no longer current. Generate new codes from Account security.';
  return 'The email could not be sent. Download or copy the codes instead.';
}

export function RecoveryCodeList({
  codes,
  request,
  onError,
  onDone,
}: {
  codes: MfaRecoveryCodes;
  request: ApiRequest;
  onError: (message: string) => void;
  onDone: () => void;
}) {
  const [email, setEmail] = useState<'idle' | 'sending' | 'sent'>('idle'),
    [copied, setCopied] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.codes.join('\n'));
      setCopied('Codes copied. Paste them somewhere only you can open.');
    } catch {
      setCopied('Copying is not available on this device. Download the codes instead.');
    }
  }
  async function emailCopy() {
    if (email !== 'idle') return;
    setEmail('sending');
    try {
      await request('/auth/mfa/recovery-codes/email', {
        method: 'POST',
        body: JSON.stringify({ codes: codes.codes }),
      });
      setEmail('sent');
    } catch (e) {
      setEmail('idle');
      onError(emailCopyProblem(e && typeof e === 'object' && 'code' in e ? e.code : null));
    }
  }
  return (
    <>
      <p role="status">
        Save these now. They are shown only once; each works one time. If you lose your phone,
        choose “Lost your phone? Use a recovery code” when signing in and enter one of them.
      </p>
      <ol className="recovery-codes">
        {codes.codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      {/* Keeping the codes is the point of this screen, so the surest way to keep them leads. */}
      <div className="actions recovery-keep">
        <button type="button" className="primary" onClick={() => download(codes)}>
          Download as text file
        </button>
        <button type="button" onClick={() => void copy()}>
          Copy codes
        </button>
        <button type="button" disabled={email !== 'idle'} onClick={() => void emailCopy()}>
          {email === 'sending' ? 'Sending…' : email === 'sent' ? 'Email sent' : 'Email me a copy'}
        </button>
      </div>
      {copied && (
        <p className="muted" role="status">
          {copied}
        </p>
      )}
      {email === 'sent' ? (
        <p className="muted" role="status">
          A copy is on its way to your email address. Keep that email private: with it and your
          password, anyone can sign in as you.
        </p>
      ) : (
        <p className="muted">
          Email me a copy sends these codes to your verified email address as a backup.
        </p>
      )}
      <div className="recovery-done">
        <p>Once they are kept somewhere safe, carry on. They are not shown again.</p>
        <button type="button" onClick={onDone}>
          I have saved them
        </button>
      </div>
    </>
  );
}
