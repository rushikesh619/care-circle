// Inviting people to a care circle, in a dialog with two steps: who and how, then what was
// made. A code or link to share is the first choice: the administrator passes it on and answers
// each request. Invite by email is the second: one address or several, each person gets their
// own email and joins without approval. Also here: the panel that shows a code and its link, the
// dialog that shows it again later, and the form for an invitation made before codes were kept.
import { useId, useState, type FormEvent } from 'react';
import type { Invite, InviteCreated, InviteIssued } from './api-types';
import { useWording } from './app-mode-store';
import { InviteQr } from './InviteQr';
import { PasswordInput } from './PasswordInput';
import { needsRelationship } from './relationship.mts';
import { safeHandler } from './safe-handler';
import {
  careReceiverNote,
  deliveryPill,
  deliverySummary,
  inviteLink,
  inviteProblem,
  inviteRequest,
  MAX_SHARED_USES,
  MIN_SHARED_USES,
  offeredRoles,
  roleHints,
  roleLabel,
  shareText,
  type CareReceiverPlace,
  type InviteDraft,
  type InviteRequestBody,
} from './team-rules.mts';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { FormDialog } from './ui/FormDialog';
import { Icon } from './ui/Icon';
import { useDiscardGuard } from './ui/use-discard-guard';

const recipient = 'CARE_RECIPIENT';

/** Copies text for the person and says so; where copying is blocked, says what to do instead. */
function useCopy() {
  const [said, setSaid] = useState('');
  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(done);
    } catch {
      setSaid('Copying is not available here. Select the text and copy it yourself.');
    }
  }
  return { said, copy };
}

/**
 * A code and its link, with Copy and Share. The link opens the app with the code in the part
 * of the address that is sent to no server; the code is the fallback to type or paste.
 */
export function InviteCodePanel({
  code,
  origin,
  circleName,
  qr = false,
  onError,
}: {
  code: string;
  /** Where this app is served from, for the link. */
  origin: string;
  /**
   * Also show the link as a QR code, with "Save as image": for a code to share only. An
   * invitation by email belongs to one address and is sent by the app, so it has none.
   */
  qr?: boolean;
  /** Who the circle cares for, for the sentence in the share sheet. */
  circleName: string;
  onError: (message: string) => void;
}) {
  const wording = useWording();
  const { said, copy } = useCopy();
  const link = inviteLink(origin, code);
  async function share() {
    const text = shareText(circleName, link, code, wording.productName);
    try {
      await navigator.share({ title: 'Invitation to a care circle', text });
    } catch (e) {
      // Closing the share sheet without choosing is not a failure.
      if (e instanceof DOMException && e.name === 'AbortError') return;
      await copy(text, 'Sharing was not available, so the invitation was copied instead.');
    }
  }
  return (
    <div className="invite-code-panel">
      <Field label="Invitation link" hint="Opens the app with nothing to type.">
        {(control) => (
          <input
            {...control}
            type="text"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
          />
        )}
      </Field>
      <div className="actions">
        <button
          type="button"
          className="primary"
          onClick={safeHandler(onError, () => copy(link, 'Link copied. Send it privately.'))}
        >
          <Icon name="copy" size={18} />
          Copy link
        </button>
        {typeof navigator.share === 'function' && (
          <button type="button" onClick={safeHandler(onError, share)}>
            <Icon name="share" size={18} />
            Share
          </button>
        )}
      </div>
      {qr && <InviteQr origin={origin} code={code} />}
      <p className="invite-code-label">
        Or the code, to paste under “I have an invitation” or “Join with an invitation”:
      </p>
      <code className="setup-key invite-code-shown">{code}</code>
      <div className="actions">
        <button
          type="button"
          onClick={safeHandler(onError, () => copy(code, 'Code copied. Send it privately.'))}
        >
          Copy code
        </button>
      </div>
      {said && (
        <p className="muted" role="status">
          {said}
        </p>
      )}
    </div>
  );
}

/** Every invitation a create request issued; older servers answer with the first only. */
const issuedBy = (created: InviteCreated): InviteIssued[] =>
  created.invites?.length ? created.invites : [{ invite: created.invite, token: created.token }];

