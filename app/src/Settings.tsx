// Settings: everything about the signed-in account in one place, one section at a time.
import { useEffect, useRef, type ReactNode } from 'react';
import {
  AuthenticatorCard,
  DeleteAccountCard,
  PasswordCard,
  ProfileCard,
  type AccountProps,
} from './AccountSecurity';
import type { Group } from './api-types';
import { DeviceCardSetting } from './DeviceCardSetting';
import { NotificationSettings } from './NotificationSettings';
import { Privacy } from './Privacy';
import { ProfilePictureCard } from './ProfilePicture';
import { safeHandler } from './safe-handler';
import {
  sectionId,
  sectionSummary,
  settingsSections,
  type SettingsSection,
} from './shell-rules.mts';
import { ThemeSetting } from './ThemeSetting';
import { Icon } from './ui/Icon';

type Props = AccountProps & {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  /** Returns to the care workspace. */
  onBack: () => void;
  groups: Group[];
  /** Changes when a privacy request was filed elsewhere on the page, to reload the list. */
  privacyRevision: number;
  /** Asks first, then ends every session of this account. */
  onSignOutEverywhere: () => Promise<void>;
  /** "Keep emergency details on this device": the setting, how many are kept, and its switch. */
  deviceCards: { enabled: boolean; saved: number; onChange: (on: boolean) => Promise<boolean> };
};

export function Settings(p: Props) {
  const { section, busy } = p;
  const title = useRef<HTMLHeadingElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const picked = useRef(false);
  // Settings is a new page: it opens at the top, and its title takes focus so the change is
  // announced. Focus alone would leave the page part-scrolled, with sidebar items half under the
  // header on phones. After a recovery-code sign-in the authenticator card takes focus instead.
  const arrivedReplacing = useRef(!!p.startReplacing);
  useEffect(() => {
    if (arrivedReplacing.current) return;
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);
  // Choosing a section moves focus to its heading, so keyboard and screen-reader users land in
  // the new content. Not when the page opens: a card may then take focus itself.
  useEffect(() => {
    if (!picked.current) return;
    picked.current = false;
    heading.current?.focus();
  }, [section]);
  const account: AccountProps = {
    request: p.request,
    account: p.account,
    busy,
    setBusy: p.setBusy,
    onError: p.onError,
    onAccount: p.onAccount,
    onSession: p.onSession,
    onMfaConfirmed: p.onMfaConfirmed,
    onPrivacyChanged: p.onPrivacyChanged,
    startReplacing: p.startReplacing,
  };
  const sections: Record<SettingsSection, ReactNode> = {
    Profile: (
      <>
        <ProfilePictureCard {...account} />
        <ProfileCard {...account} />
        <article className="card">
          <h2>Time zone</h2>
          <p>{p.account.timezone}</p>
          <p className="muted">
            Dates and times in a care circle are shown in that circle&apos;s own time zone.
          </p>
        </article>
      </>
    ),
    Appearance: <ThemeSetting disabled={busy} />,
    'Account security': (
      <>
        <PasswordCard {...account} />
        <AuthenticatorCard {...account} />
        <article className="card">
          <h2>Signed-in devices</h2>
          <p className="muted">
            Signs this account out on every phone, tablet and computer, including this one. Use it
            if a device was lost or shared.
          </p>
          <button
            type="button"
            className="danger-outline"
            disabled={busy}
            onClick={safeHandler(p.onError, p.onSignOutEverywhere)}
          >
            Sign out of all devices
          </button>
        </article>
      </>
    ),
    'Notification settings': (
      <NotificationSettings
        request={p.request}
        disabled={busy}
        onError={p.onError}
        careRecipient={p.groups.some((g) => g.role === 'CARE_RECIPIENT')}
      />
    ),
    'Privacy and data': (
      <>
        <Privacy
          key={p.privacyRevision}
          request={p.request}
          groups={p.groups}
          disabled={busy}
          onError={p.onError}
        />
        <DeviceCardSetting {...p.deviceCards} disabled={busy} onError={p.onError} />
        <DeleteAccountCard {...account} />
      </>
    ),
  };
  return (
    <div className="settings">
      <button type="button" className="back-link" disabled={busy} onClick={p.onBack}>
        <Icon name="back" size={18} />
        Back to workspace
      </button>
      <h1 ref={title} tabIndex={-1}>
        Settings
      </h1>
      <div className="settings-layout">
        <nav aria-label="Settings sections" className="settings-nav">
          {settingsSections.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={name === section ? 'true' : undefined}
              disabled={busy}
              onClick={() => {
                picked.current = name !== section;
                p.onSection(name);
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        <section className="settings-section" aria-labelledby={sectionId(section)}>
          <h2 id={sectionId(section)} ref={heading} tabIndex={-1}>
            {section}
          </h2>
          <p className="muted">{sectionSummary[section]}</p>
          {sections[section]}
        </section>
      </div>
    </div>
  );
}
