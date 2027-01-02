import { safeHandler } from './safe-handler';
import { useDataMode, useWording } from './app-mode-store';
import { fictionalPhonePattern } from './app-mode.mts';
import { PhoneField } from './PhoneField';
import { phoneBlank, phoneProblem } from './phone-rules.mts';
import { contactsProblem, moveContact, withDefaultNumber } from './contact-rules.mts';
import { useEffect, useId, useRef, useState } from 'react';
import type { Group, Member, Contact } from './api-types';
import { parseResponse, type ApiRequest, type RequestBody } from './api-response';
import { useLatestCallback } from './use-latest-callback';
import { dobProblem, earliestDob, todayIn } from './sos-rules.mts';
import {
  healthList,
  healthListProblem,
  healthRows,
  listModeHint,
  listModes,
  type HealthRow,
} from './onboarding-rules.mts';
import { cleanInviteCode, inviteCodeState } from './join-rules.mts';
import { MemberCard } from './MemberCard';
import { sortMembers, teamProblem } from './team-rules.mts';
import { Field } from './ui/Field';
import { Icon } from './ui/Icon';
import { PlacePicker } from './PlacePicker';
import { hospitalPlaceBody, pinLine, savedPick, type PickedPlace } from './place-picker-rules.mts';
type ContactDraft = Omit<Contact, 'category'> & { category: string };
export type GroupProps = {
  request: ApiRequest;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onError: (s: string) => void;
  onChanged: () => Promise<void>;
};
/** A refusal from the server (its message is the error code) in words for the person. */
export const teamErrorText = (e: unknown) =>
  e instanceof Error ? teamProblem(e.message) : 'The request failed.';
type Command = { path: string; method: string; body?: RequestBody; version?: number; key: string };
/**
 * Sends one change for a care circle with its idempotency key and version. When no answer
 * arrives the request is kept as `uncertain`, and the next call with the same path sends that
 * same request again, so a retry never does the thing twice.
 */
export function useCommand(p: GroupProps) {
  const [uncertain, setUncertain] = useState<Command | null>(null),
    lock = useRef(false);
  async function run(path: string, method: string, body?: RequestBody, version?: number) {
    if (lock.current || p.busy) return;
    const cmd = uncertain ?? { path, method, body, version, key: crypto.randomUUID() };
    if (uncertain && (path !== cmd.path || method !== cmd.method)) {
      p.onError('Resolve the unconfirmed request first.');
      return;
    }
    lock.current = true;
    p.setBusy(true);
    p.onError('');
    try {
      const result = await p.request(cmd.path, {
        method: cmd.method,
        headers: {
          'Idempotency-Key': cmd.key,
          ...(cmd.version !== undefined ? { 'If-Match': '"' + cmd.version + '"' } : {}),
        },
        ...(cmd.body !== undefined ? { body: JSON.stringify(cmd.body) } : {}),
      });
      if (cmd.path === '/invites/accept') parseResponse('Redemption', result);
      if (cmd.path.endsWith('/invites') || /\/(reveal|rotate|remember)$/.test(cmd.path))
        parseResponse('InviteCreated', result);
      if (
        cmd.path === '/groups' ||
        (cmd.method === 'PATCH' && /^\/groups\/[^/]+$/.test(cmd.path)) ||
        cmd.path.includes('/emergency-contacts')
      )
        parseResponse('Group', result);
      setUncertain(null);
      return { result };
    } catch (e) {
      const status = e && typeof e === 'object' && 'status' in e ? Number(e.status) : 0;
      if (!status || status >= 500 || status === 429) {
        setUncertain(cmd);
        p.onError(
          'No answer arrived, so this is not confirmed. Try again: the same request is sent, so nothing is done twice.',
        );
      } else {
        setUncertain(null);
        p.onError(teamErrorText(e));
        if (e instanceof Error && e.message === 'INVITE_SECRET_NOT_REPLAYABLE') await p.onChanged();
      }
    } finally {
      lock.current = false;
      p.setBusy(false);
    }
  }
  return { run, uncertain };
}
/**
 * Joining a circle with an invitation code. An invitation made for one email address lets that
 * person in at once; any other sends a join request that an administrator answers.
 * `onWaiting` is given where a full screen should take over while that answer is awaited.
 * With `linkCode` (an invitation link was opened in this tab) there is nothing to type: the
 * form holds the code already and shows one button.
 */
