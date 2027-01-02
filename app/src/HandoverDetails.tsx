// Everything recorded on one handover, read-only, in a panel beside the list: description,
// place, checklist with who is holding it, the outcome, linked documents and the notes.
import { useEffect, useState } from 'react';
import type { Task, TaskNote } from './api-types';
import { readResponse } from './api-response';
import { title, type CareProps } from './care-common';
import { HandoverPlace } from './HandoverCard';
import { checklistProgress, typeLabels } from './handover-card-rules.mts';
import { noteSeverityLabels, statusTone } from './handover-display.mts';
import { LinkedDocuments } from './LinkedDocuments';
import { ListControls } from './ListControls';
import { emptyFilters, enumLabel, withListQuery, type ListFilters } from './list-query.mts';
import { safeHandler } from './safe-handler';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { useLatestCallback } from './use-latest-callback';

export function HandoverDetails({ p, t, close }: { p: CareProps; t: Task; close: () => void }) {
  const [notes, setNotes] = useState<TaskNote[] | null>(null),
    [cursor, setCursor] = useState<string | null>(null),
    [order, setOrder] = useState<ListFilters>(emptyFilters);
  const total = t.noteSummary?.total ?? 0,
    progress = checklistProgress(t.checklist),
    assignee = p.members.find((m) => m.userId === t.assigneeId)?.name;
  async function loadNotes(more = false, sort: ListFilters = order) {
    try {
      const page = await readResponse(
        p.request,
        'TaskNotePage',
        withListQuery('/tasks/' + t.id + '/notes?limit=30', sort) +
          (more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      );
      setNotes((old) => (more ? [...(old || []), ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setNotes([]);
      setCursor(null);
      p.onError(e instanceof Error ? title(e.message) : 'Unable to load notes');
    }
  }
  // The notes are read when the panel opens and again when a note is added elsewhere.
  const load = useLatestCallback(() => loadNotes());
  useEffect(() => {
    if (total > 0) void load();
    else setNotes([]);
  }, [t.id, total, load]);
  return (
    <Dialog
      title="Handover details"
      variant="drawer"
      className="handover-details"
      errors
      onClose={close}
    >
      <h3 className="handover-details-title">{t.title}</h3>
      <p className="handover-details-status">
        <span className={'status tone-' + statusTone(t.executionStatus)}>
          {enumLabel(t.executionStatus)}
        </span>
        <span className={'status tone-' + statusTone(t.assignmentStatus)}>
          {enumLabel(t.assignmentStatus)}
        </span>
        {t.isOverdue && <span className="status tone-danger">Overdue</span>}
      </p>
      <dl className="handover-facts">
        <div>
          <dt>Type</dt>
          <dd>{typeLabels[t.type] ?? enumLabel(t.type)}</dd>
        </div>
        <div>
          <dt>Scheduled</dt>
          <dd>{p.fmt(t.scheduledAt)}</dd>
        </div>
        <div>
          <dt>Assigned to</dt>
          <dd>{assignee || 'Unassigned'}</dd>
        </div>
        {t.reassignReason && (
          <div>
            <dt>Reassigned because</dt>
            <dd>{t.reassignReason}</dd>
          </div>
        )}
        <div>
          <dt>Evidence</dt>
          <dd>
            {t.requiresDocumentUpload
              ? 'A document, or a recorded reason, is needed to complete this.'
              : 'No document is required.'}
          </dd>
        </div>
      </dl>
      {t.description && (
        <section>
          <h4>Description</h4>
          <p className="handover-details-text">{t.description}</p>
        </section>
      )}
      {t.location && (
        <section>
          <h4>Place</h4>
          <HandoverPlace task={t} />
        </section>
      )}
      {t.checklist.length > 0 && (
        <section>
          <h4>Checklist · {progress.text}</h4>
          <ul className="handover-details-checklist">
            {t.checklist.map((item) => (
              <li key={item.id} className={item.isDone ? 'done' : undefined}>
                <span aria-hidden="true">{item.isDone && <Icon name="check" size={16} />}</span>
                {item.label}
                <span className="visually-hidden">{item.isDone ? ' (done)' : ' (not done)'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {t.outcome && (
        <section className="record-outcome">
          <h4>Outcome · revision {t.outcome.revision}</h4>
          <p className="handover-details-text">{t.outcome.summaryNote}</p>
          {t.outcome.noDocumentReason && <p>Evidence reason: {t.outcome.noDocumentReason}</p>}
          {t.outcome.incompleteChecklistReason && (
            <p>Incomplete checklist: {t.outcome.incompleteChecklistReason}</p>
          )}
        </section>
      )}
      <LinkedDocuments
        p={p}
        disabled={p.disabled}
        before={t.prerequisiteDocIds || []}
        evidence={t.outcome?.uploadedDocIds || []}
      />
      <section aria-labelledby="handover-notes-title">
        <h4 id="handover-notes-title">{total === 1 ? 'Notes · 1' : 'Notes · ' + total}</h4>
        {notes === null ? (
          <p className="muted" role="status">
            Loading notes…
          </p>
        ) : notes.length ? (
          <>
            {notes.length > 1 && (
              <ListControls
                label="Sort task notes"
                value={order}
                onChange={(next) => {
                  setOrder(next);
                  void loadNotes(false, next);
                }}
              />
            )}
            {notes.map((n) => (
              <div key={n.id} className="task-note">
                {n.severity && (
                  <span className={'severity severity-' + n.severity.toLowerCase()}>
                    {noteSeverityLabels[n.severity]}
                  </span>
                )}
                <p>{n.text}</p>
                <small>
                  {p.members.find((m) => m.userId === n.authorId)?.name || 'Member'} ·{' '}
                  {p.fmt(n.occurredAt)}
                </small>
              </div>
            ))}
            {cursor && (
              <button
                type="button"
                disabled={p.disabled}
                onClick={safeHandler(p.onError, () => loadNotes(true))}
              >
                Load more notes
              </button>
            )}
          </>
        ) : (
          <p className="muted">No notes yet.</p>
        )}
      </section>
      <div className="actions ui-dialog-actions">
        <button type="button" onClick={close}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
