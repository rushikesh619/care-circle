// One handover in the list: what it is, when, who holds it, where, and how far along. One main
// button for the thing this person is most likely to do next; everything else is in the menu.
// The checklist stays on the card because it is the assignee's working surface.
import { useEffect, useId, useState } from 'react';
import type { Task } from './api-types';
import { run, type CareProps } from './care-common';
import { loadDraft, pendingChanges, saveDraft, toggleDraft } from './checklist-drafts.mts';
import {
  actionLabel,
  checklistProgress,
  handoverActions,
  primaryAction,
  timeUntil,
  typeLabels,
  type HandoverAction,
} from './handover-card-rules.mts';
import {
  noteSeverityLabels,
  noteSeverityOrder,
  noteSummaryText,
  statusTone,
} from './handover-display.mts';
import { enumLabel } from './list-query.mts';
import { isAppleDevice, placeLink } from './map-links.mts';
import { safeHandler } from './safe-handler';
import { initials } from './shell-rules.mts';
import { Avatar } from './ui/Avatar';
import { Icon, type IconName } from './ui/Icon';
import { Menu, type MenuItem } from './ui/Menu';

const typeIcons: Record<Task['type'], IconName> = {
  APPOINTMENT: 'calendar',
  ERRAND: 'bag',
  LAB_TEST: 'flask',
};

/** The place line: name, doctor and address, with the link that opens the maps app. */
export function HandoverPlace({ task }: { task: Task }) {
  const place = task.location;
  if (!place) return null;
  const link = placeLink(place, isAppleDevice(navigator.userAgent));
  return (
    <p className="handover-place">
      <span>
        {[place.facilityName, place.doctorName, place.address].filter(Boolean).join(' · ')}
      </span>
      {link && (
        <a
          className="link-action"
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={
            (link.kind === 'pasted' ? 'Open map for ' : 'Directions to ') +
            place.facilityName +
            ' (opens your maps app)'
          }
        >
          <Icon name="pin" size={18} />
          {link.kind === 'pasted' ? 'Open map' : 'Directions'}
        </a>
      )}
    </p>
  );
}

type Props = {
  p: CareProps;
  t: Task;
  /** An action of this person was just confirmed and the refreshed handover has not arrived. */
  settling: boolean;
  onAction: (action: HandoverAction | 'details') => void;
};

