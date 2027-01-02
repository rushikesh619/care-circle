// One recorded medicine: what it is, how much, when, and who prescribed it. A stopped medicine
// stays in the list, set apart and labelled.
import { useId } from 'react';
import type { Medication } from './api-types';
import { readResponse } from './api-response';
import { manager, title, type CareProps } from './care-common';
import { scheduleText } from './medication-rules.mts';
import { safeHandler } from './safe-handler';
import { formatClock } from './time-12h.mts';
import { downloadDocument } from './document-download';

export type MedicineAction = 'edit' | 'stop' | 'asNeeded';

export function MedicineCard({
  p,
  m,
  settling,
  onAction,
}: {
  p: CareProps;
  m: Medication;
  /** An action was just confirmed and the refreshed medicine has not arrived. */
  settling: boolean;
  onAction: (action: MedicineAction) => void;
}) {
  const headingId = useId();
  const disabled = p.disabled || settling;
  async function download() {
    try {
      const d = await readResponse(
        p.request,
        'Document',
        '/documents/' + m.linkedPrescriptionDocId,
      );
      await downloadDocument(p.request, d);
    } catch (e) {
      p.onError(e instanceof Error ? title(e.message) : 'Download failed');
    }
  }
  return (
    <article
      className={'card medicine-card' + (m.isActive ? '' : ' medicine-stopped')}
      aria-labelledby={headingId}
    >
      <div className="medicine-head">
        <div className="medicine-title">
          <h3 id={headingId}>{m.name}</h3>
          <p className="medicine-dose">{m.dosage}</p>
        </div>
        <span className={'status tone-' + (m.isActive ? 'success' : 'neutral')}>
          {m.isActive ? 'Active' : 'Stopped'}
        </span>
      </div>
      {m.frequencyType === 'FIXED_TIMES' ? (
        <ul className="time-chips" aria-label={'Times, ' + m.timezone + ' time'}>
          {m.fixedTimes.map((t) => (
            <li key={t}>{formatClock(t)}</li>
          ))}
        </ul>
      ) : (
        <p className="medicine-schedule">{scheduleText(m)}</p>
      )}
      <p className="medicine-instructions">{m.instructions}</p>
      <p className="medicine-source">
        Prescribed by: {m.source} · Revision {m.scheduleVersion}
        {m.frequencyType === 'FIXED_TIMES' && ' · ' + m.timezone + ' time'}
      </p>
      {settling && (
        <p className="muted" role="status">
          Saved. Updating this medicine…
        </p>
      )}
      <div className="actions medicine-actions">
        {m.isActive && m.frequencyType === 'PRN' && (
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => onAction('asNeeded')}
          >
            Record a dose taken
          </button>
        )}
        {m.linkedPrescriptionDocId && (
          <button type="button" disabled={p.disabled} onClick={safeHandler(p.onError, download)}>
            Download prescription
          </button>
        )}
        {manager(p) && m.isActive && (
          <>
            <button type="button" disabled={disabled} onClick={() => onAction('edit')}>
              Edit medicine
            </button>
            <button
              type="button"
              className="danger-outline"
              disabled={disabled}
              onClick={() => onAction('stop')}
            >
              Stop medicine
            </button>
          </>
        )}
      </div>
    </article>
  );
}
