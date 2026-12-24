// A freshly generated set of recovery codes, shown once, with ways to keep them.
import type { MfaRecoveryCodes } from './api-types';
import { RECOVERY_FILE_NAME, recoveryCodesText } from './account-rules.mts';
import { safeHandler } from './safe-handler';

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

export function RecoveryCodeList({
  codes,
  onError,
  onDone,
}: {
  codes: MfaRecoveryCodes;
  onError: (message: string) => void;
  onDone: () => void;
}) {
  return (
    <>
      <p role="status">
        Save these now. They are shown only once; each works one time. If you lose your phone,
        choose “Lost your phone? Use a recovery code” when signing in and enter one of them.
      </p>
      {codes.emailed && (
        <p className="muted">
          A backup copy is on its way to your email address. Keep that email private.
        </p>
      )}
      <ol className="recovery-codes">
        {codes.codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" onClick={() => download(codes)}>
          Download as text file
        </button>
        <button
          type="button"
          onClick={safeHandler(onError, async () => {
            await navigator.clipboard.writeText(codes.codes.join('\n'));
          })}
        >
          Copy codes
        </button>
        <button type="button" className="primary" onClick={onDone}>
          I have saved them
        </button>
      </div>
    </>
  );
}
