// The two ways a notification is marked read, shared by the inbox page and the header panel.
import { readResponse, type ApiRequest } from './api-response';
import type { Notification } from './api-types';
import type { CareCommand } from './CareModules';

export type NotificationReader = {
  request: ApiRequest;
  submit: (command: CareCommand) => Promise<boolean>;
  /** The open care circle, recorded with the request for retry and review. */
  group: string;
};

/** Every unread notification, or only those about one handover. Rejects when refused. */
export const readAll = (request: ApiRequest, sourceId?: string) =>
  readResponse(
    request,
    'NotificationReadAll',
    '/notifications/read-all' + (sourceId ? '?sourceId=' + encodeURIComponent(sourceId) : ''),
    { method: 'POST' },
  );

/** One notification, with the version check the server requires. False when not confirmed. */
export const readOne = (reader: NotificationReader, n: Notification) =>
  reader.submit({
    path: '/notifications/' + n.id + '/read',
    method: 'POST',
    version: n.version,
    key: crypto.randomUUID(),
    group: reader.group,
  });

/**
 * Opening a notification is reading it: the entry is marked read, and so are earlier updates on
 * the same handover when there are several. False when the server did not confirm, in which
 * case the caller stays where it is.
 */
export async function readOnOpen(
  reader: NotificationReader,
  n: Notification,
  unreadInGroup: number,
): Promise<boolean> {
  if (unreadInGroup > 1 && n.sourceId) {
    await readAll(reader.request, n.sourceId);
    return true;
  }
  return n.state === 'UNREAD' ? readOne(reader, n) : true;
}
