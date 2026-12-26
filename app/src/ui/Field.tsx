// A labelled control with its hint and its problem underneath. Both are tied to the control, so
// a screen reader reads them with it, and a problem is announced when it appears.
import { useId, type ReactNode } from 'react';

/** What the control needs so that the label, the hint and the problem belong to it. */
export type FieldControl = {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
};

export function Field({
  label,
  hint,
  problem,
  children,
}: {
  label: string;
  /** A rule or a tip that is always shown. */
  hint?: string | undefined;
  /** What is wrong with the value; shown under the hint and announced when it appears. */
  problem?: string | undefined;
  /** Renders the control: spread the given attributes onto the input itself. */
  children: (control: FieldControl) => ReactNode;
}) {
  const id = useId(),
    hintId = hint ? id + '-hint' : undefined,
    problemId = problem ? id + '-problem' : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {children({
          id,
          'aria-describedby': [hintId, problemId].filter(Boolean).join(' ') || undefined,
          'aria-invalid': problem ? true : undefined,
        })}
      </label>
      {hint && (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {problem && (
        <p className="field-problem" id={problemId} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