function SentList({
  issued,
  origin,
  onError,
}: {
  issued: InviteIssued[];
  origin: string;
  onError: (message: string) => void;
}) {
  const { said, copy } = useCopy();
  return (
    <>
      <p role="status" className="invite-summary">
        {deliverySummary(issued)}
      </p>
      <ul className="invite-sent-list">
        {issued.map((x) => {
          const pill = deliveryPill(x.delivery),
            address = x.invite.email ?? 'Invitation';
          return (
            <li key={x.invite.id}>
              <span className="invite-sent-address">{address}</span>
              <span className={'status tone-' + pill.tone}>{pill.label}</span>
              {!pill.sent && (
                <button
                  type="button"
                  aria-label={'Copy link for ' + address}
                  onClick={safeHandler(onError, () =>
                    copy(
                      inviteLink(origin, x.token),
                      'Link for ' + address + ' copied. Send it to them privately.',
                    ),
                  )}
                >
                  Copy link
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {said && (
        <p className="muted" role="status">
          {said}
        </p>
      )}
      <p className="muted">
        Each person gets an email of their own. It names you and the circle and shows nobody else. A
        link works only for the account with that email address, and that person joins without
        waiting for approval.
      </p>
    </>
  );
}

export function InviteDialog({
  place,
  circleName,
  origin,
  fmt,
  disabled,
  create,
  onError,
  onClose,
}: {
  /** Why the care recipient's place is taken; null while it is open. */
  place: CareReceiverPlace;
  circleName: string;
  origin: string;
  fmt: (v: unknown) => string;
  /** The page cannot send anything right now. */
  disabled: boolean;
  /** Sends the request; resolves to what was created, or null when it did not go through. */
  create: (body: InviteRequestBody) => Promise<InviteCreated | null>;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const wording = useWording();
  const name = useId();
  const [draft, setDraft] = useState<InviteDraft>({
      role: 'FAMILY_MEMBER',
      relation: '',
      how: 'code',
      people: 'one',
      uses: 5,
      addresses: '',
    }),
    [tried, setTried] = useState(false),
    [sending, setSending] = useState(false),
    [created, setCreated] = useState<InviteCreated | null>(null);
  const set = (change: Partial<InviteDraft>) => setDraft((d) => ({ ...d, ...change }));
  const roles = offeredRoles(place),
    single = draft.role === recipient,
    problem = tried ? inviteProblem(draft) : null,
    locked = disabled || sending;
  const { requestClose, question } = useDiscardGuard(
    !created && (draft.relation.trim() !== '' || draft.addresses.trim() !== ''),
    onClose,
  );
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked) return;
    setTried(true);
    if (inviteProblem(draft)) return;
    setSending(true);
    try {
      const result = await create(inviteRequest(draft));
      if (result) setCreated(result);
    } finally {
      setSending(false);
    }
  }
  if (created) {
    const issued = issuedBy(created),
      emailed = issued.some((x) => x.invite.email !== undefined);
    return (
      <Dialog
        title={emailed ? 'Invitations created' : 'Share this invitation'}
        errors
        onClose={onClose}
      >
        {emailed ? (
          <SentList issued={issued} origin={origin} onError={onError} />
        ) : (
          <>
            <p>
              Send this to {created.invite.maxUses > 1 ? 'the people' : 'the person'} you are
              inviting.{' '}
              {created.invite.maxUses > 1
                ? 'Up to ' + created.invite.maxUses + ' people can use it. '
                : ''}
              Each request appears under Join requests for you to approve. It works until{' '}
              {fmt(created.invite.expiresAt)}.
            </p>
            <InviteCodePanel
              code={created.token}
              origin={origin}
              circleName={circleName}
              qr
              onError={onError}
            />
          </>
        )}
        <div className="actions ui-dialog-actions">
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );
  }
  const sendLabel =
    draft.how === 'email' ? (sending ? 'Sending…' : 'Send invitation') : 'Create invitation';
  return (
    <Dialog title="Invite a member" errors busy={sending} onClose={requestClose}>
      {question}
      <form className="group-form care-form invite-form" onSubmit={safeHandler(onError, submit)}>
        <fieldset className="segmented segmented-stack" disabled={locked}>
          <legend>Who are you inviting?</legend>
          {roles.map((role) => (
            <label key={role} className={draft.role === role ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name={name + '-role'}
                value={role}
                checked={draft.role === role}
                onChange={() => set({ role })}
              />
              <span className="segment-text">
                <strong>{roleLabel(role)}</strong>
                <small>{roleHints[role]}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {place && <p className="muted segmented-hint">{careReceiverNote(place)}</p>}
        {needsRelationship(draft.role) && (
          <Field label="Relationship to recipient">
            {(control) => (
              <input
                {...control}
                required
                maxLength={100}
                disabled={locked}
                value={draft.relation}
                onChange={(e) => set({ relation: e.target.value })}
                placeholder={single ? 'Self' : 'For example, daughter'}
              />
            )}
          </Field>
        )}
        <fieldset className="segmented segmented-stack" disabled={locked}>
          <legend>How do you want to invite them?</legend>
          <label className={draft.how === 'code' ? 'segment selected' : 'segment'}>
            <input
              type="radio"
              name={name + '-how'}
              value="code"
              checked={draft.how === 'code'}
              onChange={() => set({ how: 'code' })}
            />
            <span className="segment-text">
              <strong>Share a code or link</strong>
              <small>You pass it on yourself, and approve each person who uses it.</small>
            </span>
          </label>
          <label className={draft.how === 'email' ? 'segment selected' : 'segment'}>
            <input
              type="radio"
              name={name + '-how'}
              value="email"
              checked={draft.how === 'email'}
              onChange={() => set({ how: 'email' })}
            />
            <span className="segment-text">
              <strong>Invite by email</strong>
              <small>
                {wording.productName} emails each person their own link. They join without approval.
              </small>
            </span>
          </label>
        </fieldset>
        {draft.how === 'code' && !single && (
          <fieldset className="segmented segmented-fit" disabled={locked}>
            <legend>How many people will use it?</legend>
            {(['one', 'several'] as const).map((people) => (
              <label
                key={people}
                className={draft.people === people ? 'segment selected' : 'segment'}
              >
                <input
                  type="radio"
                  name={name + '-people'}
                  value={people}
                  checked={draft.people === people}
                  onChange={() => set({ people })}
                />
                <span>{people === 'one' ? 'One person' : 'Several people'}</span>
              </label>
            ))}
          </fieldset>
        )}
        {draft.how === 'code' && !single && draft.people === 'several' && (
          <Field
            label="Number of people"
            hint={'From ' + MIN_SHARED_USES + ' to ' + MAX_SHARED_USES + '. Each uses it once.'}
            problem={problem?.field === 'uses' ? problem.text : undefined}
          >
            {(control) => (
              <input
                {...control}
                type="number"
                inputMode="numeric"
                min={MIN_SHARED_USES}
                max={MAX_SHARED_USES}
                required
                disabled={locked}
                value={Number.isFinite(draft.uses) ? draft.uses : ''}
                onChange={(e) => set({ uses: e.target.valueAsNumber })}
              />
            )}
          </Field>
        )}
        {draft.how === 'email' && (
          <Field
            label={single ? wording.inviteEmailOne : wording.inviteEmail}
            hint={
              single
                ? 'Only the account with this address can use the invitation.'
                : 'One per line, or separated by commas. Each person gets their own email; nobody sees who else was invited.'
            }
            problem={problem?.field === 'addresses' ? problem.text : undefined}
          >
            {(control) =>
              single ? (
                <input
                  {...control}
                  type="email"
                  autoComplete="off"
                  disabled={locked}
                  value={draft.addresses}
                  onChange={(e) => set({ addresses: e.target.value })}
                  placeholder={wording.inviteEmailPlaceholder}
                />
              ) : (
                <textarea
                  {...control}
                  rows={4}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={locked}
                  value={draft.addresses}
                  onChange={(e) => set({ addresses: e.target.value })}
                  placeholder={wording.inviteEmailPlaceholder}
                />
              )
            }
          </Field>
        )}
        <p className="muted">{wording.inviteHelp}</p>
        <div className="actions ui-dialog-actions">
          <button type="button" disabled={sending} onClick={requestClose}>
            Cancel
          </button>
          <button className="primary" disabled={locked}>
            {sendLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Shows an open invitation's code and link again, after the server has handed the code back. */
export function ShareInviteDialog({
  invite,
  code,
  origin,
  circleName,
  fmt,
  onError,
  onClose,
}: {
  invite: Invite;
  code: string;
  origin: string;
  circleName: string;
  fmt: (v: unknown) => string;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Share this invitation" errors onClose={onClose}>
      <p>
        {invite.email
          ? 'This invitation works only for the account with the address ' +
            invite.email +
            '. That person joins without approval.'
          : 'Whoever uses this sends a request that you approve or reject under Join requests.'}{' '}
        It works until {fmt(invite.expiresAt)}.
      </p>
      <InviteCodePanel
        code={code}
        origin={origin}
        circleName={circleName}
        qr={!invite.email}
        onError={onError}
      />
      <div className="actions ui-dialog-actions">
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}

/**
 * For an invitation from before codes were kept: its creator types the original code, so that
 * it can be shown again later. The code itself is not changed.
 */
export function RememberCodeDialog({
  disabled,
  save,
  onError,
  onClose,
}: {
  disabled: boolean;
  save: (code: string) => Promise<boolean>;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  return (
    <FormDialog
      heading="Save the original code"
      dirty={code !== ''}
      close={onClose}
      send={() => save(code.trim())}
      confirmLabel="Save code"
      disabled={disabled}
      onError={onError}
    >
      <p className="muted">
        This invitation was made before codes could be shown again. If the person you invited still
        has the original code, enter it here unchanged and it can be shown again later.
      </p>
      <label>
        Existing invitation code
        <PasswordInput
          autoComplete="off"
          required
          minLength={43}
          maxLength={43}
          value={code}
          disabled={disabled}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}
