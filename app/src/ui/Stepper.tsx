// Where a person is in a short run of steps: a numbered dot and a name per step. Steps already
// done show a tick. It only shows progress; moving between steps is the screen's own buttons.
import { Icon } from './Icon';

export function Stepper({
  label,
  steps,
  current,
}: {
  /** What the steps are for, as a screen reader names the list ("Authenticator setup"). */
  label: string;
  steps: string[];
  /** The step in hand, counted from 0. */
  current: number;
}) {
  return (
    <ol className="stepper" aria-label={label}>
      {steps.map((name, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'todo';
        return (
          <li
            key={name}
            className={'stepper-step stepper-' + state}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="stepper-dot" aria-hidden="true">
              {state === 'done' ? <Icon name="check" size={14} /> : index + 1}
            </span>
            <span className="stepper-name">
              <span className="visually-hidden">
                {'Step ' + (index + 1) + ' of ' + steps.length + ': '}
              </span>
              {name}
              {state === 'done' && <span className="visually-hidden"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
