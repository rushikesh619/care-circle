// Emergency view: everything someone needs at the bedside or at a hospital desk, on one
// full-screen page opened by the SOS button. It only reads details it is handed (the records
// already on screen, or the copy kept on this device), so it opens instantly, works offline and
// leaves whatever page was open untouched behind it.
import { useState } from 'react';
import { dialLinksEnabled } from './app-mode.mts';
import { useDataMode, useWording } from './app-mode-store';
import { formatSynced, type EmergencyDetails } from './emergency-card-rules.mts';
import {
  EMERGENCY_NUMBER,
  callList,
  emergencyRows,
  missingDetails,
  missingSummary,
  shareText,
  telHref,
} from './emergency-rules.mts';
import { isAppleDevice, placeLink } from './map-links.mts';
import { formatPhone } from './phone-rules.mts';
import { safeHandler } from './safe-handler';
import { todayIn, type SosRow } from './sos-rules.mts';
import { Dialog, useConfirm } from './ui/Dialog';
import { Icon } from './ui/Icon';

/** Where the details come from: the server just now, the last copy in this tab, or the device. */
export type EmergencySource = 'live' | 'offline' | 'device';
type Props = {
  details: EmergencyDetails;
  source: EmergencySource;
  /** Whether this person may edit the profile now (an admin or family member, online). */
  canEdit: boolean;
  onClose: () => void;
  /** Closes the view and opens the profile editor. */
  onAddDetails: () => void;
};
const sourceLabel: Record<EmergencySource, string> = {
  live: 'Last updated ',
  offline: 'Offline · last synced ',
  device: 'Saved on this device · last synced ',
};

