// Sync, as a chip in the header that opens a drawer. The chip says in a word or two whether
// everything is saved; the drawer names what is waiting or needs the person, and is the one
// place to try a change again, send offline dose actions or discard them. It opens by itself
// when a change could not be confirmed. Rules and wording are in sync-rules.mts.
import { useId } from 'react';
import { currentRecord, reviewReason, type QueuedDose } from './dose-queue-rules.mts';
import { safeHandler } from './safe-handler';
import {
  DISCARD_HELD,
  DISCARD_QUEUED,
  HELD_EXPLANATION,
  HELD_TITLE,
  queuedPill,
  queuedTitle,
  REFUSED_EXPLANATION,
  syncSummary,
  type SyncState,
} from './sync-rules.mts';
import { Dialog, useConfirm } from './ui/Dialog';
import { Icon } from './ui/Icon';

type Dose = {
  id: string;
  medicationName: string;
  status: string;
  actedAt?: string;
  actedBy?: string;
};

type Props = {
  state: SyncState;
  open: boolean;
  onClose: () => void;
  online: boolean;
  /** A save or a load is running: nothing can be started. */
  busy: boolean;
  /** The change being held, in words; '' when none is. */
  held: string;
  /** The server refused the held change: it can only be discarded. */
  refused: boolean;
  queue: readonly QueuedDose[];
  doses: readonly Dose[];
  /** The open care circle; an action recorded in another one says so. */
  group: string;
  nameOf: (userId: string) => string | undefined;
  fmt: (v: unknown) => string;
  /** When the records on screen were last read from the server; '' when there are none. */
  updated: string;
  /** The circle holds more records than one load brings. */
  partial: boolean;
  onRetry: () => Promise<unknown>;
  onDiscardHeld: () => Promise<unknown>;
  onDiscardQueued: (q: QueuedDose) => Promise<unknown>;
  onSendNow: () => Promise<unknown>;
  onRefresh: () => Promise<unknown>;
  onError: (message: string) => void;
};

export function SyncChip(p: { state: SyncState; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={'sync-chip sync-' + p.state.kind}
      aria-label={'Sync: ' + p.state.label}
      aria-haspopup="dialog"
      onClick={p.onOpen}
    >
      <Icon name={p.state.icon} size={18} />
      <span className="sync-chip-label">{p.state.label}</span>
    </button>
  );
}

export function SyncDrawer(p: Props) {
  const ids = { held: useId(), queue: useId() };
  const { confirm, dialog: question } = useConfirm();
  const waiting = p.state.waiting > 0;
  async function discardHeld() {
    const agreed = await confirm({
      title: 'Discard this change?',
      message: DISCARD_HELD,
      confirmLabel: 'Discard this change',
      tone: 'danger',
    });
    if (agreed) await p.onDiscardHeld();
  }
  async function discardQueued(q: QueuedDose) {
    const agreed = await confirm({
      title: 'Discard this dose action?',
      message: DISCARD_QUEUED,
      confirmLabel: 'Discard',
      tone: 'danger',
    });
    if (agreed) await p.onDiscardQueued(q);
  }
  if (!p.open) return null;
  return (
    <Dialog title="Sync" variant="drawer" errors busy={p.busy} onClose={p.onClose}>
      {question}
      <p className={'sync-summary sync-' + p.state.kind} role="status">
        <Icon name={p.state.icon} size={20} />
        <span>{syncSummary(p.state)}</span>
      </p>
      {p.held && (
        <section className="sync-section" aria-labelledby={ids.held}>
          <h3 id={ids.held}>{HELD_TITLE}</h3>
          <p className="sync-what">
            <strong>{p.held}</strong>
          </p>
          <p>{p.refused ? REFUSED_EXPLANATION : HELD_EXPLANATION}</p>
          {!p.refused && !p.online && (
            <p className="muted">You are offline. Try again when you are back online.</p>
          )}
          <div className="actions">
            {!p.refused && (
              <button
                type="button"
                className="primary"
                disabled={p.busy || !p.online}
                onClick={safeHandler(p.onError, p.onRetry)}
              >
                Try again
              </button>
            )}
            <button type="button" disabled={p.busy} onClick={safeHandler(p.onError, discardHeld)}>
              Discard this change
            </button>
          </div>
          <p className="muted sync-note">
            A checklist change is kept on this device for up to seven days, so it is still here
            after a reload. Any other change is held only while this tab stays open. Until this is
            settled, nothing else can be changed.
          </p>
        </section>
      )}
      {p.queue.length > 0 && (
        <section className="sync-section" aria-labelledby={ids.queue}>
          <h3 id={ids.queue}>Dose actions recorded offline</h3>
          <p className="muted">
            Saved on this device and sent, in the order they were recorded, when you are online.
          </p>
          <ul className="sync-list">
            {p.queue.map((q) => {
              const dose = p.doses.find((d) => d.id === q.doseId),
                title = queuedTitle(q, p.doses),
                pill = queuedPill(q);
              return (
                <li key={q.key}>
                  <p className="sync-what">
                    <strong>{title}</strong>
                    <span className={'status tone-' + pill.tone}>{pill.label}</span>
                  </p>
                  <p className="muted">
                    Recorded {p.fmt(q.body.actedAt)}
                    {q.group !== p.group ? ' · in another care circle' : ''}
                  </p>
                  {q.state === 'NEEDS_REVIEW' && (
                    <p>
                      {reviewReason(q.reason)} It will not be sent again. Check the dose, then
                      discard this action and record it again if needed.
                    </p>
                  )}
                  {q.state === 'NEEDS_REVIEW' && dose && (
                    <p className="current-record">{currentRecord(dose, p.nameOf, p.fmt)}</p>
                  )}
                  <button
                    type="button"
                    disabled={p.busy}
                    aria-label={'Discard: ' + title}
                    onClick={safeHandler(p.onError, () => discardQueued(q))}
                  >
                    Discard
                  </button>
                </li>
              );
            })}
          </ul>
          {p.online && waiting && (
            <button
              type="button"
              className="primary"
              disabled={p.busy}
              onClick={safeHandler(p.onError, p.onSendNow)}
            >
              Send now
            </button>
          )}
        </section>
      )}
      {(p.updated || p.partial) && (
        <section className="sync-section sync-updated">
          {p.updated && (
            <p className="muted">
              {p.online ? 'Last updated ' : 'Last copy from the server: '}
              {p.updated}.
            </p>
          )}
          {p.partial && (
            <p className="muted">
              This circle has more records than one load brings, so some are not shown here. Each
              page loads the rest.
            </p>
          )}
          {p.online && !p.held && (
            <button type="button" disabled={p.busy} onClick={safeHandler(p.onError, p.onRefresh)}>
              Check for updates
            </button>
          )}
        </section>
      )}
    </Dialog>
  );
}
