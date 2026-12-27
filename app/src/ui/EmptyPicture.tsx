// The drawings on empty pages (UI/UX step 24; style approved by the owner, 27 Dec 2026): a
// simple line drawing on the Care ring, in the brand's teal and ink. They are decoration: the
// title under each says what the page means. Colours come from classes (styles.css), so that
// another colour scheme can redraw them without touching this file.
import type { ReactNode } from 'react';

/** What an empty page is about. */
export type PictureName =
  | 'handovers'
  | 'medicines'
  | 'doses'
  | 'documents'
  | 'timeline'
  | 'team'
  | 'invitations'
  | 'no-match'
  | 'failed';

export const pictureNames: readonly PictureName[] = [
  'handovers',
  'medicines',
  'doses',
  'documents',
  'timeline',
  'team',
  'invitations',
  'no-match',
  'failed',
];

// Shared pieces: an outlined shape filled with paper, an ink line, a teal accent.
const ink = { className: 'pic-ink', strokeWidth: 3.5 };
const faint = { className: 'pic-ink pic-faint', strokeWidth: 3.5 };

const drawings: Record<PictureName, ReactNode> = {
  handovers: (
    <>
      <rect {...ink} className="pic-ink pic-paper" x="56" y="34" width="48" height="62" rx="7" />
      <rect {...ink} className="pic-ink pic-accent" x="69" y="27" width="22" height="13" rx="5" />
      <path className="pic-accent-line" strokeWidth="3.5" d="M65 56l4.5 4.5L77 53" />
      <path {...ink} d="M83 57h13" />
      <circle {...ink} strokeWidth="3" cx="70" cy="74" r="4.5" />
      <path {...ink} d="M83 74h13" />
      <path {...faint} d="M65 87h31" />
    </>
  ),
  medicines: (
    <>
      <g transform="rotate(-38 76 62)">
        <rect {...ink} className="pic-ink pic-paper" x="46" y="48" width="60" height="28" rx="14" />
        <path {...ink} d="M76 48v28" />
        <path
          {...ink}
          className="pic-ink pic-accent"
          d="M46 62a14 14 0 0 1 14-14h16v28H60a14 14 0 0 1-14-14z"
        />
        <path {...faint} strokeWidth="3" d="M86 56h8" />
      </g>
      <circle {...ink} className="pic-ink pic-paper" cx="104" cy="86" r="12" />
      <path {...ink} strokeWidth="3" d="M96 86h16" />
    </>
  ),
  doses: (
    <>
      <rect {...ink} className="pic-ink pic-paper" x="50" y="34" width="60" height="58" rx="8" />
      <path
        {...ink}
        className="pic-ink pic-accent"
        d="M50 42a8 8 0 0 1 8-8h44a8 8 0 0 1 8 8v8H50z"
      />
      <path {...ink} d="M64 28v12M96 28v12" />
      <circle className="pic-dot" cx="64" cy="64" r="4" />
      <circle className="pic-dot" cx="80" cy="64" r="4" />
      <circle className="pic-dot pic-dot-faint" cx="96" cy="64" r="4" />
      <circle className="pic-dot pic-dot-faint" cx="64" cy="79" r="4" />
      <circle className="pic-dot pic-dot-faint" cx="80" cy="79" r="4" />
    </>
  ),
  documents: (
    <>
      <path
        {...ink}
        className="pic-ink pic-paper"
        d="M58 30h30l16 16v50a6 6 0 0 1-6 6H58a6 6 0 0 1-6-6V36a6 6 0 0 1 6-6z"
      />
      <path {...ink} d="M88 30v12a4 4 0 0 0 4 4h12" />
      <path {...faint} d="M62 58h28M62 69h20" />
      <rect {...ink} className="pic-ink pic-accent" x="84" y="78" width="30" height="24" rx="6" />
      <path {...ink} d="M91 78v-6a8 8 0 0 1 16 0v6" />
      <circle className="pic-hole" cx="99" cy="90" r="3" />
    </>
  ),
  timeline: (
    <>
      <circle {...ink} className="pic-ink pic-paper" cx="80" cy="64" r="30" />
      <path {...ink} d="M80 46v18l11 8" />
      <circle className="pic-accent-fill" cx="80" cy="64" r="4" />
      <path className="pic-accent-line" strokeWidth="3.5" d="M108 38l6-6M52 38l-6-6" />
      <path {...faint} d="M80 38v-4M80 94v-4M54 64h-4M110 64h-4" />
    </>
  ),
  team: (
    <>
      <circle {...ink} className="pic-ink pic-paper" cx="66" cy="54" r="11" />
      <path {...ink} className="pic-ink pic-paper" d="M46 92a20 20 0 0 1 40 0z" />
      <circle {...ink} className="pic-ink pic-accent" cx="96" cy="58" r="9" />
      <path {...ink} className="pic-ink pic-accent" d="M82 92a17 17 0 0 1 32 0z" />
    </>
  ),
  invitations: (
    <>
      <rect {...ink} className="pic-ink pic-paper" x="46" y="40" width="68" height="48" rx="7" />
      <path {...ink} d="M48 44l32 24 32-24" />
      <circle {...ink} className="pic-ink pic-accent" cx="110" cy="40" r="11" />
      <path className="pic-hole-line" strokeWidth="3" d="M110 35v10M105 40h10" />
    </>
  ),
  'no-match': (
    <>
      <circle {...ink} className="pic-ink pic-paper" cx="74" cy="58" r="22" />
      <path {...ink} strokeWidth="6" d="M90 74l18 18" />
      <path {...faint} d="M64 58h20" />
      <path className="pic-accent-line" strokeWidth="3.5" d="M66 50l16 16M82 50L66 66" />
    </>
  ),
  failed: (
    <>
      <path
        {...ink}
        className="pic-ink pic-paper"
        d="M56 86a16 16 0 0 1-2-31.9A22 22 0 0 1 96 50a18 18 0 0 1 8 36z"
      />
      <path className="pic-warn-line" strokeWidth="4" d="M80 58v12" />
      <circle className="pic-warn-fill" cx="80" cy="78" r="2.6" />
    </>
  ),
};

/** The drawing for an empty page, on the Care ring. Decorative: hidden from screen readers. */
export function EmptyPicture({ name }: { name: PictureName }) {
  return (
    <svg
      className={'empty-picture' + (name === 'failed' ? ' empty-picture-failed' : '')}
      viewBox="0 0 160 128"
      width="160"
      height="128"
      aria-hidden="true"
      focusable="false"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-picture={name}
    >
      <circle className="pic-disc" cx="80" cy="64" r="46" />
      <circle
        className="pic-ring"
        cx="80"
        cy="64"
        r="54"
        strokeWidth="4"
        strokeDasharray="25.5 31.05"
        transform="rotate(-13.5 80 64)"
      />
      {drawings[name]}
    </svg>
  );
}
