// The signed-out screens. On a wide screen a brand panel says what Ovi is for beside the form;
// on a phone it shrinks to the logo and the tagline above the form. No care workspace
// navigation or recipient data is mounted here.
import type { ReactNode } from 'react';
import { useDataMode, useWording } from './app-mode-store';
import { Brand } from './Brand';
import { Icon } from './ui/Icon';

const benefits = [
  'Medicines, visits and documents in one place',
  'Family and caregivers kept up to date',
  'Emergency details ready when they are needed',
];

/**
 * The Care ring drawn three times, each ring further from the person in the middle: the
 * people who gather round them. Decorative; the words beside it say the same.
 */
function CareRings() {
  return (
    <svg className="auth-art" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <circle
        className="auth-art-outer"
        cx="100"
        cy="100"
        r="88"
        strokeWidth="6"
        strokeDasharray="41.6 50.55"
        transform="rotate(46.5 100 100)"
      />
      <circle
        className="auth-art-middle"
        cx="100"
        cy="100"
        r="62"
        strokeWidth="8"
        strokeDasharray="29.31 35.62"
        transform="rotate(16.5 100 100)"
      />
      <circle
        className="auth-art-inner"
        cx="100"
        cy="100"
        r="36"
        strokeWidth="11"
        strokeDasharray="17.02 20.68"
        transform="rotate(-13.5 100 100)"
      />
      <circle className="auth-art-person" cx="100" cy="100" r="12" />
    </svg>
  );
}

export function AuthLayout({
  children,
  overlays,
}: {
  /** The column with the form: saved emergency details, the loader or the sign-in card. */
  children: ReactNode;
  /** Toasts and anything drawn over the page. */
  overlays?: ReactNode;
}) {
  const copy = useWording(),
    real = useDataMode() === 'real';
  return (
    <div className="auth-shell auth-split">
      <header className="auth-brand">
        <Brand />
        <div className="auth-brand-body">
          <CareRings />
          <p className="auth-tagline">Care, coordinated.</p>
          <ul className="auth-benefits">
            {benefits.map((benefit) => (
              <li key={benefit}>
                <Icon name="check" size={18} />
                <span>{benefit}</span>
              </li>
            ))}
          </ul>
        </div>
      </header>
      <main className="auth-main">
        {/* The test flow keeps its warning above the form; the real flow says what Ovi is not
            in a quiet line under it. */}
        {!real && <div className="notice">{copy.authNotice}</div>}
        {children}
        {real && <p className="auth-disclaimer">{copy.authNotice}</p>}
        <footer>{copy.footer}</footer>
      </main>
      {overlays}
    </div>
  );
}
