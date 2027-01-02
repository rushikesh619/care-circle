// Settings → Appearance: light or dark colours, kept on this device.
import { useId, useState } from 'react';
import { chooseTheme, useTheme } from './theme';
import { themeChoices, themeHint } from './theme-rules.mts';

export function ThemeSetting({ disabled }: { disabled: boolean }) {
  const { choice, theme } = useTheme();
  const [problem, setProblem] = useState('');
  const name = useId();
  return (
    <article className="card">
      <h2>Colours</h2>
      <fieldset className="theme-choice" disabled={disabled}>
        <legend>Colours on this device</legend>
        <div className="segmented segmented-fit">
          {themeChoices.map((c) => (
            <label key={c.value} className={choice === c.value ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name={name}
                value={c.value}
                checked={choice === c.value}
                aria-describedby={name + '-hint'}
                onChange={() =>
                  setProblem(
                    chooseTheme(c.value)
                      ? ''
                      : 'This browser would not keep the choice. It applies until this page is closed.',
                  )
                }
              />
              {c.label}
            </label>
          ))}
        </div>
        <p className="segmented-hint muted" id={name + '-hint'}>
          {themeHint(choice, theme)}
        </p>
      </fieldset>
      <p className="muted">
        Kept on this device only. Your other phones and computers keep their own choice. Emergency
        buttons stay red and every status keeps its word in both.
      </p>
      <p role="status">{problem}</p>
    </article>
  );
}
