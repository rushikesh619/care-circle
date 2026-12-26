import { useMemo } from 'react';
import { enrollmentQr } from './mfa-qr.mjs';

export function AuthenticatorQr({
  uri,
  secret,
  caption = true,
}: {
  uri: string;
  secret: string;
  /** False where the screen already says, in its own steps, what to do with the code. */
  caption?: boolean;
}) {
  const qr = useMemo(() => {
    try {
      return enrollmentQr(uri, secret);
    } catch {
      return null;
    } // Never log the URI or secret.
  }, [uri, secret]);

  if (!qr) return <p role="status">QR code unavailable. Use the manual setup key below.</p>;

  return (
    <figure className="mfa-qr">
      <svg
        role="img"
        aria-label="Scan this code with your authenticator app"
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        width="256"
        height="256"
        shapeRendering="crispEdges"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
      {caption && (
        <figcaption>
          Open your authenticator app, select Add account → Scan a QR code, then scan this code.
          Enter the generated six-digit code below.
        </figcaption>
      )}
    </figure>
  );
}
