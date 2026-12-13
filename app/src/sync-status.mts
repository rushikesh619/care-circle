export function syncRevision(value: unknown): string {
  if (!value || typeof value !== 'object') throw new Error('INVALID_SYNC_STATUS');
  const row = value as Record<string, unknown>;
  if (
    !Number.isInteger(row.membershipVersion) ||
    Number(row.membershipVersion) < 1 ||
    (row.revision !== null &&
      (typeof row.revision !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          row.revision,
        )))
  )
    throw new Error('INVALID_SYNC_STATUS');
  return String(row.membershipVersion) + ':' + (row.revision ?? '');
}
