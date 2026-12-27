// The Team page. One page: the people in the circle, then, for an administrator, the join
// requests waiting for an answer and the invitations. Nothing is edited in place: inviting,
// changing a role and saving an old code open in dialogs, and anything that takes access away
// asks first. Rules for labels, actions and the invitation request are in team-rules.mts.
import { useEffect, useId, useRef, useState } from 'react';
import type {
  AdminRedemption,
  ConsentSummary,
  Group,
  Invite,
  InviteCreated,
  Member,
} from './api-types';
import { isResponse, readResponse, type RequestBody } from './api-response';
import { teamErrorText, useCommand, type GroupProps } from './Groups';
import { InviteDialog, RememberCodeDialog, ShareInviteDialog } from './InviteDialog';
import { InviteCard } from './InviteCard';
import { JoinRequestCard } from './JoinRequestCard';
import { withListQuery } from './list-query.mts';
import { MemberCard } from './MemberCard';
import { MemberRoleDialog } from './MemberRoleDialog';
import { safeHandler } from './safe-handler';
import {
  careReceiverPlace,
  memberActions,
  requestName,
  searchMembers,
  sortMembers,
  waitingCount,
  type InviteAction,
  type InviteRequestBody,
  type MemberAction,
} from './team-rules.mts';
import { useConfirm } from './ui/Dialog';
import { EmptyState } from './ui/EmptyState';
import { Field } from './ui/Field';
import { Icon } from './ui/Icon';
import { Menu } from './ui/Menu';
import { SkeletonCards } from './ui/Skeleton';
import { useLatestCallback } from './use-latest-callback';

/** From this many people on, the roster gets a search field. */
const SEARCH_FROM = 9;
/** How long a row that just changed stays set apart. */
const FLASH_MS = 2500;

type ListKind = 'invites' | 'redemptions';

/** Two chips that choose between what needs attention and everything. */
function ShowChips({
  label,
  current,
  all,
  onChange,
}: {
  /** Names the pair for a screen reader. */
  label: string;
  /** What the first chip is called: "Waiting", "Open". */
  current: string;
  all: boolean;
  onChange: (all: boolean) => void;
}) {
  return (
    <div className="chip-row" role="group" aria-label={label}>
      <button
        type="button"
        className={all ? 'chip-toggle' : 'chip-toggle selected'}
        aria-pressed={!all}
        onClick={() => onChange(false)}
      >
        {current}
      </button>
      <button
        type="button"
        className={all ? 'chip-toggle selected' : 'chip-toggle'}
        aria-pressed={all}
        onClick={() => onChange(true)}
      >
        All
      </button>
    </div>
  );
}

