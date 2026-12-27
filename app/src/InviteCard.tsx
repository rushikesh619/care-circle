// One invitation in the administrator's list: who or what it is for, the role it gives, how
// far it has been used, when it ends, and its actions. An invitation by email shows the
// address in full; a code to share shows how many of its uses are taken.
import type { Invite } from './api-types';
import { roleSummary } from './relationship.mts';
import {
  byEmail,
  inviteActionLabel,
  inviteActions,
  inviteExpiry,
  inviteHow,
  invitePill,
  inviteTitle,
  inviteUsage,
  roleLabel,
  type InviteAction,
} from './team-rules.mts';
import { Icon } from './ui/Icon';
import { Menu, type MenuItem } from './ui/Menu';

export function InviteCard({
  invite,
  now,
  fmt,
  disabled,
  onAction,
}: {
  invite: Invite;
  /** The moment the list was drawn, for "Expires in 2 days". */
  now: number;
  /** Date and time on the care circle's clock. */
  fmt: (v: unknown) => string;
  disabled: boolean;
  onAction: (action: InviteAction) => void;
}) {
  const pill = invitePill(invite),
    usage = inviteUsage(invite),
    open = invite.status === 'PENDING',
    expiry = open ? inviteExpiry(invite.expiresAt, now) : { text: '', soon: false };
  const [primary, ...others] = inviteActions(invite);
  const main = primary === 'share' ? primary : undefined,
    menu = main ? others : primary ? [primary, ...others] : [];
  const items: MenuItem[] = menu.map((action) => {
    const item: MenuItem = {
      id: action,
      label: inviteActionLabel(action, invite),
      onSelect: () => onAction(action),
    };
    if (action === 'revoke') item.tone = 'danger';
    return item;
  });
  const title = inviteTitle(invite);
  return (
    <li className={'team-row invite-row' + (open ? '' : ' invite-closed')}>
      <span className="avatar avatar-neutral" aria-hidden="true">
        <Icon name={byEmail(invite) ? 'mail' : 'join'} size={20} />
      </span>
      <div className="team-row-main">
        <p className="team-row-name">
          <strong>{title}</strong>
          <span className={'status tone-' + pill.tone}>{pill.label}</span>
        </p>
        <p className="team-row-meta">
          <span>{roleSummary(roleLabel(invite.role), invite.role, invite.relationLabel)}</span>
          {open && <span>{inviteHow(invite)}</span>}
        </p>
        {usage && (
          <p className="invite-usage">
            <span className="invite-meter" role="img" aria-label={usage.text}>
              {Array.from({ length: usage.of }, (_, n) => (
                <span key={n} className={n < usage.used ? 'used' : undefined} />
              ))}
            </span>
            <span aria-hidden="true">{usage.text}</span>
          </p>
        )}
        {open && expiry.text ? (
          <p className={'invite-expiry' + (expiry.soon ? ' soon' : '')}>
            {expiry.soon && <Icon name="alert" size={16} />}
            <span title={fmt(invite.expiresAt)}>{expiry.text}</span>
          </p>
        ) : (
          invite.status === 'EXPIRED' && (
            <p className="muted invite-expiry">Ended {fmt(invite.expiresAt)}</p>
          )
        )}
      </div>
      {(main || items.length > 0) && (
        <div className="actions team-row-actions">
          {main && (
            <button type="button" disabled={disabled} onClick={() => onAction(main)}>
              <Icon name="share" size={18} />
              {inviteActionLabel(main, invite)}
            </button>
          )}
          {items.length > 0 && (
            <Menu
              trigger={<Icon name="more" />}
              triggerLabel={'More actions for the invitation: ' + title}
              menuLabel="Invitation actions"
              groups={[{ items }]}
              align="end"
              disabled={disabled}
              className="team-row-menu"
            />
          )}
        </div>
      )}
    </li>
  );
}
