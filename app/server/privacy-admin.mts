// Operator review of privacy requests (pilot: the only reviewer is a person at this terminal).
//   npm run privacy-admin -- list [--status PENDING|IN_REVIEW|RESOLVED|REJECTED] [--limit 50]
//   npm run privacy-admin -- show <requestId>
//   npm run privacy-admin -- review <requestId>
//   npm run privacy-admin -- reject <requestId> --note "<reason shown to the requester>"
//   npm run privacy-admin -- resolve <requestId> [--note "..."] [--name "<corrected name>"] [--dry-run]
// resolve: ACCESS/EXPORT open a 72-hour download window in the app; RECTIFY applies --name and/or
// records --note; DELETE (and WITHDRAW with no circle) soft-deletes the account; WITHDRAW with a
// circle withdraws that circle's consent. Prints ids, names and masked e-mail addresses only.
import mongoose from 'mongoose';
import { connect, oid, tx } from './db.mts';
import { includingDeleted } from './data-store.mts';
import { Fault } from './rules.mts';
import { idText } from './domain-types.mts';
import type { GroupRow, MemberRow, UserRow } from './http-types.mts';
import {
  CircleBlocked,
  exportState,
  rejectRequest,
  resolutionKind,
  resolveRequest,
  reviewRequest,
  type PrivacyRow,
} from './privacy-fulfilment.mts';

export type Command = {
  action: 'list' | 'show' | 'review' | 'reject' | 'resolve';
  id?: string;
  status?: string;
  limit: number;
  note?: string;
  name?: string;
  dryRun: boolean;
};
const actions = ['list', 'show', 'review', 'reject', 'resolve'];
const statuses = ['PENDING', 'IN_REVIEW', 'RESOLVED', 'REJECTED'];

/** Parses the operator's arguments; throws a plain Error with the usage problem. */
export function parseCommand(argv: string[]): Command {
  const [action, ...rest] = argv;
  if (!action || !actions.includes(action))
    throw new Error('Usage: list | show | review | reject | resolve');
  const cmd: Command = { action: action as Command['action'], limit: 50, dryRun: false };
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--dry-run') cmd.dryRun = true;
    else if (arg === '--status' || arg === '--limit' || arg === '--note' || arg === '--name') {
      const value = rest[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(arg + ' needs a value');
      if (arg === '--status') {
        if (!statuses.includes(value))
          throw new Error('--status must be one of ' + statuses.join(', '));
        cmd.status = value;
      } else if (arg === '--limit') {
        cmd.limit = Number(value);
        if (!Number.isInteger(cmd.limit) || cmd.limit < 1 || cmd.limit > 500)
          throw new Error('--limit must be 1 to 500');
      } else if (arg === '--note') cmd.note = value;
      else cmd.name = value;
    } else if (arg.startsWith('--')) throw new Error('Unknown option ' + arg);
    else positional.push(arg);
  }
  if (action === 'list') {
    if (positional.length) throw new Error('list takes no request id');
  } else {
    if (positional.length !== 1 || !/^[a-fA-F0-9]{24}$/.test(positional[0]))
      throw new Error(action + ' needs one 24-hex request id');
    cmd.id = positional[0];
  }
  if (action === 'reject' && !cmd.note) throw new Error('reject needs --note');
  if (action !== 'resolve' && action !== 'reject' && cmd.note)
    throw new Error('--note only with resolve or reject');
  if (action !== 'resolve' && cmd.name) throw new Error('--name only with resolve');
  if (action !== 'resolve' && cmd.dryRun) throw new Error('--dry-run only with resolve');
  return cmd;
}
/** `a***@example.test`: enough to recognise an address, never the whole of it. */
export const maskEmail = (email: string | undefined) => {
  if (!email) return '(none)';
  const [local, domain] = email.split('@');
  return (local ?? '').slice(0, 1) + '***@' + (domain ?? '');
};
const when = (d: Date | undefined | null) => (d ? d.toISOString() : '-');