export function Team(
  p: GroupProps & {
    group: Group;
    members: Member[];
    me: string;
    /** Who gave consent for the circle: decides whether its creator is the care recipient. */
    consent?: ConsentSummary | undefined;
    /** Date and time on the care circle's clock. */
    fmt: (v: unknown) => string;
    /** Says that something went through, where the page's messages are shown. */
    onNotice: (message: string) => void;
    /** Opens the Invite dialog when the page appears (from the getting-started list). */
    startInvite?: boolean;
    onStarted?: () => void;
  },
) {
  const admin = p.group.role === 'PRIMARY_ADMIN',
    base = '/groups/' + p.group.id,
    origin = window.location.origin,
    circleName = p.group.recipient.name;
  const ids = { members: useId(), requests: useId(), invites: useId() };
  const [invites, setInvites] = useState<Invite[]>([]),
    [requests, setRequests] = useState<AdminRedemption[]>([]),
    [nextInvites, setNextInvites] = useState<string | null>(null),
    [nextRequests, setNextRequests] = useState<string | null>(null),
    [allInvites, setAllInvites] = useState(false),
    [allRequests, setAllRequests] = useState(false),
    [loaded, setLoaded] = useState(false),
    [loading, setLoading] = useState(false),
    [failed, setFailed] = useState(false),
    [drawn, setDrawn] = useState(() => Date.now());
  const [search, setSearch] = useState(''),
    [inviting, setInviting] = useState(false),
    [roleFor, setRoleFor] = useState(''),
    [rememberFor, setRememberFor] = useState(''),
    [shared, setShared] = useState<{ invite: Invite; code: string } | null>(null),
    [flash, setFlash] = useState('');
  const { run, uncertain } = useCommand(p);
  const { confirm, dialog: question } = useConfirm();
  const live = useRef(true),
    seq = useRef(0);

  async function load(more?: ListKind) {
    if (!admin) return;
    const stamp = ++seq.current;
    setLoading(true);
    try {
      if (!more || more === 'invites') {
        const r = await readResponse(
          p.request,
          'InvitePage',
          withListQuery(base + '/invites?limit=20', {
            sort: 'newest',
            values: allInvites ? {} : { status: 'PENDING' },
          }) + (more && nextInvites ? '&cursor=' + encodeURIComponent(nextInvites) : ''),
        );
        if (!live.current || stamp !== seq.current) return;
        setInvites((prev) => (more ? [...prev, ...r.items] : r.items));
        setNextInvites(r.nextCursor);
      }
      if (!more || more === 'redemptions') {
        const r = await readResponse(
          p.request,
          'AdminRedemptionPage',
          withListQuery(base + '/redemptions?limit=20', {
            sort: 'newest',
            values: allRequests ? {} : { status: 'PENDING_APPROVAL' },
          }) + (more && nextRequests ? '&cursor=' + encodeURIComponent(nextRequests) : ''),
        );
        if (!live.current || stamp !== seq.current) return;
        setRequests((prev) => (more ? [...prev, ...r.items] : r.items));
        setNextRequests(r.nextCursor);
      }
      setFailed(false);
      setLoaded(true);
      setDrawn(Date.now());
    } catch (e) {
      if (!live.current || stamp !== seq.current) return;
      setFailed(true);
      setLoaded(true);
      p.onError(teamErrorText(e));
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
  }, [p.group.id, admin, allInvites, allRequests, loadLatest]);
  // Someone may have asked to join while this window was in the background.
  useEffect(() => {
    if (!admin) return;
    const look = () => {
      if (document.visibilityState === 'visible') void loadLatest();
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [admin, loadLatest]);
  const started = useLatestCallback(() => p.onStarted?.());
  useEffect(() => {
    if (!p.startInvite) return;
    if (admin) setInviting(true);
    started();
  }, [p.startInvite, admin, started]);
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(''), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  /**
   * Sends one change. Resolves to the server's answer once it went through, after the circle
   * and the two lists have been read again; to undefined when it did not (the reason has
   * been shown).
   */
  async function action(
    path: string,
    method: string,
    body?: RequestBody,
    version?: number,
    done?: string,
  ) {
    const r = await run(path, method, body, version);
    if (!r || !live.current) return undefined;
    if (done) p.onNotice(done);
    // Showing a code changes nothing, so there is nothing to read again.
    if (!path.endsWith('/reveal')) {
      await p.onChanged();
      if (live.current) await load();
    }
    return r.result;
  }
  const issued = (result: unknown): InviteCreated | null =>
    isResponse('InviteCreated', result) ? result : null;

  const disabled = p.busy || !!uncertain;
  const me = p.members.find((m) => m.userId === p.me),
    roleMember = p.members.find((m) => m.userId === roleFor),
    rememberInvite = invites.find((i) => i.id === rememberFor);
  const facts = { members: p.members, invites, consent: p.consent };
  const roster = searchMembers(sortMembers(p.members), search),
    waiting = waitingCount(requests);

  async function memberAction(m: Member, what: MemberAction) {
    if (what === 'role') return setRoleFor(m.userId);
    if (what === 'promote') {
      const agreed = await confirm({
        title: 'Make ' + m.name + ' an administrator?',
        message:
          m.name +
          ' will be able to invite and remove people, change roles and manage every care record. You stay an administrator.',
        confirmLabel: 'Make administrator',
      });
      if (!agreed) return;
      const r = await action(
        base + '/transfer-admin',
        'POST',
        { userId: m.userId },
        p.group.version,
        m.name + ' is now an administrator.',
      );
      if (r !== undefined) setFlash(m.userId);
      return;
    }
    const agreed = await confirm({
      title: 'Remove ' + m.name + '?',
      message:
        m.name +
        ' loses access to this care circle at once, and their open handovers become unassigned. They can be invited again later.',
      confirmLabel: 'Remove ' + m.name,
      tone: 'danger',
    });
    if (agreed)
      await action(
        base + '/members/' + m.userId,
        'DELETE',
        undefined,
        m.version,
        m.name + ' was removed from the circle.',
      );
  }
  async function leave() {
    if (!me) return;
    const agreed = await confirm({
      title: 'Leave this care circle?',
      message:
        'You lose access to its records at once, and your open handovers become unassigned. To come back you need a new invitation.',
      confirmLabel: 'Leave care circle',
      tone: 'danger',
    });
    if (agreed)
      await action(base + '/leave', 'POST', undefined, me.version, 'You left the care circle.');
  }
  async function inviteAction(i: Invite, what: InviteAction) {
    const path = base + '/invites/' + i.id;
    if (what === 'remember') return setRememberFor(i.id);
    if (what === 'share') {
      const made = issued(await action(path + '/reveal', 'POST'));
      if (made) setShared({ invite: made.invite, code: made.token });
      return;
    }
    if (what === 'rotate') {
      const agreed = await confirm({
        title: 'Replace this code?',
        message:
          'Everyone who has the old code or link will need the new one. Requests already approved, the number of uses and the expiry stay as they are.',
        confirmLabel: 'Replace code',
      });
      if (!agreed) return;
      const made = issued(
        await action(
          path + '/rotate',
          'POST',
          undefined,
          i.version,
          'Code replaced. The old code and link no longer work.',
        ),
      );
      if (made) setShared({ invite: made.invite, code: made.token });
      return;
    }
    const agreed = await confirm({
      title: 'Revoke this invitation?',
      message: i.email
        ? 'The link sent to ' + i.email + ' stops working. You can invite them again.'
        : 'The code and its link stop working. People already approved stay in the circle.',
      confirmLabel: 'Revoke invitation',
      tone: 'danger',
    });
    if (agreed) await action(path, 'DELETE', undefined, i.version, 'Invitation revoked.');
  }
  async function decide(r: AdminRedemption, approve: boolean) {
    const name = requestName(r),
      path = base + '/redemptions/' + r.id + '/decision';
    if (approve) {
      const answer = await action(
        path,
        'POST',
        { approve: true },
        r.version,
        name + ' was approved and can open the circle now.',
      );
      if (answer !== undefined) setFlash(r.userId);
      return;
    }
    const agreed = await confirm({
      title: 'Reject this request?',
      message:
        name +
        ' is not added to the circle and is not told why. They can ask again while the invitation is open.',
      confirmLabel: 'Reject request',
      tone: 'danger',
    });
    if (agreed) await action(path, 'POST', { approve: false }, r.version, 'Request rejected.');
  }
  async function retry() {
    if (!uncertain) return;
    const made = issued(
      await action(
        uncertain.path,
        uncertain.method,
        uncertain.body,
        uncertain.version,
        'Done. The change went through.',
      ),
    );
    // An invitation whose answer was lost: show the code it made, as the dialog would have.
    if (made && !inviting) setShared({ invite: made.invite, code: made.token });
  }
  const inviteButton = (label: string) => (
    <button type="button" className="primary" disabled={disabled} onClick={() => setInviting(true)}>
      <Icon name="plus" size={18} />
      {label}
    </button>
  );
  const listProblem = (what: string) => (
    <EmptyState
      picture="failed"
      title={what + ' could not be loaded'}
      action={
        <button type="button" disabled={loading} onClick={safeHandler(p.onError, () => load())}>
          Try again
        </button>
      }
    >
      Check your connection.
    </EmptyState>
  );
  return (
    <div className="stack team-page">
      {uncertain && (
        <div className="card team-unconfirmed" role="alert">
          <div>
            <strong>The last change was not confirmed</strong>
            <p>
              The answer did not arrive. Try again: the same request is sent, so nothing is done
              twice.
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={p.busy}
            onClick={safeHandler(p.onError, retry)}
          >
            Try again
          </button>
        </div>
      )}
      <section className="card team-section" aria-labelledby={ids.members}>
        <div className="section-head">
          <div>
            <h2 id={ids.members}>Care team</h2>
            <p className="muted team-count">
              {p.members.length === 1 ? '1 person' : p.members.length + ' people'} in this circle
            </p>
          </div>
          <div className="actions">
            {admin && p.members.length > 1 && inviteButton('Invite')}
            {me && (
              <Menu
                trigger={<Icon name="more" />}
                triggerLabel="More team actions"
                menuLabel="Team actions"
                groups={[
                  {
                    items: [
                      {
                        id: 'leave',
                        label: 'Leave care circle',
                        tone: 'danger',
                        onSelect: () => void leave(),
                      },
                    ],
                  },
                ]}
                align="end"
                disabled={disabled}
                className="team-row-menu"
              />
            )}
          </div>
        </div>
        {p.members.length >= SEARCH_FROM && (
          <Field label="Search name">
            {(control) => (
              <input
                {...control}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Member name"
              />
            )}
          </Field>
        )}
        <ul className="team-list">
          {roster.map((m) => (
            <MemberCard
              key={m.userId}
              member={m}
              you={m.userId === p.me}
              actions={memberActions(m, { userId: p.me, admin })}
              disabled={disabled}
              changed={flash === m.userId}
              onAction={(what) => void memberAction(m, what)}
            />
          ))}
        </ul>
        {!roster.length && <p className="muted">No one in the team matches “{search.trim()}”.</p>}
        {admin && p.members.length === 1 && (
          <EmptyState
            picture="team"
            title="It’s just you so far"
            action={inviteButton('Invite someone')}
          >
            Invite family and caregivers, so that everyone sees the same plan.
          </EmptyState>
        )}
      </section>
      {admin && (
        <>
          <section className="card team-section" aria-labelledby={ids.requests}>
            <div className="section-head">
              <h2 id={ids.requests}>
                Join requests
                {waiting > 0 && (
                  <span className="count-pill">
                    {waiting}
                    <span className="visually-hidden"> waiting</span>
                  </span>
                )}
              </h2>
              <div className="actions">
                <ShowChips
                  label="Which join requests to show"
                  current="Waiting"
                  all={allRequests}
                  onChange={setAllRequests}
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={safeHandler(p.onError, () => load())}
                >
                  Refresh
                </button>
              </div>
            </div>
            {!loaded ? (
              <SkeletonCards count={1} label="Loading join requests" />
            ) : requests.length ? (
              <ul className={'team-list' + (loading ? ' is-refreshing' : '')}>
                {requests.map((r) => (
                  <JoinRequestCard
                    key={r.id}
                    request={r}
                    disabled={disabled}
                    onDecide={(approve) => void decide(r, approve)}
                  />
                ))}
              </ul>
            ) : failed ? (
              listProblem('Join requests')
            ) : (
              <EmptyState
                picture="team"
                title={allRequests ? 'No join requests yet' : 'No one is waiting'}
              >
                People who use a code or link you shared appear here for you to approve.
              </EmptyState>
            )}
            {nextRequests && (
              <button
                type="button"
                disabled={loading}
                onClick={safeHandler(p.onError, () => load('redemptions'))}
              >
                Load more requests
              </button>
            )}
          </section>
          <section className="card team-section" aria-labelledby={ids.invites}>
            <div className="section-head">
              <h2 id={ids.invites}>Invitations</h2>
              <ShowChips
                label="Which invitations to show"
                current="Open"
                all={allInvites}
                onChange={setAllInvites}
              />
            </div>
            {!loaded ? (
              <SkeletonCards count={2} label="Loading invitations" />
            ) : invites.length ? (
              <ul className={'team-list' + (loading ? ' is-refreshing' : '')}>
                {invites.map((i) => (
                  <InviteCard
                    key={i.id}
                    invite={i}
                    now={drawn}
                    fmt={p.fmt}
                    disabled={disabled}
                    onAction={(what) => void inviteAction(i, what)}
                  />
                ))}
              </ul>
            ) : failed ? (
              listProblem('Invitations')
            ) : (
              <EmptyState
                picture="invitations"
                title={allInvites ? 'No invitations yet' : 'No open invitations'}
                action={inviteButton('Invite a member')}
              >
                An invitation lasts 72 hours.
              </EmptyState>
            )}
            {nextInvites && (
              <button
                type="button"
                disabled={loading}
                onClick={safeHandler(p.onError, () => load('invites'))}
              >
                Load more invitations
              </button>
            )}
          </section>
        </>
      )}
      {question}
      {inviting && (
        <InviteDialog
          place={careReceiverPlace(facts)}
          circleName={circleName}
          origin={origin}
          fmt={p.fmt}
          disabled={p.busy}
          create={async (body: InviteRequestBody) =>
            issued(await action(base + '/invites', 'POST', body))
          }
          onError={p.onError}
          onClose={() => setInviting(false)}
        />
      )}
      {roleMember && (
        <MemberRoleDialog
          key={roleMember.userId + ':' + roleMember.version}
          member={roleMember}
          place={careReceiverPlace(facts, roleMember.userId)}
          disabled={p.busy}
          save={async (body) => {
            const r = await action(
              base + '/members/' + roleMember.userId,
              'PATCH',
              body,
              roleMember.version,
              'Role saved for ' + roleMember.name + '.',
            );
            if (r !== undefined) setFlash(roleMember.userId);
            return r !== undefined;
          }}
          onError={p.onError}
          onClose={() => setRoleFor('')}
        />
      )}
      {rememberInvite && (
        <RememberCodeDialog
          disabled={p.busy}
          save={async (code) =>
            (await action(
              base + '/invites/' + rememberInvite.id + '/remember',
              'POST',
              { token: code },
              rememberInvite.version,
              'Code saved. “Share code” shows it from now on.',
            )) !== undefined
          }
          onError={p.onError}
          onClose={() => setRememberFor('')}
        />
      )}
      {shared && (
        <ShareInviteDialog
          invite={shared.invite}
          code={shared.code}
          origin={origin}
          circleName={circleName}
          fmt={p.fmt}
          onError={p.onError}
          onClose={() => setShared(null)}
        />
      )}
    </div>
  );
}
