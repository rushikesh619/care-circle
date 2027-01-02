// Workspace header: which care circle is open, the SOS button, the notification bell and the
// account menu. It stays at the top of the screen so SOS is always one tap away.
import type { ReactNode } from 'react';
import type { Group } from './api-types';
import type { User } from './auth-types';
import { OviMark } from './Brand';
import { initials } from './shell-rules.mts';
import { Avatar } from './ui/Avatar';
import { Icon } from './ui/Icon';
import { Menu } from './ui/Menu';

type Props = {
  groups: Group[];
  /** The open care circle. */
  gid: string;
  /** A role in words, e.g. "Family member". */
  roleName: (role: string) => string;
  online: boolean;
  /** Recipient of the records kept for offline viewing; '' when none are available. */
  offlineName: string;
  account: User | null;
  /** True while a save is running, a request is unconfirmed or the device is offline. */
  disabled: boolean;
  /** Why the menus cannot be used right now; '' when they can. */
  blocked: string;
  sosAvailable: boolean;
  /** The Sync chip: whether everything is saved. It stays usable when the menus are not. */
  sync: ReactNode;
  bell: ReactNode;
  onSwitch: (groupId: string) => void;
  onCreate: () => void;
  onJoin: () => void;
  onSettings: () => void;
  onSignOut: () => void;
  onEmergency: () => void;
};

export function AppHeader(p: Props) {
  const open = p.groups.find((g) => g.id === p.gid);
  const mine = p.account ? initials(p.account.name) : '';
  return (
    <header className="app-header">
      {/* Decorative: on phones the sidebar brand is hidden and this mark stands in for it. */}
      <OviMark className="app-header-mark" />
      <div className="circle-switcher">
        <small>Care recipient</small>
        {p.online ? (
          <Menu
            className="circle-menu"
            menuLabel="Care circles"
            disabled={p.disabled}
            title={p.blocked || undefined}
            trigger={
              <>
                <span className="visually-hidden">Select care recipient: </span>
                <span className="circle-name">
                  {open ? open.recipient.name : 'Choose a care circle'}
                </span>
                {open && <span className="circle-role">{' · ' + p.roleName(open.role)}</span>}
                <Icon name="chevron-down" size={18} />
              </>
            }
            groups={[
              {
                label: 'Your care circles',
                items: p.groups.map((g) => ({
                  id: g.id,
                  label: g.recipient.name,
                  hint: p.roleName(g.role),
                  checked: g.id === p.gid,
                  onSelect: () => {
                    if (g.id !== p.gid) p.onSwitch(g.id);
                  },
                })),
              },
              ...(p.account
                ? [
                    {
                      label: 'Add a care circle',
                      items: [
                        {
                          id: 'create',
                          label: 'Create a care circle',
                          icon: <Icon name="plus" size={18} />,
                          onSelect: p.onCreate,
                        },
                        {
                          id: 'join',
                          label: 'Join with an invitation',
                          icon: <Icon name="join" size={18} />,
                          onSelect: p.onJoin,
                        },
                      ],
                    },
                  ]
                : []),
            ]}
          />
        ) : (
          <strong>{p.offlineName ? p.offlineName + ' · Offline' : 'Workspace locked'}</strong>
        )}
      </div>
      <div className="app-header-actions">
        {p.sync}
        <button
          type="button"
          className="sos-button"
          aria-label="SOS: emergency details"
          disabled={!p.sosAvailable}
          onClick={p.onEmergency}
        >
          SOS
        </button>
        {p.bell}
        <Menu
          className="account-menu"
          align="end"
          menuLabel="Account"
          triggerLabel="Account menu"
          disabled={p.disabled}
          title={p.blocked || undefined}
          trigger={
            <Avatar
              userId={p.account?.id}
              pictureVersion={p.account?.pictureVersion}
              fallback={mine || <Icon name="settings" size={18} />}
            />
          }
          header={
            p.account && (
              <>
                <strong>{p.account.name}</strong>
                {open && <small>{p.roleName(open.role)} in this care circle</small>}
              </>
            )
          }
          groups={[
            {
              items: [
                ...(p.account
                  ? [
                      {
                        id: 'settings',
                        label: 'Settings',
                        icon: <Icon name="settings" size={18} />,
                        onSelect: p.onSettings,
                      },
                    ]
                  : []),
                {
                  id: 'sign-out',
                  label: 'Sign out',
                  icon: <Icon name="sign-out" size={18} />,
                  onSelect: p.onSignOut,
                },
              ],
            },
          ]}
        />
      </div>
    </header>
  );
}
