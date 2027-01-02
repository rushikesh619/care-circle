// Settings → Privacy and data: whether this device keeps a copy of the emergency details.
import { useState, type ChangeEvent } from 'react';
import { safeHandler } from './safe-handler';

type Props = {
  enabled: boolean;
  /** How many care circles have a copy on this device now. */
  saved: number;
  disabled: boolean;
  /** Resolves false when the browser would not keep the choice. */
  onChange: (on: boolean) => Promise<boolean>;
  onError: (message: string) => void;
};

export function DeviceCardSetting(p: Props) {
  const [status, setStatus] = useState('');
  async function change(on: boolean) {
    setStatus('');
    const kept = await p.onChange(on);
    if (!kept) return setStatus('This browser would not keep the choice. Nothing was changed.');
    setStatus(
      on
        ? 'Switched on. A copy is saved the next time a care circle’s records load.'
        : 'Switched off. The emergency details kept on this device were erased.',
    );
  }
  return (
    <article className="card">
      <h2>Emergency details on this device</h2>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={p.enabled}
          disabled={p.disabled}
          onChange={safeHandler<ChangeEvent<HTMLInputElement>>(p.onError, (e) =>
            change(e.target.checked),
          )}
        />
        Keep emergency details on this device
      </label>
      <p className="muted">
        While this is on, this device keeps a copy of each care circle’s emergency details:
        contacts, blood group, allergies, conditions, current medicines, hospital and insurance. The
        SOS button then works with no signal, even if the device has been offline for days.
      </p>
      <p className="muted">
        Anyone holding this device unlocked can open that copy without signing in. It is erased when
        you sign out, when your session is ended by the server, when you leave a care circle and
        when you switch this off. Use it only on a device you keep locked.
      </p>
      <p className="muted">
        {p.enabled
          ? p.saved === 1
            ? 'Saved now: 1 care circle.'
            : 'Saved now: ' + p.saved + ' care circles.'
          : 'Nothing is kept on this device.'}
      </p>
      <p role="status">{status}</p>
    </article>
  );
}
