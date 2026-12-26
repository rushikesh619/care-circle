import { safeHandler } from './safe-handler';
import { useDataMode, useWording } from './app-mode-store';
import { fictionalPhonePattern } from './app-mode.mts';
import { PhoneField } from './PhoneField';
import { PasswordInput } from './PasswordInput';
import { phoneBlank, phoneProblem } from './phone-rules.mts';
import { contactsProblem } from './contact-rules.mts';
import { needsRelationship, relationshipFields, roleSummary } from './relationship.mts';
import { useEffect, useId, useRef, useState } from 'react';
import type { Group, Member, Invite, AdminRedemption, Contact } from './api-types';
import {
  parseResponse,
  isResponse,
  readResponse,
  type ApiRequest,
  type RequestBody,
} from './api-response';
import { useLatestCallback } from './use-latest-callback';
import { ListControls } from './ListControls';
import { emptyFilters, filterLocal, withListQuery, type ListFilters } from './list-query.mts';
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
import { Field } from './ui/Field';
type ContactDraft = Omit<Contact, 'category'> & { category: string };
type Props = {
  request: ApiRequest;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onError: (s: string) => void;
  onChanged: () => Promise<void>;
};
const labels: Record<string, string> = {
  PRIMARY_ADMIN: 'Primary admin',
  FAMILY_MEMBER: 'Family member',
  CAREGIVER: 'Caregiver',
  CARE_RECIPIENT: 'Care recipient',
};
/** Team roster default: names A to Z (the toolbar's 'oldest' slot), no filters. */
const memberDefaults: ListFilters = { sort: 'oldest', values: {} };
const roles = ['FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT'];
const description = (e: unknown) =>
  e instanceof Error
    ? e.message === 'MFA_CONFIRMATION_CANCELLED'
      ? 'Authenticator confirmation cancelled. No action was submitted.'
      : e.message === 'INVITE_SECRET_NOT_REPLAYABLE'
        ? 'The code was already replaced or created. Refresh invitations and generate a new code if needed.'
        : e.message === 'MFA_REQUIRED'
          ? 'Authenticator confirmation is required.'
          : e.message === 'VALIDATION_FAILED'
            ? 'Not saved. Some details were not accepted. Check what you entered and try again.'
            : e.message.replaceAll('_', ' ')
    : 'Request failed';
