// What a list shows when it has nothing: a drawing, one plain sentence, and at most one action.
import type { ReactNode } from 'react';
import { EmptyPicture, type PictureName } from './EmptyPicture';

export function EmptyState({
  picture,
  title,
  children,
  action,
}: {
  /** The drawing above the title: what the page is about. */
  picture: PictureName;
  title: string;
  /** One more sentence under the title. */
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <EmptyPicture name={picture} />
      <p className="empty-state-title">{title}</p>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}
