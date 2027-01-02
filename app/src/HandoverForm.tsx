// Creating or editing a handover, in a panel beside the list: the basics first, the place and
// the checklist and documents after. It sends the same request the inline form always sent.
import { useId, useState, type FormEvent } from 'react';
import type { Task } from './api-types';
import { pageReader, type RequestBody } from './api-response';
import { keptPlace } from './map-links.mts';
import { PlacePicker } from './PlacePicker';
import { pinFields, pinLine, savedPick, type PickedPlace } from './place-picker-rules.mts';
import { useWording } from './app-mode-store';
import {
  PageMore,
  dateInput,
  instant,
  manager,
  title,
  usePage,
  type CareProps,
} from './care-common';
import { dayBounds, localDay } from './date-limits.mts';
import { DateTime12 } from './DateTime12';
import { checklistLines, formErrors, typeLabels, type FormErrors } from './handover-card-rules.mts';
import { safeHandler } from './safe-handler';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { useDiscardGuard } from './ui/use-discard-guard';

type Props = {
  p: CareProps;
  /** The handover being edited; absent when creating one. */
  task?: Task;
  /** Sends the request; resolves true once the server confirmed it. */
  save: (body: RequestBody) => Promise<boolean>;
  close: () => void;
};

export function HandoverForm({ p, task, save, close }: Props) {
  const copy = useWording();
  const ids = useId();
  const [kind, setKind] = useState<string>(task?.type || 'APPOINTMENT'),
    [name, setName] = useState(task?.title || ''),
    [desc, setDesc] = useState(task?.description || ''),
    [when, setWhen] = useState(dateInput(task?.scheduledAt)),
    [facility, setFacility] = useState(task?.location?.facilityName || ''),
    [doctor, setDoctor] = useState(task?.location?.doctorName || ''),
    [address, setAddress] = useState(task?.location?.address || ''),
    [map, setMap] = useState(task?.location?.mapUrl || ''),
    [pick, setPick] = useState(() => savedPick(task?.location)),
    [picking, setPicking] = useState(false),
    [who, setWho] = useState(''),
    [check, setCheck] = useState(''),
    [docs, setDocs] = useState(task?.requiresDocumentUpload === true),
    [prereq, setPrereq] = useState<string[]>(task?.prerequisiteDocIds || []),
    [errors, setErrors] = useState<FormErrors>({}),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    // The two optional sections start open when they hold something (or, when creating, the
    // checklist); after that the person opens and closes them.
    [placeOpen, setPlaceOpen] = useState(!!task?.location),
    [extrasOpen, setExtrasOpen] = useState(
      !task || task.requiresDocumentUpload || (task.prerequisiteDocIds || []).length > 0,
    );
  const { requestClose, question } = useDiscardGuard(dirty, close);
  // With search or the map set up for this deployment the place is found on the map; without
  // either it is typed, with a pasted link, as before.
  const places = p.group.places,
    onMap = !!places && (places.search || places.map);
  function takePlace(place: PickedPlace) {
    setDirty(true);
    setFacility(place.name);
    setAddress(place.address);
    setPick({
      ...(place.placeId ? { placeId: place.placeId } : {}),
      ...(place.pin ? { pin: place.pin } : {}),
    });
    // A pin replaces a pasted link.
    if (place.pin) setMap('');
    setErrors((now) => {
      const next = { ...now };
      delete next.map;
      if (place.name) delete next.facility;
      return next;
    });
  }
  const documentList = usePage(
    p,
    '/groups/' + p.group.id + '/documents',
    pageReader('DocumentPage'),
    // Background sync must not reload the picker (and flash "Loading") while the form is open.
    false,
  );
  const prereqChoices = [
    ...new Map(
      [
        ...prereq.map((id) => ({ id, title: 'Previously linked document' })),
        ...documentList.items,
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
  const describe = (field: keyof FormErrors) => (errors[field] ? ids + field : undefined);
  const problem = (field: keyof FormErrors) =>
    errors[field] && (
      <span id={ids + field} className="field-error">
        {errors[field]}
      </span>
    );
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (p.disabled || saving) return;
    const found = formErrors({
      title: name,
      when,
      facility,
      doctor,
      address,
      map,
      pinned: onMap && !!pick.pin,
      checklist: check,
      now: new Date(),
      keptWhen: dateInput(task?.scheduledAt),
    });
    setErrors(found);
    if (found.facility || found.map) setPlaceOpen(true);
    if (found.checklist) setExtrasOpen(true);
    if (Object.keys(found).length) {
      p.onError('Some details need attention before this can be saved.');
      return;
    }
    const body: RequestBody = {
      type: kind,
      title: name,
      scheduledAt: instant(when),
      requiresDocumentUpload: docs,
      ...(desc.trim() ? { description: desc.trim() } : {}),
      ...(facility.trim()
        ? {
            location: {
              facilityName: facility.trim(),
              ...(doctor.trim() ? { doctorName: doctor.trim() } : {}),
              ...(address.trim() ? { address: address.trim() } : {}),
              ...(onMap
                ? pinFields(pick, map)
                : {
                    ...(map.trim() ? { mapUrl: map.trim() } : {}),
                    // Here the form edits the place's words only; its pin stays while they
                    // are unchanged.
                    ...keptPlace(
                      task?.location
                        ? { ...task.location, name: task.location.facilityName }
                        : undefined,
                      facility,
                      address,
                    ),
                  }),
            },
          }
        : {}),
    };
    if (!task) {
      body.assigneeId = who || null;
      body.checklist = checklistLines(check).map((label) => ({ label }));
      body.prerequisiteDocIds = prereq;
    }
    if (task && JSON.stringify(prereq) !== JSON.stringify(task.prerequisiteDocIds || []))
      body.prerequisiteDocIds = prereq;
    setSaving(true);
    try {
      if (await save(body)) close();
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={task ? 'Edit handover' : 'New handover'}
      variant="drawer"
      size="wide"
      className="handover-form-dialog"
      errors
      busy={saving}
      onClose={requestClose}
    >
      {question}
      {picking && places && (
        <PlacePicker
          request={p.request}
          groupId={p.group.id}
          features={places}
          initial={{ name: facility, address, ...pick }}
          nameLabel={copy.facility}
          savedPlaces
          saveForCircle={manager(p) ? { ticked: false } : undefined}
          onError={p.onError}
          use={takePlace}
          close={() => setPicking(false)}
        />
      )}
      <form
        className="group-form care-form handover-form"
        // Checked by formErrors instead, so every problem is named at its field at once.
        noValidate
        onSubmit={safeHandler(p.onError, submit)}
      >
        <fieldset className="segmented">
          <legend>Type</legend>
          {Object.entries(typeLabels).map(([value, label]) => (
            <label key={value} className={kind === value ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name={ids + 'type'}
                value={value}
                checked={kind === value}
                onChange={() => edit(setKind)(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label>
            Title
            <input
              required
              maxLength={200}
              value={name}
              aria-invalid={!!errors.title}
              aria-describedby={describe('title')}
              onChange={(e) => edit(setName)(e.target.value)}
            />
          </label>
          {problem('title')}
        </div>
        <label>
          Description
          <textarea
            rows={3}
            maxLength={2000}
            value={desc}
            onChange={(e) => edit(setDesc)(e.target.value)}
          />
        </label>
        <div className={errors.when ? 'field-invalid' : undefined}>
          <DateTime12
            label="Scheduled time (your device timezone)"
            required
            {...dayBounds('todayOrFuture', localDay(new Date()))}
            value={when}
            onChange={edit(setWhen)}
          />
          {errors.when && (
            <span className="field-error" role="alert">
              {errors.when}
            </span>
          )}
        </div>
        {!task && (
          <label>
            Assign to
            <select value={who} onChange={(e) => edit(setWho)(e.target.value)}>
              <option value="">Unassigned</option>
              {p.members
                .filter((m) => m.role !== 'CARE_RECIPIENT')
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name} · {title(m.role)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <details
          className="form-section"
          open={placeOpen}
          onToggle={(e) => setPlaceOpen(e.currentTarget.open)}
        >
          <summary>Place (optional)</summary>
          {onMap && (
            <div className="place-field">
              <button type="button" className="place-find" onClick={() => setPicking(true)}>
                <Icon name="pin" size={18} />
                {pick.pin ? 'Change the place or its pin' : 'Find on map'}
              </button>
              <p className="place-pin-line">
                <span>
                  {pick.pin
                    ? pinLine(pick.pin) + '. The card gives directions to it.'
                    : map
                      ? 'A map link is saved with this place. A pin on the map replaces it.'
                      : 'Search for the place, paste a map link, or use where you are now.'}
                </span>
                {(pick.pin || map) && (
                  <button
                    type="button"
                    className="link-action"
                    onClick={() => {
                      setDirty(true);
                      if (pick.pin) setPick({});
                      else setMap('');
                    }}
                  >
                    {pick.pin ? 'Remove pin' : 'Remove link'}
                  </button>
                )}
              </p>
            </div>
          )}
          <div className="field">
            <label>
              {copy.facility}
              <input
                maxLength={200}
                value={facility}
                aria-invalid={!!errors.facility}
                aria-describedby={describe('facility')}
                onChange={(e) => edit(setFacility)(e.target.value)}
              />
            </label>
            {problem('facility')}
          </div>
          <label>
            {copy.clinician}
            <input
              maxLength={200}
              value={doctor}
              onChange={(e) => edit(setDoctor)(e.target.value)}
            />
          </label>
          <label>
            Address
            <input
              maxLength={500}
              value={address}
              onChange={(e) => edit(setAddress)(e.target.value)}
            />
          </label>
          {!onMap && (
            <div className="field">
              <label>
                Paste a maps link (optional)
                <input
                  type="url"
                  inputMode="url"
                  maxLength={2000}
                  value={map}
                  aria-invalid={!!errors.map}
                  aria-describedby={[describe('map'), ids + 'maphint'].filter(Boolean).join(' ')}
                  onChange={(e) => edit(setMap)(e.target.value)}
                />
              </label>
              {problem('map')}
              <small id={ids + 'maphint'} className="field-hint">
                Leave this empty and the card offers directions to the place and address above.
              </small>
            </div>
          )}
        </details>
        <details
          className="form-section"
          open={extrasOpen}
          onToggle={(e) => setExtrasOpen(e.currentTarget.open)}
        >
          <summary>Checklist and documents</summary>
          {!task && (
            <div className="field">
              <label>
                Checklist (one item per line)
                <textarea
                  rows={4}
                  value={check}
                  aria-invalid={!!errors.checklist}
                  aria-describedby={describe('checklist')}
                  onChange={(e) => edit(setCheck)(e.target.value)}
                />
              </label>
              {problem('checklist')}
            </div>
          )}
          <label className="inline-check">
            <input
              type="checkbox"
              checked={docs}
              onChange={(e) => edit(setDocs)(e.target.checked)}
            />
            Document evidence required (or a recorded reason)
          </label>
          <fieldset className="doc-picker">
            <legend>Prerequisite documents</legend>
            {prereqChoices.length ? (
              prereqChoices.map((d) => (
                <label className="inline-check" key={d.id}>
                  <input
                    type="checkbox"
                    checked={prereq.includes(d.id)}
                    onChange={(e) =>
                      edit(setPrereq)(
                        e.target.checked ? [...prereq, d.id] : prereq.filter((y) => y !== d.id),
                      )
                    }
                  />
                  {d.title}
                </label>
              ))
            ) : (
              <p className="muted">
                {documentList.loading
                  ? 'Loading vault documents…'
                  : 'No vault documents yet. Upload one in the Vault tab, then link it here.'}
              </p>
            )}
          </fieldset>
          <PageMore data={documentList} disabled={p.disabled || saving} />
        </details>
        <div className="actions ui-dialog-actions">
          <button type="button" disabled={saving} onClick={requestClose}>
            Cancel
          </button>
          <button className="primary" disabled={p.disabled || saving}>
            {saving ? 'Saving…' : task ? 'Save handover' : 'Create handover'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