export function RedeemInvite(
  p: GroupProps & {
    onWaiting?: (() => void) | undefined;
    /**
     * The invitation made the person a member at once: called with the circle they joined, in
     * place of the notice on this form, by a page that then opens that circle.
     */
    onJoined?: ((groupId: string) => Promise<void>) | undefined;
    linkCode?: string | undefined;
    /** The link's code was used or set aside; it should not be offered again. */
    onLinkDone?: (() => void) | undefined;
  },
) {
  const [code, setCode] = useState(p.linkCode ?? ''),
    [fromLink, setFromLink] = useState(!!p.linkCode),
    [notice, setNotice] = useState(''),
    [pasteNote, setPasteNote] = useState('');
  const { run, uncertain } = useCommand(p);
  const state = inviteCodeState(code),
    locked = p.busy || !!uncertain;
  async function redeem() {
    const r = await run('/invites/accept', 'POST', { token: cleanInviteCode(code) });
    if (!r) return;
    const redemption = parseResponse('Redemption', r.result);
    setCode('');
    setPasteNote('');
    setFromLink(false);
    p.onLinkDone?.();
    if (redemption.status === 'APPROVED' && p.onJoined) {
      await p.onJoined(redemption.groupId);
      return;
    }
    if (redemption.status === 'PENDING_APPROVAL' && p.onWaiting) p.onWaiting();
    else
      setNotice(
        redemption.status === 'APPROVED'
          ? 'Invitation accepted. Your care circle is available.'
          : redemption.status === 'PENDING_APPROVAL'
            ? 'Request sent. An administrator of that circle has to approve it; the circle appears in your list as soon as they do.'
            : 'This request was rejected.',
      );
    await p.onChanged();
  }
  async function paste() {
    try {
      setCode(cleanInviteCode(await navigator.clipboard.readText()));
      setPasteNote('');
    } catch {
      setPasteNote('Pasting is not available here. Press and hold the field, then choose Paste.');
    }
  }
  if (fromLink)
    return (
      <article className="card login join-card">
        <h2>Join a care circle</h2>
        <p>
          You opened an invitation link, so there is nothing to type. If the invitation was sent to
          your email address you join at once; otherwise an administrator of the circle approves
          your request first.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void redeem();
          }}
        >
          <div className="join-actions">
            <button className="primary" disabled={p.busy}>
              {uncertain ? 'Retry same request' : 'Join circle'}
            </button>
          </div>
        </form>
        <button
          type="button"
          className="link-button"
          disabled={locked}
          onClick={() => {
            setFromLink(false);
            setCode('');
            p.onLinkDone?.();
          }}
        >
          Enter a different code
        </button>
      </article>
    );
  return (
    <article className="card login join-card">
      <h2>Join a care circle</h2>
      <p className="muted">
        Enter the invitation code you were sent. Unless the invitation was made for your email
        address, an administrator of the circle approves your request before you join.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <Field
          label="Invitation code"
          hint={state.wrong ? undefined : state.note}
          problem={state.wrong ? state.note : undefined}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              className="invite-code"
              value={code}
              required
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={locked}
              onChange={(e) => setCode(cleanInviteCode(e.target.value))}
            />
          )}
        </Field>
        <div className="join-actions">
          <button type="button" disabled={locked} onClick={safeHandler(p.onError, paste)}>
            Paste code
          </button>
          <button className="primary" disabled={p.busy || (!uncertain && !state.ready)}>
            {uncertain ? 'Retry same request' : 'Join circle'}
          </button>
        </div>
        {pasteNote && (
          <p className="muted" role="status">
            {pasteNote}
          </p>
        )}
      </form>
      {notice && <p role="status">{notice}</p>}
      <button
        type="button"
        className="link-button"
        disabled={locked}
        onClick={safeHandler(p.onError, () => p.onChanged())}
      >
        Check again for my care circles
      </button>
    </article>
  );
}
/** Offline Team (AC-06): the roster from the last confirmed snapshot, read-only. */
export function OfflineTeam({
  members,
  me,
  syncedAt,
}: {
  members: Member[];
  me: string;
  syncedAt: string;
}) {
  return (
    <article className="card team-section">
      <h2>Care team</h2>
      <p className="muted" role="status">
        Offline copy from {syncedAt}. Invitations, role changes and removals need a connection.
      </p>
      {members.length ? (
        <ul className="team-list">
          {sortMembers(members).map((m) => (
            <MemberCard key={m.userId} member={m} you={m.userId === me} />
          ))}
        </ul>
      ) : (
        <p>The last snapshot did not include the team. Reconnect to see it.</p>
      )}
    </article>
  );
}
export function GroupProfile(
  p: GroupProps & {
    group: Group;
    /** True when the editor should open and come into view (asked for from the Emergency view). */
    openRequest?: boolean;
    /** Called once the request has been carried out, so it is not repeated. */
    onOpened?: () => void;
  },
) {
  const copy = useWording(),
    dataMode = useDataMode() ?? 'synthetic';
  const editor = useRef<HTMLDetailsElement>(null),
    editorTitle = useRef<HTMLElement>(null);
  const opened = useLatestCallback(() => p.onOpened?.());
  useEffect(() => {
    if (!p.openRequest || !editor.current) return;
    editor.current.open = true;
    editor.current.scrollIntoView?.({ block: 'start' });
    editorTitle.current?.focus({ preventScroll: true });
    opened();
  }, [p.openRequest, opened]);
  const g = p.group,
    base = '/groups/' + g.id,
    // With place search or the map set up here, the hospital is found on the map.
    places = g.places,
    onMap = !!places && (places.search || places.map);
  const [allergyMode, setAllergyMode] = useState(
      g.recipient.allergies === null || g.recipient.allergies === undefined
        ? 'unknown'
        : g.recipient.allergies.length
          ? 'list'
          : 'none',
    ),
    [allergies, setAllergies] = useState(() => healthRows(g.recipient.allergies)),
    [conditionMode, setConditionMode] = useState(
      g.recipient.chronicConditions === null || g.recipient.chronicConditions === undefined
        ? 'unknown'
        : g.recipient.chronicConditions.length
          ? 'list'
          : 'none',
    ),
    [conditions, setConditions] = useState(() => healthRows(g.recipient.chronicConditions));
  const [name, setName] = useState(g.name),
    [recipient, setRecipient] = useState(g.recipient.name),
    [dob, setDob] = useState(g.recipient.dob || ''),
    [gender, setGender] = useState<string>(g.recipient.gender || 'UNKNOWN'),
    [blood, setBlood] = useState<string>(g.recipient.bloodGroup || 'UNKNOWN'),
    [hospital, setHospital] = useState(g.preferredHospital || ''),
    // Where the hospital is: its address as text, and its place id and pin from the picker.
    [hospitalAddress, setHospitalAddress] = useState(g.preferredHospitalPlace?.address || ''),
    [hospitalPick, setHospitalPick] = useState(() => savedPick(g.preferredHospitalPlace)),
    [picking, setPicking] = useState(false),
    [insurer, setInsurer] = useState(g.insurance?.provider || ''),
    [policy, setPolicy] = useState(g.insurance?.policyNumber || ''),
    [tpaPhone, setTpaPhone] = useState(g.insurance?.tpaPhone || ''),
    [contacts, setContacts] = useState<ContactDraft[]>(g.emergencyContacts || []),
    [notice, setNotice] = useState(''),
    // The contact last moved: where it is now and which way it went, so that focus and a
    // screen reader follow it.
    [moved, setMoved] = useState<{ at: number; by: -1 | 1; note: string } | null>(null);
  const contactForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!moved) return;
    const buttons = contactForm.current?.querySelectorAll<HTMLButtonElement>(
      '[data-contact="' + moved.at + '"] [data-move]',
    );
    const same = [...(buttons ?? [])].find((b) => b.dataset.move === String(moved.by)),
      other = [...(buttons ?? [])].find((b) => b.dataset.move !== String(moved.by));
    // At the top or the bottom the same button is no longer available: the other one is.
    (same && !same.disabled ? same : other)?.focus();
  }, [moved]);
  const { run, uncertain } = useCommand(p);
  async function save(
    path: string,
    method: string,
    body: RequestBody | undefined,
    version: number,
  ) {
    setNotice('');
    const r = await run(path, method, body, version);
    if (r) {
      setContacts(parseResponse('Group', r.result).emergencyContacts);
      setNotice('Saved successfully.');
      await p.onChanged();
    }
  }
  function update(i: number, k: 'name' | 'category' | 'phone', v: string) {
    setContacts((x) => x.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  }
  /** Moves a contact one place up or down. The order is saved with "Save contacts". */
  function move(i: number, by: -1 | 1) {
    const to = i + by;
    if (to < 0 || to >= contacts.length) return;
    setNotice('');
    const name = contacts[i]?.name.trim() || 'Contact';
    setContacts((x) => moveContact(x, i, by));
    setMoved({
      at: to,
      by,
      note: name + ' is now contact ' + (to + 1) + ' of ' + contacts.length + '.',
    });
  }
  // A contact's extra numbers, after the main one. An empty list is kept as no list.
  function setOther(i: number, change: (other: string[]) => string[]) {
    setContacts((x) =>
      x.map((c, j) => {
        if (j !== i) return c;
        const { otherPhones: _old, ...rest } = c,
          next = change(c.otherPhones ?? []);
        return next.length ? { ...rest, otherPhones: next } : rest;
      }),
    );
  }
  const disabled = p.busy || !!uncertain;
  const today = todayIn(g.timezone);
  // Blank insurance fields are left out; with none filled in, insurance is saved as unknown.
  const insurance: Record<string, string> = {};
  if (insurer.trim()) insurance.provider = insurer.trim();
  if (policy.trim()) insurance.policyNumber = policy.trim();
  const real = dataMode === 'real',
    tpaGiven = real ? !phoneBlank(tpaPhone) : !!tpaPhone.trim();
  if (tpaGiven) insurance.tpaPhone = tpaPhone.trim();
  const contactsDirty = JSON.stringify(contacts) !== JSON.stringify(g.emergencyContacts || []);
  function takeHospital(place: PickedPlace) {
    setNotice('');
    setHospital(place.name);
    setHospitalAddress(place.address);
    setHospitalPick({
      ...(place.placeId ? { placeId: place.placeId } : {}),
      ...(place.pin ? { pin: place.pin } : {}),
    });
  }
  return (
    <details
      className="card profile-editor"
      ref={editor}
      // "Saved successfully." is about the last save: any later edit takes it away.
      onChange={() => setNotice('')}
    >
      <summary className="group-summary" ref={editorTitle}>
        Edit recipient and emergency contacts
      </summary>
      <p className="muted">{copy.profileHint}</p>
      {picking && places && (
        <PlacePicker
          request={p.request}
          groupId={g.id}
          features={places}
          initial={{ name: hospital, address: hospitalAddress, ...hospitalPick }}
          nameLabel={copy.hospital}
          savedPlaces
          // The hospital is a place the circle will go to again: saved unless unticked.
          saveForCircle={{ ticked: true }}
          onError={p.onError}
          use={takeHospital}
          close={() => setPicking(false)}
        />
      )}
      <form
        className="group-form"
        onSubmit={(e) => {
          e.preventDefault();
          const listError =
            healthListProblem(allergyMode, allergies, 'allergies') ||
            healthListProblem(conditionMode, conditions, 'conditions');
          if (listError) {
            p.onError(listError);
            return;
          }
          const dobError = dobProblem(dob, today);
          if (dobError) {
            p.onError(dobError);
            return;
          }
          const tpaError = real && tpaGiven ? phoneProblem(tpaPhone) : null;
          if (tpaError) {
            p.onError(copy.tpaPhone + ': ' + tpaError);
            return;
          }
          // The API keeps a hospital's place only with its name.
          if (onMap && !hospital.trim() && hospitalPlaceBody(hospitalPick, hospitalAddress)) {
            p.onError('Add the hospital’s name to save its address or pin.');
            return;
          }
          void save(
            base,
            'PATCH',
            {
              name,
              recipient: {
                name: recipient,
                dob: dob || null,
                gender,
                bloodGroup: blood,
                allergies: healthList(allergyMode, allergies),
                chronicConditions: healthList(conditionMode, conditions),
              },
              preferredHospital: hospital.trim() || null,
              ...(onMap
                ? {
                    preferredHospitalPlace: hospital.trim()
                      ? hospitalPlaceBody(hospitalPick, hospitalAddress)
                      : null,
                  }
                : // Without the picker the form cannot show or change where the hospital is:
                  // that was saved for the name it had, and a new name clears it.
                  g.preferredHospitalPlace && hospital.trim() !== (g.preferredHospital ?? '')
                  ? { preferredHospitalPlace: null }
                  : {}),
              insurance: Object.keys(insurance).length ? insurance : null,
            },
            g.version,
          );
        }}
      >
        <label>
          Care circle name
          <input
            required
            maxLength={200}
            value={name}
            disabled={disabled}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {copy.recipientName}
          <input
            required
            maxLength={200}
            value={recipient}
            disabled={disabled}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </label>
        <label>
          {copy.dob}
          <input
            type="date"
            min={earliestDob(today)}
            max={today}
            value={dob}
            disabled={disabled}
            aria-describedby="recipient-dob-hint"
            onChange={(e) => setDob(e.target.value)}
          />
          <small id="recipient-dob-hint" className="muted">
            Leave blank if unknown. It is shown as Unknown, never guessed.
          </small>
        </label>
        <label>
          Gender
          <select value={gender} disabled={disabled} onChange={(e) => setGender(e.target.value)}>
            <option value="UNKNOWN">Unknown / not recorded</option>
            <option value="FEMALE">Female</option>
            <option value="MALE">Male</option>
            <option value="OTHER">Other</option>
          </select>
        </label>
        <label>
          Blood group
          <select value={blood} disabled={disabled} onChange={(e) => setBlood(e.target.value)}>
            {['UNKNOWN', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <HealthList
          title="Allergies"
          kind="allergy"
          mode={allergyMode}
          setMode={setAllergyMode}
          value={allergies}
          setValue={setAllergies}
          disabled={disabled}
        />
        <HealthList
          title="Conditions"
          kind="condition"
          mode={conditionMode}
          setMode={setConditionMode}
          value={conditions}
          setValue={setConditions}
          disabled={disabled}
        />
        <label>
          {copy.hospital}
          <input
            maxLength={200}
            value={hospital}
            disabled={disabled}
            onChange={(e) => setHospital(e.target.value)}
          />
        </label>
        {onMap && (
          <div className="place-field">
            <button
              type="button"
              className="place-find"
              disabled={disabled}
              onClick={() => setPicking(true)}
            >
              <Icon name="pin" size={18} />
              {hospitalPick.pin ? 'Change the place or its pin' : 'Find on map'}
            </button>
            <p className="place-pin-line">
              <span>
                {hospitalPick.pin
                  ? pinLine(hospitalPick.pin) + '. The Emergency view gives directions to it.'
                  : 'Search for the hospital, paste a map link, or use where you are now.'}
              </span>
              {hospitalPick.pin && (
                <button
                  type="button"
                  className="link-action"
                  disabled={disabled}
                  onClick={() => setHospitalPick({})}
                >
                  Remove pin
                </button>
              )}
            </p>
            <label>
              Hospital address
              <input
                maxLength={500}
                value={hospitalAddress}
                disabled={disabled}
                onChange={(e) => setHospitalAddress(e.target.value)}
              />
            </label>
          </div>
        )}
        <fieldset disabled={disabled}>
          <legend>{copy.insurance}</legend>
          <p className="muted">Optional. Blank fields stay unknown.</p>
          <label>
            Insurer
            <input maxLength={200} value={insurer} onChange={(e) => setInsurer(e.target.value)} />
          </label>
          <label>
            Policy number
            <input maxLength={100} value={policy} onChange={(e) => setPolicy(e.target.value)} />
          </label>
          {real ? (
            <PhoneField label={copy.tpaPhone} value={tpaPhone} onChange={setTpaPhone} />
          ) : (
            <label>
              {copy.tpaPhone}
              <input
                maxLength={32}
                pattern={fictionalPhonePattern}
                title={copy.phoneTitle}
                value={tpaPhone}
                onChange={(e) => setTpaPhone(e.target.value)}
              />
            </label>
          )}
        </fieldset>
        <button className="primary" disabled={disabled}>
          Save profile
        </button>
      </form>
      <hr />
      <h3>Emergency contacts</h3>
      <p className="muted">{copy.contactsHelp}</p>
      {contacts.length > 1 && (
        <p className="muted">
          Contacts are called in this order, and the Today page shows the first two. In the
          emergency view, ambulance contacts come first, then the others in this order.
        </p>
      )}
      <p className="visually-hidden" role="status">
        {moved?.note}
      </p>
      <form
        className="group-form"
        ref={contactForm}
        onSubmit={(e) => {
          e.preventDefault();
          setNotice('');
          const problem = contactsProblem(contacts, real);
          if (problem) {
            p.onError(problem);
            return;
          }
          void save(
            base + '/emergency-contacts',
            'PUT',
            {
              contacts: contacts.map(({ verifiedAt: _verifiedAt, otherPhones, ...c }, i) => {
                // Extra numbers left blank are not saved.
                const other = (otherPhones ?? []).filter((n) => !phoneBlank(n));
                return { ...c, ...(other.length ? { otherPhones: other } : {}), priority: i + 1 };
              }),
            },
            g.version,
          );
        }}
      >
        {contacts.map((c, i) => (
          <fieldset key={c.id || i} disabled={disabled} data-contact={i}>
            <legend>Contact {i + 1}</legend>
            {contacts.length > 1 && (
              <div className="actions contact-order">
                <button
                  type="button"
                  data-move="-1"
                  disabled={disabled || i === 0}
                  aria-label={
                    'Move contact ' +
                    (i + 1) +
                    (c.name.trim() ? ' (' + c.name.trim() + ')' : '') +
                    ' up'
                  }
                  onClick={() => move(i, -1)}
                >
                  Move up
                </button>
                <button
                  type="button"
                  data-move="1"
                  disabled={disabled || i === contacts.length - 1}
                  aria-label={
                    'Move contact ' +
                    (i + 1) +
                    (c.name.trim() ? ' (' + c.name.trim() + ')' : '') +
                    ' down'
                  }
                  onClick={() => move(i, 1)}
                >
                  Move down
                </button>
              </div>
            )}
            <label>
              Name
              <input
                required
                maxLength={200}
                value={c.name}
                onChange={(e) => update(i, 'name', e.target.value)}
              />
            </label>
            <label>
              Category
              <select value={c.category} onChange={(e) => update(i, 'category', e.target.value)}>
                {['DOCTOR', 'HOSPITAL', 'AMBULANCE', 'FAMILY', 'INSURANCE'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {real ? (
              <PhoneField
                label={copy.contactPhone}
                value={c.phone}
                onChange={(v) => update(i, 'phone', v)}
                allowPublic
                required
              />
            ) : (
              <label>
                {copy.contactPhone}
                <input
                  required
                  pattern={'112|108|102|' + fictionalPhonePattern}
                  title={copy.phoneTitle}
                  value={c.phone}
                  onChange={(e) => update(i, 'phone', e.target.value)}
                />
              </label>
            )}
            {real && (c.otherPhones ?? []).length > 0 && (
              <p className="muted">
                The Call button uses the first number. To use another one, press “Make default”
                beside it.
              </p>
            )}
            {real &&
              (c.otherPhones ?? []).map((n, k) => (
                <PhoneField
                  key={k}
                  label={copy.contactPhone + ' ' + (k + 2)}
                  value={n}
                  onChange={(v) => setOther(i, (o) => o.map((x, m) => (m === k ? v : x)))}
                  onRemove={() => setOther(i, (o) => o.filter((_, m) => m !== k))}
                  // Only a complete number can become the one that is called.
                  onDefault={
                    phoneBlank(n) || phoneProblem(n, true)
                      ? undefined
                      : () => {
                          setNotice('');
                          setContacts((x) =>
                            x.map((contact, j) =>
                              j === i ? withDefaultNumber(contact, k) : contact,
                            ),
                          );
                        }
                  }
                  allowPublic
                />
              ))}
            {real && (c.otherPhones ?? []).length < 4 && (
              <button
                type="button"
                className="link-button"
                disabled={disabled}
                onClick={() => setOther(i, (o) => [...o, '+91'])}
              >
                + Add another number
              </button>
            )}
            <p className="muted">
              {c.verifiedAt
                ? copy.contactConfirmed + new Date(c.verifiedAt).toLocaleString()
                : 'Unverified'}
            </p>
            {!contactsDirty &&
              c.id &&
              g.emergencyContacts.some(
                (x) =>
                  x.id === c.id &&
                  x.name === c.name &&
                  x.category === c.category &&
                  x.phone === c.phone &&
                  (x.otherPhones ?? []).join('|') === (c.otherPhones ?? []).join('|'),
              ) && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (window.confirm(copy.contactConfirmPrompt))
                      void save(
                        base + '/emergency-contacts/' + c.id + '/confirm',
                        'POST',
                        undefined,
                        g.version,
                      );
                  }}
                >
                  {c.verifiedAt ? copy.reconfirmContact : copy.confirmContact}
                </button>
              )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setNotice('');
                setContacts((x) => x.filter((_, j) => j !== i));
              }}
            >
              Remove contact
            </button>
          </fieldset>
        ))}
        <div className="actions">
          <button
            type="button"
            disabled={disabled || contacts.length >= 50}
            onClick={() => {
              setNotice('');
              setContacts((x) => [
                ...x,
                { name: '', category: 'DOCTOR', phone: real ? '+91' : '', priority: x.length + 1 },
              ]);
            }}
          >
            Add contact
          </button>
          {/* Only when there is something to save: an added, edited or removed contact. */}
          {contactsDirty && (
            <button className="primary" disabled={disabled}>
              Save contacts
            </button>
          )}
        </div>
      </form>
      {uncertain && (
        <button
          className="primary"
          disabled={p.busy}
          onClick={safeHandler(p.onError, () =>
            save(uncertain.path, uncertain.method, uncertain.body, uncertain.version!),
          )}
        >
          Retry same request
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}

/**
 * An allergy or condition list: its record status, and for a listed one a row per entry with
 * what it is (allergen or condition) and its details (reaction, or notes).
 */
export function HealthList({
  title,
  kind,
  mode,
  setMode,
  value,
  setValue,
  disabled,
}: {
  title: string;
  kind: 'allergy' | 'condition';
  mode: string;
  setMode: (v: string) => void;
  value: HealthRow[];
  setValue: (v: HealthRow[]) => void;
  disabled: boolean;
}) {
  const copy = useWording(),
    name = useId();
  const allergy = kind === 'allergy',
    nameLabel = allergy ? 'Allergic to' : 'Condition',
    detailsLabel = allergy ? 'Reaction' : 'Details',
    rows = value.length ? value : healthRows(null);
  const change = (i: number, patch: Partial<HealthRow>) =>
    setValue(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset disabled={disabled}>
      <legend>{title}</legend>
      {/* Three answers side by side: "not sure" and "none" are different facts, and a list
          hid that difference behind a tap. The legend names the group for a screen reader. */}
      <div className="segmented segmented-fit">
        {listModes(copy.healthListSpecify).map((choice) => (
          <label
            key={choice.value}
            className={mode === choice.value ? 'segment selected' : 'segment'}
          >
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={mode === choice.value}
              aria-describedby={name + '-hint'}
              onChange={() => setMode(choice.value)}
            />
            {choice.label}
          </label>
        ))}
      </div>
      <p className="segmented-hint muted" id={name + '-hint'}>
        {listModeHint(mode, kind)}
      </p>
      {mode === 'list' && (
        <>
          {rows.map((r, i) => (
            <div className="health-row" key={i} role="group" aria-label={title + ' ' + (i + 1)}>
              <label>
                {nameLabel}
                <input
                  required={i === 0}
                  maxLength={200}
                  value={r.name}
                  placeholder={allergy ? copy.allergenPlaceholder : copy.conditionPlaceholder}
                  onChange={(e) => change(i, { name: e.target.value })}
                />
              </label>
              <label>
                {detailsLabel} <span className="muted">(optional)</span>
                <input
                  maxLength={500}
                  value={r.details}
                  placeholder={
                    allergy ? copy.reactionPlaceholder : copy.conditionDetailsPlaceholder
                  }
                  onChange={(e) => change(i, { details: e.target.value })}
                />
              </label>
              {rows.length > 1 && (
                <button
                  type="button"
                  aria-label={'Remove ' + (r.name.trim() || title.toLowerCase() + ' ' + (i + 1))}
                  onClick={() => setValue(rows.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {rows.length < 50 && (
            <button type="button" onClick={() => setValue([...rows, { name: '', details: '' }])}>
              {allergy ? 'Add another allergy' : 'Add another condition'}
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}