// Runs only as the executable, so tests can import the parser without touching a database.
if (/privacy-admin\.m[tj]s$/.test(process.argv[1] ?? '')) {
  let cmd: Command;
  try {
    cmd = parseCommand(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  const db = await connect();
  const requests = db.collection<PrivacyRow>('privacy_requests');
  const line = (r: PrivacyRow) =>
    [
      idText(r._id),
      r.type.padEnd(8),
      r.status.padEnd(9),
      'requested ' + when(r.requestedAt),
      r.groupId ? 'circle ' + idText(r.groupId) : 'account',
    ].join('  ');
  try {
    if (cmd.action === 'list') {
      const rows = await requests
        .find(cmd.status ? { status: cmd.status } : {})
        .sort({ requestedAt: 1, _id: 1 })
        .limit(cmd.limit)
        .toArray();
      if (!rows.length)
        console.log('No privacy requests' + (cmd.status ? ' with status ' + cmd.status : '') + '.');
      for (const r of rows) console.log(line(r));
    } else {
      const id = oid(cmd.id);
      const row = await requests.findOne({ _id: id });
      if (!row) throw new Fault(404, 'RESOURCE_NOT_FOUND');
      if (cmd.action === 'show') {
        // A resolved deletion leaves a soft-deleted requester; show it rather than "not found".
        const user = await includingDeleted(db.collection<UserRow>('users')).findOne({
          _id: row.userId,
        });
        const memberships = await db
          .collection<MemberRow>('group_memberships')
          .find({ userId: row.userId, removedAt: null })
          .toArray();
        const groups = await db
          .collection<GroupRow>('care_groups')
          .find({ _id: { $in: memberships.map((m) => m.groupId) } }, { projection: { name: 1 } })
          .toArray();
        const names = new Map(groups.map((g) => [idText(g._id), g.name]));
        console.log(line(row));
        console.log('  effect on resolve: ' + resolutionKind(row));
        console.log('  details: ' + (row.details ?? '(none)'));
        console.log(
          '  version ' +
            row.version +
            ', resolved ' +
            when(row.resolvedAt) +
            ', note: ' +
            (row.note ?? '(none)'),
        );
        if (row.exportAvailableUntil)
          console.log('  export ' + exportState(row) + ' until ' + when(row.exportAvailableUntil));
        console.log(
          '  requester: ' +
            (user
              ? idText(user._id) +
                ' "' +
                user.name +
                '" ' +
                maskEmail(user.emailNormalized) +
                (user.isDeleted ? ' (deleted)' : user.disabledAt ? ' (disabled)' : '')
              : '(account not found)'),
        );
        for (const m of memberships)
          console.log(
            '  member of ' +
              idText(m.groupId) +
              ' "' +
              (names.get(idText(m.groupId)) ?? '?') +
              '" as ' +
              m.role,
          );
      } else if (cmd.action === 'review') {
        const next = await tx((s) => reviewRequest(db, s, row));
        console.log(line(next));
      } else if (cmd.action === 'reject') {
        const next = await tx((s) => rejectRequest(db, s, row, cmd.note ?? ''));
        console.log(line(next));
      } else {
        // A dry run performs every step inside the transaction, then aborts it by throwing.
        class DryRun extends Error {
          readonly result: Awaited<ReturnType<typeof resolveRequest>>;
          constructor(result: Awaited<ReturnType<typeof resolveRequest>>) {
            super('dry run');
            this.result = result;
          }
        }
        const result = await tx(async (s) => {
          const r = await resolveRequest(db, s, row, { note: cmd.note, name: cmd.name });
          if (cmd.dryRun) throw new DryRun(r);
          return r;
        }).catch((e: unknown) => {
          if (e instanceof DryRun) return e.result;
          throw e;
        });
        console.log(
          (cmd.dryRun ? 'DRY RUN, nothing written. Would resolve: ' : 'Resolved: ') +
            line(result.request),
        );
        console.log('  ' + result.kind + ' ' + JSON.stringify(result.outcome));
      }
    }
  } catch (e) {
    if (e instanceof CircleBlocked)
      console.error(
        'Refused: ' +
          e.code +
          ' (circle ' +
          idText(e.groupId) +
          '). Appoint another admin there first; nothing was changed.',
      );
    else if (e instanceof Fault) console.error('Refused: ' + e.code + '. Nothing was changed.');
    else throw e;
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