/** A value tile; a list row shows one entry per line. */
function Tile({ row, large }: { row: SosRow; large?: boolean }) {
  return (
    <div
      className={
        'emergency-tile' + (large ? ' emergency-tile-large' : '') + (row.known ? '' : ' unknown')
      }
    >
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

export function EmergencyView(p: Props) {
  const copy = useWording(),
    dial = dialLinksEnabled(useDataMode() ?? 'synthetic');
  const [status, setStatus] = useState('');
  const { confirm, dialog } = useConfirm();
  const g = p.details.group,
    synced = formatSynced(p.details.syncedAt, g.timezone),
    today = todayIn(g.timezone),
    rows = emergencyRows(g, today),
    calls = callList(g.emergencyContacts),
    medicines = p.details.medicines,
    missing = missingDetails(g, today),
    hospital = (g.preferredHospital ?? '').trim(),
    spot = g.preferredHospitalPlace,
    // To the hospital's pin when it has one, otherwise to its name and address.
    directions = hospital
      ? (placeLink(
          {
            facilityName: hospital,
            ...(spot?.address ? { address: spot.address } : {}),
            ...(spot?.placeId ? { placeId: spot.placeId } : {}),
            ...(spot?.pin ? { pin: spot.pin } : {}),
          },
          isAppleDevice(navigator.userAgent),
        )?.href ?? null)
      : null,
    policy = (g.insurance?.policyNumber ?? '').trim(),
    tpa = g.insurance?.tpaPhone ?? '',
    tpaHref = dial ? telHref(tpa) : null;

  async function copyText(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(done);
    } catch {
      setStatus('Copying is not available on this device.');
    }
  }
  async function share() {
    setStatus('');
    const agreed = await confirm({
      title: 'Share emergency details?',
      message:
        'This hands ' +
        g.recipient.name +
        '’s health details, medicines and contact numbers to the app or person you choose next. ' +
        'They cannot be taken back once sent.',
      confirmLabel: 'Choose where to share',
    });
    if (!agreed) return;
    const text = shareText({
      name: g.recipient.name,
      group: g,
      medicines,
      today,
      updated: synced,
    });
    if (typeof navigator.share !== 'function')
      return copyText(text, 'Copied. Paste the details into a message.');
    try {
      await navigator.share({ title: 'Emergency details: ' + g.recipient.name, text });
    } catch (e) {
      // Closing the share sheet without choosing is not a failure.
      const cancelled = e instanceof DOMException && e.name === 'AbortError';
      if (!cancelled)
        await copyText(text, 'Sharing was not available, so the details were copied instead.');
    }
  }

  return (
    <Dialog title="Emergency" variant="fullscreen" className="emergency" onClose={p.onClose}>
      {dialog}
      <div className="emergency-content">
        <p className="emergency-who">
          <strong>{g.recipient.name}</strong>
          {rows['Date of birth'].known && <span>{rows['Date of birth'].value}</span>}
        </p>
        <p className="muted">
          {sourceLabel[p.source]}
          {synced}
        </p>
        {p.source === 'device' && (
          <p className="emergency-saved-note" role="note">
            This is the copy kept on this device. Anything changed since then is not shown.
          </p>
        )}

        <section aria-labelledby="emergency-call">
          <h3 id="emergency-call">Call for help</h3>
          {dial && (
            <a className="call-emergency" href={'tel:' + EMERGENCY_NUMBER}>
              <Icon name="phone" size={24} />
              <span>
                Call {EMERGENCY_NUMBER}
                <small>Emergency services</small>
              </span>
            </a>
          )}
          <p className="muted">{copy.emergencyCallNote}</p>
          {calls.length ? (
            <ul className="emergency-calls">
              {calls.map((entry) => (
                <li key={entry.key}>
                  <div className="emergency-call-who">
                    <strong>{entry.name}</strong>
                    <small>{entry.notes ? entry.kind + ' · ' + entry.notes : entry.kind}</small>
                  </div>
                  <div className="emergency-call-numbers">
                    {entry.numbers.map((number) =>
                      dial && number.href ? (
                        <a
                          key={number.display}
                          className="call-button"
                          href={number.href}
                          aria-label={'Call ' + entry.name + ' on ' + number.display}
                        >
                          <Icon name="phone" size={18} />
                          {number.display}
                        </a>
                      ) : (
                        <span key={number.display} className="call-text">
                          {number.display}
                        </span>
                      ),
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>No emergency contacts are recorded.</p>
          )}
        </section>

        <section aria-labelledby="emergency-health">
          <h3 id="emergency-health">Critical health details</h3>
          <div className="emergency-tiles">
            <Tile row={rows['Blood group']} large />
            <Tile row={rows['Allergies']} />
            <Tile row={rows['Conditions']} />
          </div>
        </section>

        <section aria-labelledby="emergency-medicines">
          <h3 id="emergency-medicines">Current medicines</h3>
          {medicines.length ? (
            <ul className="emergency-medicines">
              {medicines.map((m, i) => (
                <li key={i}>
                  <strong>{m.name}</strong>
                  <span>{[m.dosage, m.instructions].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No current medicines are recorded.</p>
          )}
        </section>

        <section aria-labelledby="emergency-hospital">
          <h3 id="emergency-hospital">Hospital and insurance</h3>
          <div className="emergency-tiles">
            <div className={'emergency-tile' + (hospital ? '' : ' unknown')}>
              <small>Preferred hospital</small>
              <strong>{rows['Preferred hospital'].value}</strong>
              {hospital && spot?.address && <span>{spot.address}</span>}
              {directions && (
                <a
                  className="link-action"
                  href={directions}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={'Directions to ' + hospital + ' (opens your maps app)'}
                >
                  <Icon name="pin" size={18} />
                  Directions
                </a>
              )}
            </div>
            <div className={'emergency-tile' + (rows['Insurance'].known ? '' : ' unknown')}>
              <small>Insurance</small>
              {rows['Insurance'].known ? (
                <>
                  {g.insurance?.provider && <strong>{g.insurance.provider}</strong>}
                  {policy && <span>Policy {policy}</span>}
                  {tpa && <span>TPA helpline {formatPhone(tpa)}</span>}
                  <div className="emergency-tile-actions">
                    {policy && (
                      <button
                        type="button"
                        className="link-action"
                        onClick={safeHandler(setStatus, () =>
                          copyText(policy, 'Policy number copied.'),
                        )}
                      >
                        <Icon name="copy" size={18} />
                        Copy policy number
                      </button>
                    )}
                    {tpaHref && (
                      <a
                        className="link-action"
                        href={tpaHref}
                        aria-label={'Call the TPA helpline on ' + formatPhone(tpa)}
                      >
                        <Icon name="phone" size={18} />
                        Call TPA helpline
                      </a>
                    )}
                  </div>
                </>
              ) : (
                <strong>{rows['Insurance'].value}</strong>
              )}
            </div>
          </div>
        </section>

        <section aria-labelledby="emergency-about">
          <h3 id="emergency-about">About {g.recipient.name}</h3>
          <div className="emergency-tiles">
            <Tile row={rows['Date of birth']} />
            <Tile row={rows['Gender']} />
          </div>
        </section>

        {missing.length > 0 && (
          <div className="emergency-missing" role="note">
            <p>
              <strong>{missingSummary(missing.length)}:</strong> {missing.join(', ')}.
            </p>
            {p.canEdit && (
              <button type="button" onClick={p.onAddDetails}>
                Add now
              </button>
            )}
          </div>
        )}

        <div className="actions emergency-actions">
          <button type="button" onClick={safeHandler(setStatus, share)}>
            <Icon name="share" size={18} />
            Share emergency details
          </button>
        </div>
        <p className="emergency-status" role="status">
          {status}
        </p>
        <p className="muted">{copy.emergencyDisclaimer}</p>
      </div>
    </Dialog>
  );
}
