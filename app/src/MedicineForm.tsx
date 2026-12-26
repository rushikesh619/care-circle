// Adding or changing a medicine, in a panel beside the list: what it is first, then when it is
// taken. Times are chosen as chips instead of typed as a comma-separated list. It sends the same
// request the inline form always sent.
import { useId, useState, type FormEvent } from 'react';
import type { Medication } from './api-types';
import { pageReader, type RequestBody } from './api-response';
import { useWording } from './app-mode-store';
import { PageMore, dateInput, instant, usePage, type CareProps } from './care-common';
import { dayBounds, localDay } from './date-limits.mts';
import { DateTime12 } from './DateTime12';
import {
  addTime,
  clockFromParts,
  frequencyLabels,
  medicineErrors,
  parseFrequency,
  removeTime,
  timePresets,
  type Frequency,
  type MedicineErrors,
} from './medication-rules.mts';
import { safeHandler } from './safe-handler';
import { formatClock, minuteChoices } from './time-12h.mts';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { useDiscardGuard } from './ui/use-discard-guard';

type Props = {
  p: CareProps;
  /** The medicine being changed; absent when adding one. */
  medicine?: Medication;
  /** Sends the request; resolves true once the server confirmed it. */
  save: (body: RequestBody) => Promise<boolean>;
  close: () => void;
};

const hoursOf = (m?: Medication) =>
  m?.frequencyType === 'INTERVAL_HOURS'
    ? m.intervalHours
    : m?.frequencyType === 'PRN'
      ? m.minIntervalHours
      : 8;

