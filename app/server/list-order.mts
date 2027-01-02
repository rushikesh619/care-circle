// Named sort options for list endpoints. Clients choose by name (`?sort=newest`); the server maps
// the name to an indexed field and direction, so arbitrary field sorting is never exposed.
import { ensure } from './rules.mts';

export type ListOrder = { field: string; order: 1 | -1 };

export function listOrder<K extends string>(
  raw: unknown,
  options: Record<K, ListOrder>,
  fallback: K,
): ListOrder {
  if (raw === undefined) return options[fallback];
  const choice =
    typeof raw === 'string' ? new Map<string, ListOrder>(Object.entries(options)).get(raw) : null;
  ensure(choice, 400, 'INVALID_REQUEST');
  return choice;
}

/** Handover list orders. The default keeps the original scheduled-date descending order. */
export const taskOrders = {
  newest: { field: '_id', order: -1 },
  'scheduled-desc': { field: 'scheduledAt', order: -1 },
  'scheduled-asc': { field: 'scheduledAt', order: 1 },
} satisfies Record<string, ListOrder>;
export type TaskOrder = keyof typeof taskOrders;

/** Newest/oldest orders on one time field (or `_id`, whose ObjectIds are time-ordered). */
export const dateOrders = (field: string) =>
  ({
    newest: { field, order: -1 },
    oldest: { field, order: 1 },
  }) satisfies Record<string, ListOrder>;
export type DateSort = 'newest' | 'oldest';

/** Optional enum query value; anything outside `values` is a 400. */
export function enumParam<V extends string>(raw: unknown, values: readonly V[]): V | undefined {
  if (raw === undefined || raw === '') return undefined;
  const found = values.find((v) => v === raw);
  ensure(found !== undefined, 400, 'INVALID_REQUEST');
  return found;
}

/** Case-insensitive substring match with every regex metacharacter escaped. */
export function textSearch(raw: unknown, max = 100): { $regex: string; $options: 'i' } | undefined {
  if (raw === undefined || raw === '') return undefined;
  ensure(typeof raw === 'string' && raw.length <= max, 400, 'INVALID_REQUEST');
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return { $regex: trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
}

/**
 * Canonical text of a list request's own query (cursor and limit excluded), signed into
 * cursors so a cursor issued for one sort or filter cannot be replayed against another.
 */
export function queryFingerprint(query: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(query)
      .filter((k) => k !== 'cursor' && k !== 'limit')
      .sort()
      .map((k) => [k, query[k]]),
  );
}

export const inviteStatuses = ['PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED'] as const;
/** Stored invites stay PENDING after expiry; the read model reports them as EXPIRED. */
export function inviteStatusFilter(
  status: (typeof inviteStatuses)[number],
  now: Date,
): Record<string, unknown> {
  if (status === 'PENDING') return { status: 'PENDING', expiresAt: { $gt: now } };
  if (status === 'EXPIRED')
    return { $or: [{ status: 'EXPIRED' }, { status: 'PENDING', expiresAt: { $lte: now } }] };
  return { status };
}

/** Entity types the audit trail records (the `aggregate` argument of audited events). */
export const auditEntityTypes = [
  'GROUP',
  'MEMBERSHIP',
  'INVITE',
  'TASK',
  'MEDICATION',
  'DOSE',
  'DOCUMENT',
  'TIMELINE',
  'NOTIFICATION',
] as const;

export const redemptionStatuses = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'] as const;
export const notificationStates = ['UNREAD', 'READ', 'RESOLVED'] as const;
export const privacyStatuses = ['PENDING', 'IN_REVIEW', 'RESOLVED', 'REJECTED'] as const;
export const privacyTypes = ['ACCESS', 'EXPORT', 'RECTIFY', 'DELETE', 'WITHDRAW'] as const;
