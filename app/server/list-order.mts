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
