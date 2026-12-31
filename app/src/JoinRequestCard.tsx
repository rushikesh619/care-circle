// One request to join the circle with a shared code: who is asking, and the administrator's
// answer. Approve acts at once; Reject asks first (the page owns that question).
import type { AdminRedemption } from './api-types';
import { requestName, requestPill } from './team-rules.mts';
import { Avatar } from './ui/Avatar';

export function JoinRequestCard({
  request,
  disabled,
  onDecide,
}: {
  request: AdminRedemption;
  disabled: boolean;
  onDecide: (approve: boolean) => void;
}) {
  const pill = requestPill(request),
    name = requestName(request);
  return (
    <li className="team-row request-row">
      <Avatar
        className="avatar-warning"
        userId={request.userId}
        pictureVersion={request.pictureVersion}
        fallback={name.trim().slice(0, 1).toUpperCase()}
      />
      <div className="team-row-main">
        <p className="team-row-name">
          <strong>{request.name || 'Name not available'}</strong>
          <span className={'status tone-' + pill.tone}>{pill.label}</span>
        </p>
        {request.email && <p className="team-row-meta">{request.email}</p>}
      </div>
      {request.status === 'PENDING_APPROVAL' && (
        <div className="actions team-row-actions">
          <button
            type="button"
            className="primary"
            disabled={disabled}
            aria-label={'Approve ' + name}
            onClick={() => onDecide(true)}
          >
            Approve
          </button>
          <button
            type="button"
            disabled={disabled}
            aria-label={'Reject ' + name}
            onClick={() => onDecide(false)}
          >
            Reject
          </button>
        </div>
      )}
    </li>
  );
}