export function HandoverCard({ p, t, settling, onAction }: Props) {
  const headingId = useId();
  const [draft, setDraft] = useState(() => loadDraft(p.me, p.group.id, t)),
    [savedVersion, setSavedVersion] = useState<number | null>(null);
  // After a save, keep showing the saved ticks until the refreshed task arrives.
  useEffect(() => {
    if (savedVersion !== null && t.version !== savedVersion) {
      setDraft(undefined);
      setSavedVersion(null);
    }
  }, [t.version, savedVersion]);
  const disabled = p.disabled || settling;
  const actions = handoverActions(t, p.me, p.group.role),
    primary = primaryAction(actions, t),
    others = actions.filter((action) => action !== primary),
    // Ticking the checklist is the assignee's, once they have accepted.
    writable = actions.includes('complete'),
    changes = savedVersion === null ? pendingChanges(t, draft) : [],
    ticked = (i: { id: string; isDone: boolean }) =>
      draft && draft.assignmentVersion === t.assignmentVersion && Object.hasOwn(draft.items, i.id)
        ? draft.items[i.id]
        : i.isDone,
    progress = checklistProgress(t.checklist.map((i) => ({ isDone: ticked(i) }))),
    until = timeUntil(t.scheduledAt),
    holder = p.members.find((m) => m.userId === t.assigneeId),
    assignee = holder?.name,
    notes = t.noteSummary;
  // Completing with unsaved ticks would record an outcome against a checklist nobody saved.
  const blocked = (action: HandoverAction) => action === 'complete' && changes.length > 0;
  async function saveChecklist() {
    if (!changes.length) return;
    const version = t.version;
    const saved = await run(
      p,
      '/tasks/' + t.id + '/checklist',
      'PATCH',
      {
        assignmentVersion: t.assignmentVersion,
        items: changes,
        clientOccurredAt: new Date().toISOString(),
      },
      version,
    );
    if (saved) {
      saveDraft(p.me, p.group.id, t, undefined);
      setSavedVersion(version);
    }
  }
  function discardChecklist() {
    saveDraft(p.me, p.group.id, t, undefined);
    setDraft(undefined);
  }
  return (
    <article className="card handover-card" aria-labelledby={headingId}>
      {settling && (
        <p className="muted" role="status">
          Saved. Updating this handover…
        </p>
      )}
      <div className="handover-head">
        <span className={'handover-type handover-type-' + t.type.toLowerCase()} aria-hidden="true">
          <Icon name={typeIcons[t.type]} size={22} />
        </span>
        <div className="handover-title">
          <h2 id={headingId}>{t.title}</h2>
          <p className="handover-when">
            {typeLabels[t.type] ?? enumLabel(t.type)} · {p.fmt(t.scheduledAt)}
            {until && <span className="handover-until"> · {until}</span>}
          </p>
        </div>
        <span className={'status tone-' + statusTone(t.executionStatus)}>
          {enumLabel(t.executionStatus)}
        </span>
      </div>
      {t.isOverdue && (
        <p className="error handover-overdue">
          <Icon name="alert" size={18} />
          Overdue · not completed
        </p>
      )}
      <p className="handover-assignee">
        {assignee && (
          <Avatar
            className="handover-avatar"
            userId={holder?.userId}
            pictureVersion={holder?.pictureVersion}
            fallback={initials(assignee)}
          />
        )}
        <span>Assigned to: {assignee || 'Unassigned'}</span>
        <span className={'status tone-' + statusTone(t.assignmentStatus)}>
          {enumLabel(t.assignmentStatus)}
        </span>
      </p>
      {t.description && <p className="handover-description">{t.description}</p>}
      <HandoverPlace task={t} />
      {notes && notes.total > 0 && (
        <p className="note-summary" aria-label={noteSummaryText(notes)}>
          <span className="note-count">
            {notes.total === 1 ? '1 note' : notes.total + ' notes'}
          </span>
          {noteSeverityOrder
            .filter((k) => notes[k] > 0)
            .map((k) => (
              <span key={k} className={'severity severity-' + k.toLowerCase()}>
                {notes[k]} {noteSeverityLabels[k]}
              </span>
            ))}
        </p>
      )}
      {t.checklist.length > 0 && (
        <div className="handover-checklist">
          <div className="handover-checklist-head">
            <h3>Checklist</h3>
            <span className="handover-progress-text">{progress.text}</span>
          </div>
          <progress
            className="handover-progress"
            max={progress.total}
            value={progress.done}
            aria-label={'Checklist progress: ' + progress.text}
          />
          {t.checklist.map((i) => (
            <label
              className={changes.some((c) => c.id === i.id) ? 'check pending-change' : 'check'}
              key={i.id}
            >
              <input
                type="checkbox"
                checked={ticked(i)}
                disabled={disabled || !writable || savedVersion !== null}
                onChange={(e) => setDraft(toggleDraft(p.me, p.group.id, t, i.id, e.target.checked))}
              />
              {i.label}
            </label>
          ))}
          {writable && changes.length > 0 && (
            <div className="checklist-savebar">
              <span className="pending-count" role="status">
                {changes.length === 1 ? '1 unsaved change' : changes.length + ' unsaved changes'}
              </span>
              <div className="actions">
                <button type="button" disabled={disabled} onClick={discardChecklist}>
                  Discard changes
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={disabled}
                  onClick={safeHandler(p.onError, saveChecklist)}
                >
                  Save checklist
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="actions handover-actions">
        {primary && (
          <button
            type="button"
            className="primary"
            disabled={disabled || blocked(primary)}
            title={blocked(primary) ? 'Save or discard checklist changes first' : undefined}
            onClick={() => onAction(primary)}
          >
            {actionLabel(primary, t)}
          </button>
        )}
        <button
          type="button"
          aria-label={'View details of ' + t.title}
          disabled={disabled}
          onClick={() => onAction('details')}
        >
          View details
        </button>
        {others.length > 0 && (
          <Menu
            className="handover-menu"
            trigger={<Icon name="more" />}
            triggerLabel={'More actions for ' + t.title}
            menuLabel="Handover actions"
            align="end"
            disabled={disabled}
            groups={[
              {
                items: others.map(
                  (action): MenuItem => ({
                    id: action,
                    label: actionLabel(action, t),
                    hint: blocked(action) ? 'Save or discard checklist changes first' : undefined,
                    disabled: blocked(action),
                    tone: action === 'cancel' ? 'danger' : undefined,
                    onSelect: () => onAction(action),
                  }),
                ),
              },
            ]}
          />
        )}
      </div>
    </article>
  );
}
