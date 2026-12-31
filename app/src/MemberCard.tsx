// One person in the care team: who they are, their role and relationship, and, for an
// administrator looking at someone else, a menu of what can be done.
import type { Member } from './api-types';
import { needsRelationship } from './relationship.mts';
import { rolePill, type MemberAction } from './team-rules.mts';
import { Avatar } from './ui/Avatar';
import { Icon } from './ui/Icon';
import { Menu, type MenuItem } from './ui/Menu';

const actionLabels: Record<MemberAction, string> = {
  role: 'Change role',
  promote: 'Make administrator',
  remove: 'Remove from circle',
};

export function MemberCard({
  member,
  you,
  actions = [],
  disabled = false,
  changed = false,
  onAction,
}: {
  member: Member;
  /** This row is the person looking at the page. */
  you: boolean;
  actions?: readonly MemberAction[];
  disabled?: boolean;
  /** Just changed: set apart for a moment so the eye finds it. */
  changed?: boolean;
  onAction?: (action: MemberAction) => void;
}) {
  const pill = rolePill(member.role),
    relation = needsRelationship(member.role) ? member.relationLabel : '';
  const items: MenuItem[] = actions.map((action) => {
    const item: MenuItem = {
      id: action,
      label: actionLabels[action],
      onSelect: () => onAction?.(action),
    };
    if (action === 'remove') item.tone = 'danger';
    return item;
  });
  return (
    <li className={'team-row' + (changed ? ' team-row-changed' : '')}>
      <Avatar
        className={'avatar-' + pill.tone}
        name={member.name}
        userId={member.userId}
        pictureVersion={member.pictureVersion}
      />
      <div className="team-row-main">
        <p className="team-row-name">
          <strong>{member.name}</strong>
          {you && <span className="you-chip">You</span>}
        </p>
        <p className="team-row-meta">
          <span className={'status tone-' + pill.tone}>{pill.label}</span>
          {relation && <span>{relation}</span>}
        </p>
      </div>
      {items.length > 0 && (
        <Menu
          trigger={<Icon name="more" />}
          triggerLabel={'Actions for ' + member.name}
          menuLabel="Member actions"
          groups={[{ items }]}
          align="end"
          disabled={disabled}
          className="team-row-menu"
        />
      )}
    </li>
  );
}
