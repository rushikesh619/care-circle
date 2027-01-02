// The place picker (build sheet step 31): one box that searches for a place or takes a pasted
// maps link, the map with a pin the person can move, and "Use where I am now". Search goes
// through Ovi's server; the map runs in a closed-off frame (server/place-frame.mts) that can
// tell this page only where its pin is. What comes back is the place for a form to save: its
// name and address as the person left them, and the pin.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PlaceSuggestion } from './api-types';
import { parseResponse, type ApiRequest } from './api-response';
import {
  MAX_SEARCH,
  SEARCH_DELAY_MS,
  canUse,
  chosenPlace,
  frameMessage,
  isMapLink,
  locationProblem,
  pinLine,
  searchProblem,
  searchText,
  showMessage,
  withMovedPin,
  withOwnPosition,
  type PickedPlace,
} from './place-picker-rules.mts';
import { safeHandler } from './safe-handler';
import { useLatestCallback } from './use-latest-callback';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { useDiscardGuard } from './ui/use-discard-guard';

/** The frame's page, and what the frame may do: run scripts and open Google's links, no more. */
const FRAME_PATH = '/place-frame';
const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';

type Props = {
  request: ApiRequest;
  groupId: string;
  /** What this deployment offers: search needs the server's key, the map the browser's. */
  features: { search: boolean; map: boolean };
  /** The place as the form holds it now. */
  initial: PickedPlace;
  /** The form's word for the place's name ("Clinic or hospital"). */
  nameLabel: string;
  onError: (message: string) => void;
  use: (place: PickedPlace) => void;
  close: () => void;
};