type Command = { path: string; method: string; body?: RequestBody; version?: number; key: string };
function useCommand(p: Props) {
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
          'Result not confirmed. Retry the same request below before making another change.',
        );
      } else {
        setUncertain(null);
        p.onError(description(e));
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
 */
export function RedeemInvite(p: Props & { onWaiting?: (() => void) | undefined }) {
  const [code, setCode] = useState(''),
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
    <article className="card">
      <h2>Care team</h2>
      <p className="muted" role="status">
        Offline copy from {syncedAt}. Invitations, role changes and removals need a connection.
      </p>
      {members.length ? (
        members.map((m) => (
          <div className="team-entry" key={m.userId}>
            <div className="member">
              <span className="avatar">{m.name.slice(0, 1)}</span>
              <div>
                <strong>
                  {m.name}
                  {m.userId === me ? ' (you)' : ''}
                </strong>
                <p>{roleSummary(labels[m.role], m.role, m.relationLabel)}</p>
              </div>
            </div>
          </div>
        ))
      ) : (
        <p>The last snapshot did not include the team. Reconnect to see it.</p>
      )}
    </article>
  );
}
export function TeamManagement(p: Props & { group: Group; members: Member[]; me: string }) {
  const copy = useWording();
  const admin = p.group.role === 'PRIMARY_ADMIN',
    base = '/groups/' + p.group.id;
  const [invites, setInvites] = useState<Invite[]>([]),
    [requests, setRequests] = useState<AdminRedemption[]>([]),
    [nextInvites, setNextInvites] = useState<string | null>(null),
    [nextRequests, setNextRequests] = useState<string | null>(null),
    [inviteFilters, setInviteFilters] = useState<ListFilters>(emptyFilters),
    [requestFilters, setRequestFilters] = useState<ListFilters>(emptyFilters),
    [memberFilters, setMemberFilters] = useState<ListFilters>(memberDefaults);
  const [role, setRole] = useState('CAREGIVER'),
    [relation, setRelation] = useState(''),
    [uses, setUses] = useState(1),
    [email, setEmail] = useState(''),
    [revealed, setRevealed] = useState<{ id: string; version: number; code: string } | null>(null),
    [rememberId, setRememberId] = useState(''),
    [rememberCode, setRememberCode] = useState(''),
    [message, setMessage] = useState(''),
    [loading, setLoading] = useState(false);
  const { run, uncertain } = useCommand(p);
  const live = useRef(true),
    seq = useRef(0);
  async function load(kind?: 'invites' | 'redemptions') {
    if (!admin) return;
    const stamp = ++seq.current;
    setLoading(true);
    try {
      if (!kind || kind === 'invites') {
        const r = await readResponse(
          p.request,
          'InvitePage',
          withListQuery(base + '/invites?limit=20', inviteFilters) +
            (kind && nextInvites ? '&cursor=' + encodeURIComponent(nextInvites) : ''),
        );
        if (!live.current || stamp !== seq.current) return;
        setInvites((prev) => (kind ? [...prev, ...r.items] : r.items));
        setNextInvites(r.nextCursor);
        setRevealed((prev) => {
          const known = r.items.find((i) => i.id === prev?.id);
          return known &&
            (known.status !== 'PENDING' || known.version !== prev?.version || !known.canRevealCode)
            ? null
            : prev;
        });
      }
      if (!kind || kind === 'redemptions') {
        const r = await readResponse(
          p.request,
          'AdminRedemptionPage',
          withListQuery(base + '/redemptions?limit=20', requestFilters) +
            (kind && nextRequests ? '&cursor=' + encodeURIComponent(nextRequests) : ''),
        );
        if (!live.current || stamp !== seq.current) return;
        setRequests((prev) => (kind ? [...prev, ...r.items] : r.items));
        setNextRequests(r.nextCursor);
      }
    } catch (e) {
      if (live.current) p.onError(description(e));
    } finally {
      if (live.current && stamp === seq.current) setLoading(false);
    }
  }
  const loadLatest = useLatestCallback(load);
  useEffect(() => {
    const sequence = seq;
    live.current = true;
    void loadLatest();
    return () => {
      live.current = false;
      sequence.current++;
    };
  }, [p.group.id, admin, inviteFilters, requestFilters, loadLatest]);
  async function action(path: string, method: string, body?: RequestBody, version?: number) {
    const r = await run(path, method, body, version);
    if (!r || !live.current) return;
    const revealedResult = isResponse('InviteCreated', r.result) ? r.result : null;
    if (revealedResult) {
      setRevealed({
        id: revealedResult.invite.id,
        version: revealedResult.invite.version,
        code: revealedResult.token,
      });
      setMessage('Invitation code available in its row. Share privately.');
    } else {
      if (method === 'DELETE')
        setRevealed((prev) => (prev && path === base + '/invites/' + prev.id ? null : prev));
      setMessage('Change confirmed.');
    }
    if (path.endsWith('/remember')) {
      setRememberId('');
      setRememberCode('');
    }
    if (path.endsWith('/reveal') && revealedResult) {
      setInvites((xs) =>
        xs.map((i) => (i.id === revealedResult.invite.id ? revealedResult.invite : i)),
      );
      return;
    }
    await p.onChanged();
    if (live.current) await load();
  }
  const disabled = p.busy || !!uncertain || loading;
  const me = p.members.find((m) => m.userId === p.me);
  // The roster is small and returned whole, so it is filtered and sorted in the browser.
  const shownMembers = filterLocal(p.members, {
    text: memberFilters.values.q,
    fields: (m) => [m.name, m.relationLabel ?? ''],
    match: (m) => !memberFilters.values.role || m.role === memberFilters.values.role,
    sortKey: (m) => m.name,
    descending: memberFilters.sort === 'newest',
  });
  return (
    <div className="stack">
      <article className="card">
        <h2>Care team</h2>
        <ListControls
          label="Filter and sort the care team"
          value={memberFilters}
          onChange={setMemberFilters}
          defaults={memberDefaults}
          sortLabels={{ oldest: 'Name A to Z', newest: 'Name Z to A' }}
          fields={[
            { kind: 'search', key: 'q', label: 'Search name', placeholder: 'Member name' },
            {
              kind: 'select',
              key: 'role',
              label: 'Role',
              options: Object.entries(labels).map(([value, label]) => ({ value, label })),
            },
          ]}
        />
        {shownMembers.map((m) => (
          <div className="team-entry" key={m.userId}>
            <div className="member">
              <span className="avatar">{m.name.slice(0, 1)}</span>
              <div>
                <strong>
                  {m.name}
                  {m.userId === p.me ? ' (you)' : ''}
                </strong>
                <p>{roleSummary(labels[m.role], m.role, m.relationLabel)}</p>
              </div>
            </div>
            {admin && m.userId !== p.me && (
              <MemberActions
                key={m.userId + ':' + m.version}
                member={m}
                disabled={disabled}
                onSave={safeHandler(p.onError, (b) =>
                  action(base + '/members/' + m.userId, 'PATCH', b, m.version),
                )}
                onRemove={() => {
                  if (window.confirm('Remove this member and release their open assignments?'))
                    void action(base + '/members/' + m.userId, 'DELETE', undefined, m.version);
                }}
                onPromote={() => {
                  if (
                    window.confirm(
                      'Grant this family member administrator access? You will remain an administrator.',
                    )
                  )
                    void action(
                      base + '/transfer-admin',
                      'POST',
                      { userId: m.userId },
                      p.group.version,
                    );
                }}
              />
            )}
          </div>
        ))}
        {!shownMembers.length && <p>No team members match this filter.</p>}
        {me && (
          <button
            className="danger-outline"
            disabled={disabled}
            onClick={() => {
              if (window.confirm('Leave this care circle? Your open assignments will be released.'))
                void action(base + '/leave', 'POST', undefined, me.version);
            }}
          >
            Leave care circle
          </button>
        )}
      </article>
      {admin && (
        <>
          <article className="card">
            <h2>Invite a member</h2>
            <p className="muted">{copy.inviteHelp}</p>
            <form
              className="group-form"
              onSubmit={(e) => {
                e.preventDefault();
                void action(base + '/invites', 'POST', {
                  role,
                  ...relationshipFields(role, relation),
                  maxUses: uses,
                  ...(uses === 1 ? { intendedIdentifier: email } : {}),
                });
              }}
            >
              <label>
                Role
                <select value={role} disabled={disabled} onChange={(e) => setRole(e.target.value)}>
                  {roles.map((x) => (
                    <option key={x} value={x}>
                      {labels[x]}
                    </option>
                  ))}
                </select>
              </label>
              {needsRelationship(role) && (
                <label>
                  Relationship to recipient
                  <input
                    required
                    maxLength={100}
                    disabled={disabled}
                    value={relation}
                    onChange={(e) => setRelation(e.target.value)}
                    placeholder={role === 'CARE_RECIPIENT' ? 'Self' : 'For example, daughter'}
                  />
                </label>
              )}
              <label>
                Maximum uses
                <input
                  type="number"
                  min={1}
                  max={10}
                  required
                  disabled={disabled}
                  value={uses}
                  onChange={(e) => setUses(Number(e.target.value))}
                />
              </label>
              {uses === 1 && (
                <label>
                  {copy.inviteEmail}
                  <input
                    type="email"
                    required
                    disabled={disabled}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={copy.inviteEmailPlaceholder}
                  />
                </label>
              )}
              <button className="primary" disabled={disabled}>
                Create invitation
              </button>
            </form>
          </article>
          <article className="card">
            <div className="section-head">
              <h2>Invitations</h2>
              <button disabled={disabled} onClick={safeHandler(p.onError, () => load())}>
                Refresh
              </button>
            </div>
            <ListControls
              label="Filter and sort invitations"
              value={inviteFilters}
              onChange={setInviteFilters}
              fields={[
                {
                  kind: 'select',
                  key: 'status',
                  label: 'Status',
                  options: ['PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED'],
                },
              ]}
            />
            {invites.length ? (
              invites.map((i) => (
                <div className="team-entry" key={i.id}>
                  <strong>{roleSummary(labels[i.role], i.role, i.relationLabel)}</strong>
                  <p>
                    {i.status.replaceAll('_', ' ')} · {i.usedCount}/{i.maxUses} uses · expires{' '}
                    {new Date(i.expiresAt).toLocaleString()}
                  </p>
                  {i.status === 'PENDING' && (
                    <>
                      <div className="actions">
                        {i.canRevealCode &&
                          (revealed !== null &&
                          revealed.id === i.id &&
                          revealed.version === i.version ? (
                            <>
                              <button
                                disabled={disabled}
                                onClick={safeHandler(p.onError, async () => {
                                  try {
                                    await navigator.clipboard.writeText(revealed.code);
                                    setMessage('Token copied. Share it privately.');
                                  } catch {
                                    setMessage('Copy unavailable; select the code manually.');
                                  }
                                })}
                              >
                                Copy code
                              </button>
                              <button onClick={() => setRevealed(null)}>Hide code</button>
                            </>
                          ) : (
                            <button
                              disabled={disabled}
                              onClick={safeHandler(p.onError, () =>
                                action(base + '/invites/' + i.id + '/reveal', 'POST'),
                              )}
                            >
                              Show code
                            </button>
                          ))}
                        {i.canRotateCode && (
                          <button
                            disabled={disabled}
                            onClick={() => {
                              if (
                                window.confirm(
                                  'Replace this code? Everyone with the old code will need the new one. Existing approvals, usage and expiry stay unchanged.',
                                )
                              )
                                void action(
                                  base + '/invites/' + i.id + '/rotate',
                                  'POST',
                                  undefined,
                                  i.version,
                                );
                            }}
                          >
                            {i.canRevealCode ? 'Replace code' : 'Generate new code'}
                          </button>
                        )}
                        <button
                          disabled={disabled}
                          onClick={() => {
                            if (window.confirm('Revoke this invitation?'))
                              void action(
                                base + '/invites/' + i.id,
                                'DELETE',
                                undefined,
                                i.version,
                              );
                          }}
                        >
                          Revoke
                        </button>
                      </div>
                      {i.canRevealCode &&
                        revealed !== null &&
                        revealed.id === i.id &&
                        revealed.version === i.version && (
                          <code className="setup-key">{revealed.code}</code>
                        )}
                      {i.canRotateCode && !i.canRevealCode && (
                        <div>
                          <p className="muted">
                            Legacy invitation: its code cannot be reconstructed. If a recipient
                            still has the original, save that code without changing it.
                          </p>
                          {rememberId === i.id ? (
                            <form
                              className="group-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void action(
                                  base + '/invites/' + i.id + '/remember',
                                  'POST',
                                  { token: rememberCode.trim() },
                                  i.version,
                                );
                              }}
                            >
                              <label>
                                Existing invitation code
                                <PasswordInput
                                  autoComplete="off"
                                  required
                                  minLength={43}
                                  maxLength={43}
                                  value={rememberCode}
                                  disabled={disabled}
                                  onChange={(e) => setRememberCode(e.target.value)}
                                />
                              </label>
                              <div className="actions">
                                <button className="primary" disabled={disabled}>
                                  Save existing code
                                </button>
                                <button
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => {
                                    setRememberId('');
                                    setRememberCode('');
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              disabled={disabled}
                              onClick={() => {
                                setRememberId(i.id);
                                setRememberCode('');
                              }}
                            >
                              Save existing code
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))
            ) : (
              <p>{loading ? 'Loading…' : 'No invitations match this filter.'}</p>
            )}
            {nextInvites && (
              <button disabled={disabled} onClick={safeHandler(p.onError, () => load('invites'))}>
                Load more invitations
              </button>
            )}
          </article>
          <article className="card">
            <h2>Join requests</h2>
            <ListControls
              label="Filter and sort join requests"
              value={requestFilters}
              onChange={setRequestFilters}
              fields={[
                {
                  kind: 'select',
                  key: 'status',
                  label: 'Status',
                  options: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'],
                },
              ]}
            />
            {requests.length ? (
              requests.map((r) => (
                <div className="team-entry" key={r.id}>
                  <strong>{r.name || 'Applicant details unavailable'}</strong>
                  {r.email && <p>{r.email}</p>}
                  <p className="muted">Account ID: {r.userId}</p>
                  <p>{r.status.replaceAll('_', ' ')}</p>
                  {r.status === 'PENDING_APPROVAL' && (
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={disabled}
                        onClick={safeHandler(p.onError, () =>
                          action(
                            base + '/redemptions/' + r.id + '/decision',
                            'POST',
                            { approve: true },
                            r.version,
                          ),
                        )}
                      >
                        Approve
                      </button>
                      <button
                        disabled={disabled}
                        onClick={safeHandler(p.onError, () =>
                          action(
                            base + '/redemptions/' + r.id + '/decision',
                            'POST',
                            { approve: false },
                            r.version,
                          ),
                        )}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <p>{loading ? 'Loading…' : 'No requests match this filter.'}</p>
            )}
            {nextRequests && (
              <button
                disabled={disabled}
                onClick={safeHandler(p.onError, () => load('redemptions'))}
              >
                Load more requests
              </button>
            )}
          </article>
        </>
      )}
      {uncertain && (
        <article className="card">
          <h2>Unconfirmed team action</h2>
          <button
            className="primary"
            disabled={p.busy}
            onClick={safeHandler(p.onError, () =>
              action(uncertain.path, uncertain.method, uncertain.body, uncertain.version),
            )}
          >
            Retry same request
          </button>
        </article>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
function MemberActions({
  member,
  disabled,
  onSave,
  onRemove,
  onPromote,
}: {
  member: Member;
  disabled: boolean;
  onSave: (b: RequestBody) => void;
  onRemove: () => void;
  onPromote: () => void;
}) {
  const [role, setRole] = useState<string>(member.role),
    [relation, setRelation] = useState(
      needsRelationship(member.role) ? (member.relationLabel ?? '') : '',
    );
  const unchanged =
    role === member.role &&
    (!needsRelationship(role) || relation.trim() === (member.relationLabel ?? ''));
  return (
    <form
      className="group-form member-actions"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ role, ...relationshipFields(role, relation) });
      }}
    >
      <label>
        Role
        <select value={role} disabled={disabled} onChange={(e) => setRole(e.target.value)}>
          {(member.role === 'PRIMARY_ADMIN' ? ['PRIMARY_ADMIN', ...roles] : roles).map((x) => (
            <option key={x} value={x}>
              {labels[x]}
            </option>
          ))}
        </select>
      </label>
      {needsRelationship(role) && (
        <label>
          Relationship to recipient
          <input
            required
            maxLength={100}
            value={relation}
            disabled={disabled}
            onChange={(e) => setRelation(e.target.value)}
          />
        </label>
      )}
      <div className="actions">
        <button disabled={disabled || unchanged}>Save member</button>
        {member.role === 'FAMILY_MEMBER' && (
          <button type="button" disabled={disabled} onClick={onPromote}>
            Make admin
          </button>
        )}
        <button type="button" className="danger-outline" disabled={disabled} onClick={onRemove}>
          Remove
        </button>
      </div>
    </form>
  );
}
export function GroupProfile(
  p: Props & {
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
    base = '/groups/' + g.id;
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
    [insurer, setInsurer] = useState(g.insurance?.provider || ''),
    [policy, setPolicy] = useState(g.insurance?.policyNumber || ''),
    [tpaPhone, setTpaPhone] = useState(g.insurance?.tpaPhone || ''),
    [contacts, setContacts] = useState<ContactDraft[]>(g.emergencyContacts || []),
    [notice, setNotice] = useState('');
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
      <form
        className="group-form"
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
          <fieldset key={c.id || i} disabled={disabled}>
            <legend>Contact {i + 1}</legend>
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
            {real &&
              (c.otherPhones ?? []).map((n, k) => (
                <PhoneField
                  key={k}
                  label={copy.contactPhone + ' ' + (k + 2)}
                  value={n}
                  onChange={(v) => setOther(i, (o) => o.map((x, m) => (m === k ? v : x)))}
                  onRemove={() => setOther(i, (o) => o.filter((_, m) => m !== k))}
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
