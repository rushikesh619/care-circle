// A one-time code typed into one input that is drawn as a row of boxes, one per digit. It
// stays a single input so that the phone's "code from Messages" suggestion, a paste and a
// screen reader all treat it as one value. The caller cleans what was typed (spaces and dashes
// in a pasted code), so no length limit is set here: a limit would cut a pasted "123 456".
import type { InputHTMLAttributes } from 'react';

export function CodeField({
  digits,
  ...input
}: Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'inputMode' | 'autoComplete' | 'pattern' | 'className'
> & {
  /** How many digits the code has; the boxes in styles.css are drawn for six. */
  digits: number;
}) {
  return (
    <input
      {...input}
      className="code-field"
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern={'[0-9]{' + digits + '}'}
      title={'Enter the ' + digits + '-digit code'}
    />
  );
}
