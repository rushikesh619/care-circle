// The first people to call, each with one button for their default number (UI/UX step 21). Used
// by the emergency card on Today and by "Call family" on My day. Call buttons exist only in the
// real flow; the synthetic flow shows numbers as text, so nobody rings 112 from a test screen.
import { dialLinksEnabled } from './app-mode.mts';
import { useDataMode } from './app-mode-store';
import type { FirstCall } from './emergency-rules.mts';
import { Icon } from './ui/Icon';

export function CallList({
  calls,
  labelledBy,
}: {
  calls: readonly FirstCall[];
  labelledBy: string;
}) {
  const dial = dialLinksEnabled(useDataMode() ?? 'synthetic');
  return (
    <ul className="emergency-calls" aria-labelledby={labelledBy}>
      {calls.map((entry) => (
        <li key={entry.key}>
          <div className="emergency-call-who">
            <strong>{entry.name}</strong>
            <small>{entry.notes ? entry.kind + ' · ' + entry.notes : entry.kind}</small>
            {entry.moreNumbers > 0 && (
              <small>
                {entry.moreNumbers === 1
                  ? '1 more number in the emergency view'
                  : entry.moreNumbers + ' more numbers in the emergency view'}
              </small>
            )}
          </div>
          <div className="emergency-call-numbers">
            {dial && entry.number.href ? (
              <a
                className="call-button"
                href={entry.number.href}
                aria-label={'Call ' + entry.name + ' on ' + entry.number.display}
              >
                <Icon name="phone" size={18} />
                {entry.number.display}
              </a>
            ) : (
              <span className="call-text">{entry.number.display}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
