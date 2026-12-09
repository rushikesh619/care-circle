import React, { useEffect, useRef, useState } from 'react';
type Row = Record<string, any>;
type Request = (path: string, options?: RequestInit) => Promise<any>;
type Props = {
  request: Request;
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
const roles = ['FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT'];
const description = (e: unknown) =>
  e instanceof Error
    ? e.message === 'MFA_CONFIRMATION_CANCELLED'
      ? 'Authenticator confirmation cancelled. No action was submitted.'
      : e.message === 'INVITE_SECRET_NOT_REPLAYABLE'
        ? 'The code was already replaced or created. Refresh invitations and generate a new code if needed.'
        : e.message === 'MFA_REQUIRED'
          ? 'Authenticator confirmation is required.'
          : e.message.replaceAll('_', ' ')
    : 'Request failed';
type Command = { path: string; method: string; body?: Row; version?: number; key: string };
function useCommand(p: Props) {
  const [uncertain, setUncertain] = useState<Command | null>(null),
    lock = useRef(false);
  async function run(path: string, method: string, body?: Row, version?: number) {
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
export function RedeemInvite(p: Props) {
  const [token, setToken] = useState(''),
    [notice, setNotice] = useState('');
  const { run, uncertain } = useCommand(p);
  async function redeem() {
    const r = await run('/invites/accept', 'POST', { token: token.trim() });
    if (!r) return;
    setToken('');
    setNotice(
      r.result.status === 'APPROVED'
        ? 'Invitation accepted. Your care circle is available.'
        : r.result.status === 'PENDING_APPROVAL'
          ? 'Request sent. Wait for an administrator to approve, then refresh your care circles.'
          : 'This request was rejected.',
    );
    await p.onChanged();
  }
  return (
    <article className="card">
      <h2>Join a care circle</h2>
      <p className="muted">
        Enter an invitation token from your care circle administrator. Multi-use invitations require
        approval.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <label>
          Invitation token
          <input
            type="password"
            value={token}
            minLength={43}
            maxLength={43}
            required
            autoComplete="off"
            disabled={p.busy || !!uncertain}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <button className="primary" disabled={p.busy || (!uncertain && token.trim().length !== 43)}>
          {uncertain ? 'Retry same request' : 'Join circle'}
        </button>
      </form>
      {notice && <p role="status">{notice}</p>}
      <button disabled={p.busy || !!uncertain} onClick={() => p.onChanged()}>
        Refresh my care circles
      </button>
    </article>
  );
}
export function TeamManagement(p: Props & { group: Row; members: Row[]; me: string }) {
  const admin = p.group.role === 'PRIMARY_ADMIN',
    base = '/groups/' + p.group.id;
  const [invites, setInvites] = useState<Row[]>([]),
    [requests, setRequests] = useState<Row[]>([]),
    [nextInvites, setNextInvites] = useState<string | null>(null),
    [nextRequests, setNextRequests] = useState<string | null>(null);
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
        const r = await p.request(
          base +
            '/invites?limit=20' +
            (kind && nextInvites ? '&cursor=' + encodeURIComponent(nextInvites) : ''),
        );
        if (!live.current || stamp !== seq.current) return;
        setInvites((prev) => (kind ? [...prev, ...r.items] : r.items));
        setNextInvites(r.nextCursor);
        setRevealed((prev) => {
          const known = r.items.find((i: Row) => i.id === prev?.id);
          return known &&
            (known.status !== 'PENDING' || known.version !== prev?.version || !known.canRevealCode)
            ? null
            : prev;
        });
      }
      if (!kind || kind === 'redemptions') {
        const r = await p.request(
          base +
            '/redemptions?limit=20' +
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
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
      seq.current++;
    };
  }, [p.group.id, admin]);
  async function action(path: string, method: string, body?: Row, version?: number) {
    const r = await run(path, method, body, version);
    if (!r || !live.current) return;
    if (r.result?.token) {
      setRevealed({
        id: r.result.invite.id,
        version: r.result.invite.version,
        code: r.result.token,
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
    if (path.endsWith('/reveal') && r.result?.invite) {
      setInvites((xs) => xs.map((i) => (i.id === r.result.invite.id ? r.result.invite : i)));
      return;
    }
    await p.onChanged();
    if (live.current) await load();
  }
  const disabled = p.busy || !!uncertain || loading;
  const me = p.members.find((m) => m.userId === p.me);
  return (
    <div className="stack">
      <article className="card">
        <h2>Care team</h2>
        {p.members.map((m) => (
          <div className="team-entry" key={m.userId}>
            <div className="member">
              <span className="avatar">{m.name.slice(0, 1)}</span>
              <div>
                <strong>
                  {m.name}
                  {m.userId === p.me ? ' (you)' : ''}
                </strong>
                <p>
                  {labels[m.role]} · {m.relationLabel}
                </p>
              </div>
            </div>
            {admin && m.userId !== p.me && (
              <MemberActions
                key={m.userId + ':' + m.version}
                member={m}
                disabled={disabled}
                onSave={(b) => action(base + '/members/' + m.userId, 'PATCH', b, m.version)}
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
            <p className="muted">
              Invitations expire after 72 hours. Single-use invitations are bound to a verified test
              email; multi-use invitations require administrator approval.
            </p>
            <form
              className="group-form"
              onSubmit={(e) => {
                e.preventDefault();
                void action(base + '/invites', 'POST', {
                  role,
                  relationLabel: relation,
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
              <label>
                Relationship
                <input
                  required
                  maxLength={100}
                  disabled={disabled}
                  value={relation}
                  onChange={(e) => setRelation(e.target.value)}
                  placeholder="Fictional family or caregiver"
                />
              </label>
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
                  Intended test email
                  <input
                    type="email"
                    required
                    disabled={disabled}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="member@example.test"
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
              <button disabled={disabled} onClick={() => load()}>
                Refresh
              </button>
            </div>
            {invites.length ? (
              invites.map((i) => (
                <div className="team-entry" key={i.id}>
                  <strong>
                    {labels[i.role]} · {i.relationLabel}
                  </strong>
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
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(revealed.code);
                                    setMessage('Token copied. Share it privately.');
                                  } catch {
                                    setMessage('Copy unavailable; select the code manually.');
                                  }
                                }}
                              >
                                Copy code
                              </button>
                              <button onClick={() => setRevealed(null)}>Hide code</button>
                            </>
                          ) : (
                            <button
                              disabled={disabled}
                              onClick={() => action(base + '/invites/' + i.id + '/reveal', 'POST')}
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
                                <input
                                  type="password"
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
              <p>{loading ? 'Loading…' : 'No invitations.'}</p>
            )}
            {nextInvites && (
              <button disabled={disabled} onClick={() => load('invites')}>
                Load more invitations
              </button>
            )}
          </article>
          <article className="card">
            <h2>Join requests</h2>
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
                        onClick={() =>
                          action(
                            base + '/redemptions/' + r.id + '/decision',
                            'POST',
                            { approve: true },
                            r.version,
                          )
                        }
                      >
                        Approve
                      </button>
                      <button
                        disabled={disabled}
                        onClick={() =>
                          action(
                            base + '/redemptions/' + r.id + '/decision',
                            'POST',
                            { approve: false },
                            r.version,
                          )
                        }
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <p>{loading ? 'Loading…' : 'No requests.'}</p>
            )}
            {nextRequests && (
              <button disabled={disabled} onClick={() => load('redemptions')}>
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
            onClick={() =>
              action(uncertain.path, uncertain.method, uncertain.body, uncertain.version)
            }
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
  member: Row;
  disabled: boolean;
  onSave: (b: Row) => void;
  onRemove: () => void;
  onPromote: () => void;
}) {
  const [role, setRole] = useState(member.role),
    [relation, setRelation] = useState(member.relationLabel);
  return (
    <form
      className="group-form member-actions"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ role, relationLabel: relation });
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
      <label>
        Relationship
        <input
          required
          maxLength={100}
          value={relation}
          disabled={disabled}
          onChange={(e) => setRelation(e.target.value)}
        />
      </label>
      <div className="actions">
        <button disabled={disabled || (role === member.role && relation === member.relationLabel)}>
          Save member
        </button>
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
export function GroupProfile(p: Props & { group: Row }) {
  const g = p.group,
    base = '/groups/' + g.id;
  const [allergyMode, setAllergyMode] = useState(
      g.recipient.allergies == null ? 'unknown' : g.recipient.allergies.length ? 'list' : 'none',
    ),
    [allergies, setAllergies] = useState((g.recipient.allergies || []).join('\n')),
    [conditionMode, setConditionMode] = useState(
      g.recipient.chronicConditions == null
        ? 'unknown'
        : g.recipient.chronicConditions.length
          ? 'list'
          : 'none',
    ),
    [conditions, setConditions] = useState((g.recipient.chronicConditions || []).join('\n'));
  const [name, setName] = useState(g.name),
    [recipient, setRecipient] = useState(g.recipient.name),
    [blood, setBlood] = useState(g.recipient.bloodGroup || 'UNKNOWN'),
    [hospital, setHospital] = useState(g.preferredHospital || ''),
    [contacts, setContacts] = useState<Row[]>(g.emergencyContacts || []),
    [notice, setNotice] = useState('');
  const { run, uncertain } = useCommand(p);
  async function save(path: string, method: string, body: Row | undefined, version: number) {
    const r = await run(path, method, body, version);
    if (r) {
      if (r.result?.emergencyContacts) setContacts(r.result.emergencyContacts);
      setNotice('Saved successfully.');
      await p.onChanged();
    }
  }
  function update(i: number, k: 'name' | 'category' | 'phone', v: string) {
    setContacts((x) => x.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  }
  const disabled = p.busy || !!uncertain;
  const list = (mode: string, value: string) =>
    mode === 'unknown'
      ? null
      : mode === 'none'
        ? []
        : value
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean);
  const healthValid = (mode: string, value: string) =>
    mode !== 'list' ||
    (list(mode, value)!.length > 0 &&
      list(mode, value)!.length <= 50 &&
      list(mode, value)!.every((x) => x.length <= 200));
  const contactsDirty = JSON.stringify(contacts) !== JSON.stringify(g.emergencyContacts || []);
  return (
    <details className="card">
      <summary className="group-summary">Edit recipient and emergency contacts</summary>
      <p className="muted">
        Synthetic records only. Do not enter real patient details or telephone numbers.
      </p>
      <form
        className="group-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!healthValid(allergyMode, allergies) || !healthValid(conditionMode, conditions)) {
            p.onError('Enter 1–50 items, one per line, at most 200 characters each.');
            return;
          }
          void save(
            base,
            'PATCH',
            {
              name,
              recipient: {
                name: recipient,
                bloodGroup: blood,
                allergies: list(allergyMode, allergies),
                chronicConditions: list(conditionMode, conditions),
              },
              preferredHospital: hospital.trim() || null,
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
          Fictional recipient name
          <input
            required
            maxLength={200}
            value={recipient}
            disabled={disabled}
            onChange={(e) => setRecipient(e.target.value)}
          />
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
          mode={allergyMode}
          setMode={setAllergyMode}
          value={allergies}
          setValue={setAllergies}
          disabled={disabled}
        />
        <HealthList
          title="Conditions"
          mode={conditionMode}
          setMode={setConditionMode}
          value={conditions}
          setValue={setConditions}
          disabled={disabled}
        />
        <label>
          Fictional hospital
          <input
            maxLength={200}
            value={hospital}
            disabled={disabled}
            onChange={(e) => setHospital(e.target.value)}
          />
        </label>
        <button className="primary" disabled={disabled}>
          Save profile
        </button>
      </form>
      <hr />
      <h3>Emergency contacts</h3>
      <p className="muted">
        For testing use reserved fictional numbers +12025550100 through +12025550199. Public
        112/108/102 must be labeled “Public…” and set to Ambulance. Save each contact, then use
        Confirm test contact to attest to the saved fictional details. This is not telephone
        ownership verification and these are not dial links.
      </p>
      <form
        className="group-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(
            base + '/emergency-contacts',
            'PUT',
            {
              contacts: contacts.map(({ verifiedAt, verifiedBy, ...c }, i) => ({
                ...c,
                priority: i + 1,
              })),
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
            <label>
              Test phone
              <input
                required
                value={c.phone}
                onChange={(e) => update(i, 'phone', e.target.value)}
              />
            </label>
            <p className="muted">
              {c.verifiedAt
                ? 'Test confirmed ' + new Date(c.verifiedAt).toLocaleString()
                : 'Unverified'}
            </p>
            {!contactsDirty &&
              c.id &&
              g.emergencyContacts.some(
                (x: Row) =>
                  x.id === c.id && ['name', 'category', 'phone'].every((k) => x[k] === c[k]),
              ) && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (
                      window.confirm(
                        'Confirm that these saved fictional contact details have been reviewed? This does not verify phone ownership.',
                      )
                    )
                      void save(
                        base + '/emergency-contacts/' + c.id + '/confirm',
                        'POST',
                        undefined,
                        g.version,
                      );
                  }}
                >
                  {c.verifiedAt ? 'Reconfirm test contact' : 'Confirm test contact'}
                </button>
              )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => setContacts((x) => x.filter((_, j) => j !== i))}
            >
              Remove contact
            </button>
          </fieldset>
        ))}
        <div className="actions">
          <button
            type="button"
            disabled={disabled || contacts.length >= 50}
            onClick={() =>
              setContacts((x) => [
                ...x,
                { name: '', category: 'DOCTOR', phone: '', priority: x.length + 1 },
              ])
            }
          >
            Add contact
          </button>
          <button className="primary" disabled={disabled}>
            Save contacts
          </button>
        </div>
      </form>
      {uncertain && (
        <button
          className="primary"
          disabled={p.busy}
          onClick={() => save(uncertain.path, uncertain.method, uncertain.body, uncertain.version!)}
        >
          Retry same request
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}

function HealthList({
  title,
  mode,
  setMode,
  value,
  setValue,
  disabled,
}: {
  title: string;
  mode: string;
  setMode: (v: string) => void;
  value: string;
  setValue: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>{title}</legend>
      <label>
        Record status
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="unknown">Unknown / not recorded</option>
          <option value="none">None known</option>
          <option value="list">Specify fictional details</option>
        </select>
      </label>
      {mode === 'list' && (
        <label>
          {title} (one per line)
          <textarea
            rows={3}
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Fictional test entry"
          />
        </label>
      )}
    </fieldset>
  );
}