export function MedicineForm({ p, medicine: m, save, close }: Props) {
  const copy = useWording();
  const ids = useId();
  const [name, setName] = useState(m?.name || ''),
    [dosage, setDosage] = useState(m?.dosage || ''),
    [instructions, setInstructions] = useState(m?.instructions || ''),
    [source, setSource] = useState(m?.source || ''),
    [prescription, setPrescription] = useState(m?.linkedPrescriptionDocId || ''),
    [frequency, setFrequency] = useState<Frequency>(m?.frequencyType || 'FIXED_TIMES'),
    [times, setTimes] = useState<string[]>(
      m?.frequencyType === 'FIXED_TIMES' ? [...m.fixedTimes].sort() : [],
    ),
    [hours, setHours] = useState<number>(hoursOf(m)),
    // A new medicine starts now unless another start is chosen.
    [start, setStart] = useState(() => dateInput(m ? m.startAt : new Date())),
    [end, setEnd] = useState(dateInput(m?.endAt)),
    today = localDay(new Date()),
    // The time being put together under "Another time".
    [hour, setHour] = useState(8),
    [minute, setMinute] = useState(0),
    [period, setPeriod] = useState<'AM' | 'PM'>('AM'),
    [errors, setErrors] = useState<MedicineErrors>({}),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false);
  const { requestClose, question } = useDiscardGuard(dirty, close);
  const prescriptions = usePage(
    p,
    '/groups/' + p.group.id + '/documents?category=PRESCRIPTION',
    pageReader('DocumentPage'),
    // Background sync must not reload the picker while the form is open.
    false,
  );
  const prescriptionChoices = [
    ...new Map(
      [
        ...(prescription ? [{ id: prescription, title: 'Existing linked prescription' }] : []),
        ...prescriptions.items,
      ].map((d) => [d.id, d]),
    ).values(),
  ];
  /** A field setter that also marks the form as changed. */
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setDirty(true);
      set(value);
    };
  const describe = (field: keyof MedicineErrors) => (errors[field] ? ids + field : undefined);
  const problem = (field: keyof MedicineErrors) =>
    errors[field] && (
      <span id={ids + field} className="field-error">
        {errors[field]}
      </span>
    );
  const pending = clockFromParts(hour, minute, period);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (p.disabled || saving) return;
    const found = medicineErrors({
      name,
      dosage,
      instructions,
      source,
      frequency,
      times,
      hours,
      start,
      end,
      now: new Date(),
      keptEnd: dateInput(m?.endAt),
    });
    setErrors(found);
    if (Object.keys(found).length) {
      p.onError('Some details need attention before this can be saved.');
      return;
    }
    const body: RequestBody = {
      name: name.trim(),
      dosage: dosage.trim(),
      instructions: instructions.trim(),
      source: source.trim(),
      linkedPrescriptionDocId: prescription || null,
      startAt: instant(start),
      endAt: end ? instant(end) : null,
      frequencyType: frequency,
      ...(frequency === 'FIXED_TIMES'
        ? { fixedTimes: times }
        : frequency === 'INTERVAL_HOURS'
          ? { intervalHours: hours }
          : { minIntervalHours: hours }),
    };
    setSaving(true);
    try {
      if (await save(body)) close();
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={m ? 'Edit medicine' : 'New medicine'}
      variant="drawer"
      size="wide"
      className="medicine-form-dialog"
      errors
      busy={saving}
      onClose={requestClose}
    >
      {question}
      <form
        className="group-form care-form medicine-form"
        // Checked by medicineErrors instead, so every problem is named at its field at once.
        noValidate
        onSubmit={safeHandler(p.onError, submit)}
      >
        <p className="muted">{copy.medicationHint}</p>
        <h3 className="form-heading">The medicine</h3>
        <div className="field">
          <label>
            Medicine name
            <input
              required
              maxLength={200}
              value={name}
              aria-invalid={!!errors.name}
              aria-describedby={describe('name')}
              onChange={(e) => edit(setName)(e.target.value)}
            />
          </label>
          {problem('name')}
        </div>
        <div className="field">
          <label>
            Dose
            <input
              required
              maxLength={200}
              value={dosage}
              aria-invalid={!!errors.dosage}
              aria-describedby={[describe('dosage'), ids + 'dosehint'].filter(Boolean).join(' ')}
              onChange={(e) => edit(setDosage)(e.target.value)}
            />
          </label>
          {problem('dosage')}
          <small id={ids + 'dosehint'} className="field-hint">
            As written on the prescription.
          </small>
        </div>
        <div className="field">
          <label>
            Instructions
            <textarea
              required
              rows={3}
              maxLength={2000}
              value={instructions}
              aria-invalid={!!errors.instructions}
              aria-describedby={describe('instructions')}
              onChange={(e) => edit(setInstructions)(e.target.value)}
            />
          </label>
          {problem('instructions')}
        </div>
        <div className="field">
          <label>
            Prescribed by
            <input
              required
              maxLength={500}
              value={source}
              aria-invalid={!!errors.source}
              aria-describedby={describe('source')}
              onChange={(e) => edit(setSource)(e.target.value)}
            />
          </label>
          {problem('source')}
        </div>
        <label>
          Linked prescription
          <select value={prescription} onChange={(e) => edit(setPrescription)(e.target.value)}>
            <option value="">None</option>
            {prescriptionChoices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
        <PageMore data={prescriptions} disabled={p.disabled || saving} />
        <h3 className="form-heading">When it is taken</h3>
        <fieldset className="segmented">
          <legend>Schedule</legend>
          {Object.entries(frequencyLabels).map(([value, label]) => (
            <label key={value} className={frequency === value ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name={ids + 'frequency'}
                value={value}
                checked={frequency === value}
                onChange={() => edit(setFrequency)(parseFrequency(value))}
              />
              {label}
            </label>
          ))}
        </fieldset>
        {frequency === 'FIXED_TIMES' ? (
          <div
            className={'field time-entry' + (errors.times ? ' time-entry-invalid' : '')}
            role="group"
            aria-labelledby={ids + 'timeslabel'}
            aria-describedby={describe('times')}
          >
            <p id={ids + 'timeslabel'} className="time-entry-label">
              Times each day ({p.group.timezone} time)
            </p>
            {times.length ? (
              <ul className="time-chips" aria-label="Chosen times">
                {times.map((t) => (
                  <li key={t}>
                    {formatClock(t)}
                    <button
                      type="button"
                      className="chip-remove"
                      aria-label={'Remove ' + formatClock(t)}
                      onClick={() => edit(setTimes)(removeTime(times, t))}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No times chosen yet.</p>
            )}
            <div className="time-presets" role="group" aria-label="Common times">
              {timePresets.map((preset) => {
                const chosen = times.includes(preset.time);
                return (
                  <button
                    key={preset.time}
                    type="button"
                    className={chosen ? 'chip-toggle selected' : 'chip-toggle'}
                    aria-pressed={chosen}
                    onClick={() =>
                      edit(setTimes)(
                        chosen ? removeTime(times, preset.time) : addTime(times, preset.time),
                      )
                    }
                  >
                    {preset.label} · {formatClock(preset.time)}
                  </button>
                );
              })}
            </div>
            <fieldset className="time-add">
              <legend>Another time</legend>
              <label>
                Hour
                <select value={hour} onChange={(e) => setHour(Number(e.target.value))}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Minutes
                <select value={minute} onChange={(e) => setMinute(Number(e.target.value))}>
                  {minuteChoices(minute).map((n) => (
                    <option key={n} value={n}>
                      {String(n).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                AM or PM
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value === 'PM' ? 'PM' : 'AM')}
                >
                  <option value="AM">AM</option>
                  <option value="PM">PM</option>
                </select>
              </label>
              <button
                type="button"
                disabled={times.includes(pending)}
                onClick={() => edit(setTimes)(addTime(times, pending))}
              >
                Add time
              </button>
            </fieldset>
            {problem('times')}
          </div>
        ) : (
          <div className="field">
            <label>
              {frequency === 'PRN' ? 'Recorded gap between doses (hours)' : 'Hours between doses'}
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={168}
                required
                value={Number.isFinite(hours) ? hours : ''}
                aria-invalid={!!errors.hours}
                aria-describedby={
                  [describe('hours'), frequency === 'PRN' ? ids + 'gaphint' : '']
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                onChange={(e) =>
                  edit(setHours)(e.target.value === '' ? Number.NaN : Number(e.target.value))
                }
              />
            </label>
            {problem('hours')}
            {frequency === 'PRN' && (
              <small id={ids + 'gaphint'} className="field-hint">
                Shown as a note when a dose is recorded sooner than this. The app does not decide
                whether a dose may be given.
              </small>
            )}
          </div>
        )}
        <div className={errors.start ? 'field-invalid' : undefined}>
          <DateTime12
            label="Start (your device timezone)"
            required
            {...dayBounds('any', today)}
            value={start}
            onChange={edit(setStart)}
          />
          {errors.start && (
            <span className="field-error" role="alert">
              {errors.start}
            </span>
          )}
        </div>
        <div className={errors.end ? 'field-invalid' : undefined}>
          <DateTime12
            label="End (optional; leave the date empty for no end)"
            {...dayBounds('todayOrFuture', today)}
            value={end}
            onChange={edit(setEnd)}
          />
          {errors.end && (
            <span className="field-error" role="alert">
              {errors.end}
            </span>
          )}
        </div>
        <div className="actions ui-dialog-actions">
          <button type="button" disabled={saving} onClick={requestClose}>
            Cancel
          </button>
          <button className="primary" disabled={p.disabled || saving}>
            {saving ? 'Saving…' : m ? 'Save medicine' : 'Add medicine'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