export function PlacePicker(props: Props) {
  const { request, groupId, features } = props;
  const ids = useId();
  const [text, setText] = useState(''),
    [place, setPlace] = useState<PickedPlace>(props.initial),
    [found, setFound] = useState<PlaceSuggestion[] | null>(null),
    [busy, setBusy] = useState<'' | 'search' | 'place' | 'link' | 'device'>(''),
    [problem, setProblem] = useState(''),
    [note, setNote] = useState(''),
    [mapState, setMapState] = useState<'loading' | 'ready' | 'failed'>('loading'),
    [dirty, setDirty] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null),
    // The frame can be told a position only once it listens; until then the latest one waits.
    listening = useRef(false),
    view = useRef<{ latitude: number; longitude: number } | null>(props.initial.pin ?? null),
    // Each search, choice and link gets a number; an answer to an older one is dropped.
    turn = useRef(0),
    // One token per search, as Google bills a search and the choice that ends it together.
    session = useRef(crypto.randomUUID());
  const { requestClose, question } = useDiscardGuard(dirty, props.close);
  const base = '/groups/' + groupId + '/place-search';
  const post = (path: string, body: Record<string, string>) =>
    request(base + path, { method: 'POST', body: JSON.stringify(body) });

  function show(at: { latitude: number; longitude: number }) {
    view.current = at;
    // The frame has no origin of its own to name; it accepts a message only from this page.
    if (listening.current) frame.current?.contentWindow?.postMessage(showMessage(at), '*');
  }

  useEffect(() => {
    if (!features.map) return;
    const heard = (event: MessageEvent) => {
      // Only the frame itself, which the sandbox leaves without an origin.
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return;
      const message = frameMessage(event.data);
      if (!message) return;
      if (message.type === 'loaded') {
        listening.current = true;
        if (view.current) frame.current?.contentWindow?.postMessage(showMessage(view.current), '*');
      } else if (message.type === 'ready') setMapState('ready');
      else if (message.type === 'failed') setMapState('failed');
      else {
        view.current = { latitude: message.latitude, longitude: message.longitude };
        setPlace((now) => withMovedPin(now, message.latitude, message.longitude));
        setDirty(true);
        setNote('');
      }
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, [features.map]);

  async function readLink(url: string, mine: number) {
    const read = parseResponse('PlaceLink', await post('/link', { url }));
    if (mine !== turn.current) return;
    const at = read.position;
    if (at) {
      setPlace((now) => withOwnPosition(now, at, read.name ?? ''));
      show(at);
      setDirty(true);
      setText('');
      setNote(
        features.map
          ? 'Pin placed from the link. Move the map if the spot is not exact.'
          : 'Pin placed from the link.',
      );
    } else if (read.query && features.search) {
      // The link names a place without saying where it is: search for that name.
      setText(read.query.slice(0, MAX_SEARCH));
      setNote('That link names a place. Choose it from the list.');
    } else
      setProblem(
        'That link has no position Ovi can read. ' +
          (features.map ? 'Move the map to the place instead.' : 'Type the address instead.'),
      );
  }
  async function search(words: string, mine: number) {
    const answer = await post('/suggestions', { query: words, sessionToken: session.current });
    if (mine === turn.current) setFound(parseResponse('PlaceSuggestions', answer).suggestions);
  }
  const lookUp = useLatestCallback((kind: 'link' | 'search', value: string, mine: number) => {
    setBusy(kind);
    setProblem('');
    void (kind === 'link' ? readLink(value, mine) : search(value, mine))
      .catch((error: unknown) => {
        if (mine !== turn.current) return;
        setFound(null);
        setProblem(searchProblem(error, kind));
      })
      .finally(() => {
        if (mine === turn.current) setBusy('');
      });
  });
  // Typing searches after a pause; a pasted link is read at once.
  useEffect(() => {
    const link = isMapLink(text) ? text.trim() : null,
      words = features.search ? searchText(text) : null;
    // Other text ends whatever was being looked up for the text before.
    const mine = ++turn.current;
    setBusy('');
    if (!link && !words) {
      setFound(null);
      return;
    }
    const timer = window.setTimeout(
      () => {
        if (link) lookUp('link', link, mine);
        else if (words) lookUp('search', words, mine);
      },
      link ? 0 : SEARCH_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [text, features.search, lookUp]);

  async function choose(suggestion: PlaceSuggestion) {
    const mine = ++turn.current;
    setBusy('place');
    setProblem('');
    setNote('');
    try {
      const details = parseResponse(
        'PlaceDetails',
        await post('/details', { placeId: suggestion.placeId, sessionToken: session.current }),
      );
      // The choice ends the search that the token stood for.
      session.current = crypto.randomUUID();
      if (mine !== turn.current) return;
      setPlace(chosenPlace(suggestion, details));
      show(details);
      setDirty(true);
      setFound(null);
      setText('');
      if (features.map) setNote('Move the map if the pin is not on the exact spot.');
    } catch (error) {
      if (mine === turn.current) setProblem(searchProblem(error, 'place'));
    } finally {
      if (mine === turn.current) setBusy('');
    }
  }

  function here() {
    if (!('geolocation' in navigator)) {
      setProblem(locationProblem(undefined));
      return;
    }
    const mine = ++turn.current;
    setBusy('device');
    setProblem('');
    setNote('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (mine !== turn.current) return;
        const at = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setPlace((now) => withOwnPosition(now, at));
        show(at);
        setDirty(true);
        setFound(null);
        setText('');
        setBusy('');
        setNote(
          features.map
            ? 'Pin placed where this device is. Move the map if the spot is not exact.'
            : 'Pin placed where this device is.',
        );
      },
      (error) => {
        if (mine !== turn.current) return;
        setBusy('');
        setProblem(locationProblem(error.code));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    // The outer form (the handover) must not be sent by this one.
    e.stopPropagation();
    if (!canUse(place)) return;
    props.use({ ...place, name: place.name.trim(), address: place.address.trim() });
    props.close();
  }

  const status =
    busy === 'search'
      ? 'Searching…'
      : busy === 'place'
        ? 'Finding that place…'
        : busy === 'link'
          ? 'Reading the link…'
          : busy === 'device'
            ? 'Finding where this device is…'
            : found && !found.length
              ? 'No places found. Try other words, or move the map to the place.'
              : note;
  // Placed in the page itself, not inside the form that opened it: a dialog inside a drawer
  // would take on the drawer's layout, and a form inside a form is not allowed.
  return createPortal(
    <Dialog
      title="Find the place"
      size="wide"
      className="place-picker-dialog"
      errors
      onClose={requestClose}
    >
      {question}
      <form
        className="care-form place-picker"
        noValidate
        onSubmit={safeHandler(props.onError, submit)}
      >
        <div className="field place-search">
          <label htmlFor={ids + 'search'}>
            {features.search ? 'Search for a place, or paste a map link' : 'Paste a map link'}
          </label>
          <div className="place-search-row">
            <input
              id={ids + 'search'}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={2000}
              value={text}
              placeholder={
                features.search ? 'Hospital, clinic, lab or address' : 'https://maps.app.goo.gl/…'
              }
              aria-describedby={ids + 'status'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter in the search box must not hand the place back half chosen.
                if (e.key === 'Enter') e.preventDefault();
              }}
            />
            <button
              type="button"
              className="place-here"
              disabled={busy === 'device'}
              onClick={here}
            >
              <Icon name="pin" size={18} />
              Use where I am now
            </button>
          </div>
          {found && found.length > 0 && (
            <ul className="place-suggestions" aria-label="Places found">
              {found.map((s) => (
                <li key={s.placeId}>
                  <button type="button" disabled={busy === 'place'} onClick={() => void choose(s)}>
                    <strong>{s.name}</strong>
                    {s.detail && <span>{s.detail}</span>}
                  </button>
                </li>
              ))}
              <li className="place-credit" aria-hidden="true">
                Suggestions from Google Maps
              </li>
            </ul>
          )}
          <p id={ids + 'status'} className="place-status" role="status">
            {status}
          </p>
          {problem && (
            <p className="field-problem" role="alert">
              {problem}
            </p>
          )}
        </div>
        {features.map && (
          <div className="place-map">
            <iframe
              ref={frame}
              title="Map. Move it so that the pin sits on the place."
              src={FRAME_PATH}
              sandbox={FRAME_SANDBOX}
              referrerPolicy="strict-origin-when-cross-origin"
            />
            {mapState !== 'ready' && (
              <p className="place-map-cover" role={mapState === 'failed' ? 'alert' : undefined}>
                {mapState === 'failed'
                  ? 'The map could not be shown. The place can still be saved with its name and address.'
                  : 'Loading the map…'}
              </p>
            )}
          </div>
        )}
        <p className="place-pin-line">
          <Icon name="pin" size={18} />
          <span>{pinLine(place.pin)}</span>
          {place.pin && (
            <button
              type="button"
              className="link-action"
              onClick={() => {
                setPlace(({ name, address }) => ({ name, address }));
                setDirty(true);
                setNote('');
              }}
            >
              Remove pin
            </button>
          )}
        </p>
        <label>
          {props.nameLabel}
          <input
            maxLength={200}
            value={place.name}
            onChange={(e) => {
              setPlace((now) => ({ ...now, name: e.target.value }));
              setDirty(true);
            }}
          />
        </label>
        <label>
          Address
          <input
            maxLength={500}
            value={place.address}
            onChange={(e) => {
              setPlace((now) => ({ ...now, address: e.target.value }));
              setDirty(true);
            }}
          />
        </label>
        <div className="actions ui-dialog-actions">
          <button type="button" onClick={requestClose}>
            Back
          </button>
          <button className="primary" disabled={!canUse(place)}>
            Use this place
          </button>
        </div>
      </form>
    </Dialog>,
    document.body,
  );
}
