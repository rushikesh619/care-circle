// Client-side reading of a privacy request's state. The server is authoritative.
export type ExportView = 'NONE' | 'AVAILABLE' | 'CLOSED';
type RequestLike = { type: string; status: string; exportAvailableUntil?: string };

/** Whether the list shows a download button, a closed-window note, or nothing. */
export function exportView(r: RequestLike, now = new Date()): ExportView {
  if (!['ACCESS', 'EXPORT'].includes(r.type) || r.status !== 'RESOLVED' || !r.exportAvailableUntil)
    return 'NONE';
  const until = new Date(r.exportAvailableUntil);
  return Number.isFinite(+until) && +until > +now ? 'AVAILABLE' : 'CLOSED';
}
export const exportFileName = (id: string) => 'carecircle-export-' + id + '.json';
