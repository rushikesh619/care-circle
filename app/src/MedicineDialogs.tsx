// The two questions a medicine's actions ask: why it is being stopped, and, for an as-needed
// medicine, whether the dose being recorded was really taken. They replace browser pop-ups and
// send the same requests.
import { useState } from 'react';
import type { Medication } from './api-types';
import { FormDialog } from './ui/FormDialog';

type Common = {
  medicine: Medication;
  disabled: boolean;
  onError: (message: string) => void;
  close: () => void;
};

export function StopMedicineDialog({
  medicine,
  disabled,
  onError,
  stop,
  close,
}: Common & {
  /** Sends the stop with its reason; resolves true once the server confirmed it. */
  stop: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState('');
  function send() {
    if (!reason.trim()) {
      onError('Give the reason this medicine is being stopped.');
      return Promise.resolve(false);
    }
    return stop(reason.trim());
  }
  return (
    <FormDialog
      heading="Stop medicine"
      dirty={!!reason}
      close={close}
      send={send}
      confirmLabel="Confirm stop"
      danger
      disabled={disabled}
      onError={onError}
    >
      <p className="dialog-subject">
        <strong>{medicine.name}</strong>
        <span> · {medicine.dosage}</span>
      </p>
      <p className="muted">
        No further doses are scheduled once it is stopped. Doses already recorded stay in the
        history. If it is prescribed again later, add it as a new medicine.
      </p>
      <label>
        Reason for stopping
        <textarea
          required
          maxLength={500}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

export function AsNeededDialog({
  medicine,
  disabled,
  onError,
  record,
  close,
}: Common & {
  /** Sends the record of a dose taken now; resolves true once the server confirmed it. */
  record: () => Promise<boolean>;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const gap = medicine.frequencyType === 'PRN' ? medicine.minIntervalHours : null;
  function send() {
    if (!acknowledged) {
      onError('Tick the box to confirm this is only a record of a dose already taken.');
      return Promise.resolve(false);
    }
    return record();
  }
  return (
    <FormDialog
      heading="Record an as-needed dose"
      dirty={acknowledged}
      close={close}
      send={send}
      confirmLabel="Confirm dose taken"
      disabled={disabled}
      onError={onError}
    >
      <p className="dialog-subject">
        <strong>{medicine.name}</strong>
        <span> · {medicine.dosage}</span>
      </p>
      <p className="dialog-notice">
        Record only a dose that has already been taken. This is not permission to give another dose.
      </p>
      <label className="inline-check">
        <input
          type="checkbox"
          required
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
        />
        {gap === null
          ? 'I understand this is only a record, not a safety check.'
          : 'A recorded gap of ' +
            (gap === 1 ? '1 hour' : gap + ' hours') +
            ' between doses may apply. I understand this is only a record, not a safety check.'}
      </label>
    </FormDialog>
  );
}
