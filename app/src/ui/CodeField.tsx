// A one-time code typed into one input that is drawn as a row of boxes, one per digit. It
// stays a single input so that the phone's "code from Messages" suggestion, a paste and a
// screen reader all treat it as one value. The caller cleans what was typed (spaces and dashes
// in a pasted code), so no length limit is set here: a limit would cut a pasted "123 456".
import { useState, type InputHTMLAttributes } from 'react';

export function CodeField({
  digits,
  value,
  ...input
}: Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'inputMode' | 'autoComplete' | 'pattern' | 'className' | 'value' | 'onSelect'
> & {
  value: string;
  /** How many digits the code has; the boxes in styles.css are drawn for six. */
  digits: number;
}) {
  // After the last digit there is no box left for the caret, so it is hidden there. It shows
  // again when the person moves back to correct a digit.
  const [atEnd, setAtEnd] = useState(true);
  return (
    <span className="code-boxes">
      <input
        {...input}
        value={value}
        onSelect={(e) => setAtEnd(e.currentTarget.selectionStart === e.currentTarget.value.length)}
        className={'code-field' + (atEnd && value.length >= digits ? ' code-complete' : '')}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern={'[0-9]{' + digits + '}'}
        title={'Enter the ' + digits + '-digit code'}
      />
    </span>
  );
}
