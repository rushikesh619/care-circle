import { useState, type InputHTMLAttributes } from 'react';

/**
 * A password-style input with its own Show/Hide button that stays visible the whole time.
 * Browsers' built-in reveal icon (Edge) vanishes once the field has text and loses focus, so it
 * is hidden in CSS and replaced by this one. The button's name deliberately avoids the field's
 * own words ("password", "code") so a lookup by the field's label finds only the field.
 */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="password-field">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="password-toggle"
        aria-label="Show what you typed"
        aria-pressed={shown}
        title={shown ? 'Hide' : 'Show'}
        disabled={props.disabled}
        onClick={() => setShown((s) => !s)}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
          <path
            d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
          {shown && (
            <path d="M4 20 20 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          )}
        </svg>
      </button>
    </span>
  );
}
