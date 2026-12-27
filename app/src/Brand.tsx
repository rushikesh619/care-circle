// Ovi brand block and loading screen. Styles for the loader live in public/boot.css so the same
// spinner shows before the app script loads (index.html) and while the app is loading data.

/**
 * The Care ring mark, decorative. Drawn here rather than from /ovi-mark.svg, so its colours come
 * from boot.css and follow light and dark mode.
 */
export function OviMark({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle
        className="ovi-mark-ring"
        cx="32"
        cy="32"
        r="22"
        fill="none"
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray="10.4 12.64"
        transform="rotate(-13.5 32 32)"
      />
      <circle className="ovi-mark-dot" cx="32" cy="32" r="7.5" />
    </svg>
  );
}

/** Sidebar and auth-header brand: Care ring mark, lower-case wordmark and descriptor. */
export function Brand() {
  return (
    <div className="brand">
      {/* Decorative: the name is in the text next to it. */}
      <OviMark className="brand-logo" />
      <div>
        <strong>ovi</strong>
        <small>CARE COORDINATION</small>
      </div>
    </div>
  );
}

/** The Care ring with its six arcs turning around the still centre dot. */
export function Loader({ label }: { label: string }) {
  return (
    <div className="ovi-loader" role="status" aria-live="polite">
      <svg className="ovi-loader-mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <g className="ovi-loader-ring">
          <circle
            cx="32"
            cy="32"
            r="22"
            className="ovi-mark-ring"
            fill="none"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray="10.4 12.64"
            transform="rotate(-13.5 32 32)"
          />
        </g>
        <circle className="ovi-mark-dot" cx="32" cy="32" r="7.5" />
      </svg>
      <p className="ovi-loader-label">{label}</p>
    </div>
  );
}
