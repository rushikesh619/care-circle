// The round mark that stands for a person: their profile picture when they have one and this
// viewer may see it, otherwise the first letter of their name. Always decoration: the name is
// written beside it.
import type { ReactNode } from 'react';
import { initialOf } from '../picture-rules.mts';
import { usePicture } from '../picture-store';

type Props = {
  name?: string | null;
  userId?: string;
  /** From a list of members or the account: set only while the person has a picture. */
  pictureVersion?: number;
  /** Extra classes for size or colour, e.g. `avatar-warning`. */
  className?: string;
  /** Shown in place of the initial when there is no picture. */
  fallback?: ReactNode;
};

export function Avatar({ name, userId, pictureVersion, className, fallback }: Props) {
  const picture = usePicture(userId, pictureVersion);
  return (
    <span
      className={'avatar' + (className ? ' ' + className : '') + (picture ? ' avatar-picture' : '')}
      aria-hidden="true"
    >
      {picture ? <img src={picture} alt="" /> : (fallback ?? initialOf(name))}
    </span>
  );
}
