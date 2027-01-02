// The care circle's saved places (build sheet step 32): the places it goes to again and again,
// kept once. Administrators and family members add a place, change it and remove it here; the
// place picker lists them first on every form. A handover copies a saved place, so changing or
// removing one here changes nothing that was already planned.
import { useRef, useState } from 'react';
import type { Group, SavedPlace } from './api-types';
import type { ApiRequest } from './api-response';
import { PlacePicker } from './PlacePicker';
import {
  pickedFromSaved,
  pinLine,
  retryKey,
  savedPlaceBody,
  type PickedPlace,
} from './place-picker-rules.mts';
import { safeHandler } from './safe-handler';
import { addSavedPlace, changeSavedPlace, loadSavedPlaces, removeSavedPlace } from './saved-places';
import { useConfirm } from './ui/Dialog';
import { Icon } from './ui/Icon';

type Props = {
  request: ApiRequest;
  group: Group;
  /** The page is busy with another save. */
  busy: boolean;
  onError: (message: string) => void;
};

/** The status code of a failed request, when the error carries one. */
const statusOf = (error: unknown): number | undefined =>
  error instanceof Error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined;

export function SavedPlaces(p: Props) {
  const { request, group } = p;
  const [list, setList] = useState<{ items: SavedPlace[]; truncated: boolean } | null>(null),
    [state, setState] = useState<'idle' | 'loading' | 'failed' | 'saving'>('idle'),
    [notice, setNotice] = useState(''),
    // The picker is open to add a place ('new') or to change one.
    [open, setOpen] = useState<SavedPlace | 'new' | null>(null);
  const key = useRef<{ content: string; key: string } | null>(null);
  const { confirm, dialog } = useConfirm();
  const places = group.places;

  async function load() {
    setState('loading');
    try {
      setList(await loadSavedPlaces(request, group.id));
      setState('idle');
    } catch {
      setState('failed');
    }
  }
  /** Sends one change, then shows the list as the server now has it. */
  async function change(content: string, send: (key: string) => Promise<unknown>, done: string) {
    key.current = retryKey(key.current, content, () => crypto.randomUUID());
    setState('saving');
    setNotice('');
    p.onError('');
    try {
      await send(key.current.key);
      key.current = null;
      setNotice(done);
    } catch (error) {
      p.onError(
        statusOf(error) === 409 || statusOf(error) === 404
          ? 'Someone else changed this place just now. The list below is up to date; try again.'
          : 'The place could not be saved. Check the connection and try again.',
      );
    }
    await load();
  }
  function save(target: SavedPlace | 'new', place: PickedPlace) {
    const body = savedPlaceBody(place);
    return target === 'new'
      ? change(
          'add:' + JSON.stringify(body),
          (k) => addSavedPlace(request, group.id, body, k),
          '“' + body.name + '” is saved.',
        )
      : change(
          'change:' + target.id + ':' + target.version + ':' + JSON.stringify(body),
          (k) => changeSavedPlace(request, target, body, k),
          '“' + body.name + '” is updated.',
        );
  }
  async function remove(place: SavedPlace) {
    const agreed = await confirm({
      title: 'Remove this saved place?',
      message:
        '“' +
        place.name +
        '” is taken off the list. Handovers that already use it keep their place.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!agreed) return;
    await change(
      'remove:' + place.id + ':' + place.version,
      (k) => removeSavedPlace(request, place, k),
      '“' + place.name + '” is removed.',
    );
  }

  const locked = p.busy || state === 'saving' || state === 'loading';
  return (
    <details
      className="card saved-places"
      onToggle={(e) => {
        if (e.currentTarget.open && !list && state === 'idle') void load();
      }}
    >
      <summary className="group-summary">Saved places</summary>
      {dialog}
      {open && places && (
        <PlacePicker
          request={request}
          groupId={group.id}
          features={places}
          initial={open === 'new' ? { name: '', address: '' } : pickedFromSaved(open)}
          nameLabel="Name of the place"
          title={open === 'new' ? 'Add a saved place' : 'Change saved place'}
          confirmLabel="Save place"
          requireName
          onError={p.onError}
          use={(place) => void save(open, place)}
          close={() => setOpen(null)}
        />
      )}
      <p className="muted">
        Places this care circle goes to often. The place picker lists them first. Changing or
        removing one here does not change handovers that are already planned.
      </p>
      {state === 'failed' && (
        <p role="alert">
          The saved places could not be loaded.{' '}
          <button type="button" onClick={safeHandler(p.onError, load)}>
            Try again
          </button>
        </p>
      )}
      {list && !list.items.length && <p>No saved places yet.</p>}
      {list && list.items.length > 0 && (
        <ul className="saved-place-list">
          {list.items.map((place) => (
            <li key={place.id}>
              <div>
                <strong>{place.name}</strong>
                {place.address && <span>{place.address}</span>}
                <small>{pinLine(pickedFromSaved(place).pin)}</small>
              </div>
              <div className="actions">
                <button
                  type="button"
                  disabled={locked}
                  aria-label={'Change ' + place.name}
                  onClick={() => setOpen(place)}
                >
                  Change
                </button>
                <button
                  type="button"
                  className="danger-outline"
                  disabled={locked}
                  aria-label={'Remove ' + place.name}
                  onClick={safeHandler(p.onError, () => remove(place))}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list?.truncated && <p className="muted">Only the first 200 places are listed.</p>}
      <p className="place-status" role="status">
        {state === 'loading' ? 'Loading…' : state === 'saving' ? 'Saving…' : notice}
      </p>
      <button type="button" className="place-find" disabled={locked} onClick={() => setOpen('new')}>
        <Icon name="pin" size={18} />
        Add a place
      </button>
    </details>
  );
}
