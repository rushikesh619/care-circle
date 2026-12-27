// The emergency card on the Today page (UI/UX step 21): what a helper asks first, the first
// two people to call, and the way to everything else. The full details, every contact and
// every number are in the Emergency view, which this card and the SOS button both open.
import { useId } from 'react';
import { dialLinksEnabled } from './app-mode.mts';
import { useDataMode, useWording } from './app-mode-store';
import { emergencyRows, firstToCall, missingDetails, missingSummary } from './emergency-rules.mts';
import type { SosGroup, SosRow } from './sos-rules.mts';
import { Icon } from './ui/Icon';

/** The three facts the card shows; the other details are in the Emergency view. */
const facts = ['Blood group', 'Allergies', 'Conditions'] as const;

function Fact({ row }: { row: SosRow }) {
  return (
    <div className={row.known ? undefined : 'unknown'}>
      <small>{row.label}</small>
      {row.entries ? (
        <ul className="sos-entries">
          {row.entries.map((entry, i) => (
            <li key={i}>
              <strong>{entry.name}</strong>
              {entry.details && (
                <span>
                  {row.label === 'Allergies' ? 'Reaction: ' : ''}
                  {entry.details}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <strong>{row.value}</strong>
      )}
    </div>
  );
}

export function EmergencySummary({
  group,
  today,
  consent,
  canEdit,
  onOpen,
  onEdit,
}: {
  group: SosGroup & { recipient: { name: string } };
  /** Today's date on the care circle's clock, for the age. */
  today: string;
  /** The line saying who recorded consent; empty when there is none to show. */
  consent: string;
  /** Whether this person may edit the profile now (an admin or family member, online). */
  canEdit: boolean;
  /** Opens the Emergency view. */
  onOpen: () => void;
  /** Opens the profile and contact editor under the card. */
  onEdit: () => void;
}) {
  const ids = useId();
  const copy = useWording(),
    dial = dialLinksEnabled(useDataMode() ?? 'synthetic');
  const rows = emergencyRows(group, today),
    born = rows['Date of birth'],
    calls = firstToCall(group.emergencyContacts),
    missing = missingDetails(group, today);
  return (
    <article className="card sos" aria-labelledby={ids + 'name'}>
      <small>EMERGENCY / SOS</small>
      <div className="section-head">
        <div>
          <h2 id={ids + 'name'}>{group.recipient.name}</h2>
          {born?.known && <p className="muted sos-born">{born.value}</p>}
        </div>
        <button type="button" className="with-icon" onClick={onOpen}>
          <Icon name="alert" size={18} />
          Open emergency view
        </button>
      </div>
      <div className="details sos-facts">
        {facts.map((label) => {
          const row = rows[label];
          return row ? <Fact key={label} row={row} /> : null;
        })}
      </div>
      <h3 id={ids + 'calls'}>First to call</h3>
      {calls.first.length ? (
        <ul className="emergency-calls" aria-labelledby={ids + 'calls'}>
          {calls.first.map((entry) => (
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
      ) : (
        <p>No emergency contacts are saved.</p>
      )}
      {calls.total > calls.first.length && (
        <p className="sos-more">
          <button type="button" className="link-button" onClick={onOpen}>
            See all {calls.total} contacts
          </button>
        </p>
      )}
      {missing.length > 0 && (
        <p className="sos-missing">
          <span>
            {missingSummary(missing.length)}: {missing.join(', ')}.
          </span>
          {canEdit && (
            <button type="button" className="link-button" onClick={onEdit}>
              Add missing details
            </button>
          )}
        </p>
      )}
      <p className="muted">{copy.emergencyDisclaimer}</p>
      {consent ? <p className="muted">{consent}</p> : null}
    </article>
  );
}
