// "Getting started" on Overview: four things a new care circle usually lacks, each with a
// button that goes and does it. Items tick themselves from the records already on the page;
// the rules, and what this device remembers, are in first-run-rules.mts.
import { useEffect, useId, useState } from 'react';
import {
  loadStartMemory,
  rememberedAfter,
  sameStartMemory,
  saveStartMemory,
  showsStartList,
  startItems,
  startProgress,
  type StartFacts,
  type StartItemId,
} from './first-run-rules.mts';
import { Icon } from './ui/Icon';

export function StartChecklist({
  user,
  group,
  role,
  online,
  facts,
  disabled,
  onAct,
}: {
  /** Ids of the signed-in person and the open circle: what the device's memory is kept under. */
  user: string;
  group: string;
  role: string;
  online: boolean;
  facts: StartFacts;
  disabled: boolean;
  /** Goes to where the item is done. */
  onAct: (item: StartItemId) => void;
}) {
  const titleId = useId();
  // Read once per person and circle; the workspace gives this component a key for both.
  const [memory, setMemory] = useState(() => loadStartMemory(user, group));
  const items = startItems(facts, memory.done),
    progress = startProgress(items),
    shown = showsStartList(role, online, items);
  // An item seen done stays done on this device, whatever the records show later. Once it is
  // written the memory equals what the records say, so the effect settles after one pass.
  const { contacts, medicines, members, handovers } = facts;
  useEffect(() => {
    const seen = startItems({ contacts, medicines, members, handovers }, memory.done),
      next = { hidden: memory.hidden, done: rememberedAfter(seen) };
    if (sameStartMemory(next, memory)) return;
    setMemory(next);
    saveStartMemory(user, group, next);
  }, [contacts, medicines, members, handovers, memory, user, group]);
  if (!shown) return null;
  function fold(hidden: boolean) {
    const next = { ...memory, hidden };
    setMemory(next);
    saveStartMemory(user, group, next);
  }
  if (memory.hidden)
    return (
      <section className="card start-list start-list-folded" aria-labelledby={titleId}>
        <h2 id={titleId}>Getting started</h2>
        <span className="muted">{progress.text}</span>
        <button type="button" className="link-button" onClick={() => fold(false)}>
          Show the list
        </button>
      </section>
    );
  return (
    <section className="card start-list" aria-labelledby={titleId}>
      <div className="section-head">
        <h2 id={titleId}>Getting started</h2>
        <button type="button" className="link-button" onClick={() => fold(true)}>
          Hide the list
        </button>
      </div>
      <p className="muted">
        Four things that make this care circle useful from the first day. Do them in any order.
      </p>
      <p className="start-progress-text">{progress.text}</p>
      <progress
        className="progress-bar"
        max={progress.total}
        value={progress.done}
        aria-label={'Getting started: ' + progress.text}
      />
      <ul className="start-items">
        {items.map((item) => (
          <li key={item.id} className={item.done ? 'start-item start-item-done' : 'start-item'}>
            <span className="start-item-mark" aria-hidden="true">
              {item.done && <Icon name="check" size={16} />}
            </span>
            <div className="start-item-text">
              <strong>
                {item.done && <span className="visually-hidden">Done: </span>}
                {item.title}
              </strong>
              <span>{item.why}</span>
            </div>
            {!item.done && (
              <button type="button" disabled={disabled} onClick={() => onAct(item.id)}>
                {item.action}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
