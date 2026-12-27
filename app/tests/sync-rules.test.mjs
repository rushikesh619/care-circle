import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeChange,
  DISCARD_HELD,
  DISCARD_QUEUED,
  HELD_EXPLANATION,
  HELD_TITLE,
  queuedPill,
  queuedTitle,
  REFUSED_EXPLANATION,
  syncState,
  syncSummary,
} from '../src/sync-rules.mts';

const waiting = { state: 'PENDING' },
  review = { state: 'NEEDS_REVIEW' };
const state = (over = {}) => syncState({ online: true, held: false, queue: [], ...over });
const records = {
  tasks: [{ id: 't1', title: 'Cardiology appointment' }],
  medications: [{ id: 'm1', name: 'Metformin' }],
  doseLogs: [{ id: 'd1', medicationName: 'Metformin' }],
};
const change = (path, method = 'POST', body) => describeChange({ path, method, body }, records);

test('the chip says Saved, Offline, how many are waiting, or that it needs the person', () => {
  assert.deepEqual(state(), {
    kind: 'saved',
    label: 'Saved',
    tone: 'neutral',
    icon: 'check',
    waiting: 0,
    attention: 0,
  });
  assert.deepEqual(state({ queue: [waiting, waiting] }), {
    kind: 'waiting',
    label: '2 waiting',
    tone: 'warning',
    icon: 'clock',
    waiting: 2,
    attention: 0,
  });
  assert.equal(state({ online: false }).label, 'Offline');
  assert.equal(state({ online: false }).icon, 'offline');
  assert.equal(state({ online: false, queue: [waiting] }).label, 'Offline · 1 waiting');
  assert.equal(state({ online: false, queue: [waiting] }).kind, 'offline');
});

test('something only the person can settle comes before everything else', () => {
  const held = state({ held: true });
  assert.equal(held.kind, 'attention');
  assert.equal(held.label, 'Needs you');
  assert.equal(held.tone, 'danger');
  assert.equal(held.attention, 1);
  // A refused offline action needs the person too, online or not, with others still waiting.
  const mixed = state({ online: false, held: true, queue: [review, waiting, review] });
  assert.equal(mixed.kind, 'attention');
  assert.equal(mixed.attention, 3);
  assert.equal(mixed.waiting, 1);
  assert.equal(state({ queue: [review] }).kind, 'attention');
});

test('the drawer says where things stand in one sentence, with the right number', () => {
  assert.equal(syncSummary(state()), 'Everything is saved.');
  assert.equal(
    syncSummary(state({ queue: [waiting] })),
    '1 dose action is waiting to be sent. This happens by itself; you can also send now.',
  );
  assert.match(syncSummary(state({ queue: [waiting, waiting] })), /^2 dose actions are waiting/);
  assert.match(syncSummary(state({ online: false })), /^You are offline\..*nothing is waiting/);
  assert.match(
    syncSummary(state({ online: false, queue: [waiting, waiting] })),
    /^You are offline\. 2 dose actions are saved on this device/,
  );
  assert.equal(syncSummary(state({ held: true })), '1 change needs you.');
  assert.equal(
    syncSummary(state({ held: true, queue: [review, waiting] })),
    '2 changes need you, and 1 is waiting to be sent.',
  );
  assert.equal(
    syncSummary(state({ queue: [review, waiting, waiting] })),
    '1 change needs you, and 2 are waiting to be sent.',
  );
});

test('a held change is named from what it would do, with the title of its record', () => {
  assert.equal(
    change('/tasks/t1/checklist', 'PATCH'),
    'Checklist of the handover “Cardiology appointment”',
  );
  assert.equal(change('/tasks/t1/accept'), 'Accepting the handover “Cardiology appointment”');
  assert.equal(change('/tasks/t1/complete'), 'Completing the handover “Cardiology appointment”');
  assert.equal(change('/tasks/t1/notes'), 'A note on the handover “Cardiology appointment”');
  assert.equal(change('/tasks/t1', 'PATCH'), 'Edits to the handover “Cardiology appointment”');
  assert.equal(change('/tasks/t1', 'DELETE'), 'Removing the handover “Cardiology appointment”');
  // An action this table does not know, and a record that is not on screen.
  assert.equal(
    change('/tasks/t1/something-new'),
    'A change to the handover “Cardiology appointment”',
  );
  assert.equal(change('/tasks/gone/accept'), 'Accepting the handover');
  assert.equal(
    change('/groups/g1/tasks', 'POST', { title: ' Eye test ' }),
    'A new handover “Eye test”',
  );
  assert.equal(change('/groups/g1/tasks', 'POST', {}), 'A new handover');
  assert.equal(
    change('/groups/g1/medications', 'POST', { name: 'Atorvastatin' }),
    'A new medicine “Atorvastatin”',
  );
  assert.equal(change('/groups/g1/emergency-notes'), 'A note on the timeline');
  assert.equal(
    change('/medication-logs/d1/ack', 'POST', { status: 'TAKEN' }),
    'Recording a dose of Metformin as taken',
  );
  assert.equal(
    change('/medication-logs/d1/ack', 'POST', { status: 'SKIPPED' }),
    'Recording a dose of Metformin as skipped',
  );
  assert.equal(change('/medication-logs/d1/claim'), 'Taking on a dose of Metformin');
  assert.equal(
    change('/medication-logs/gone/ack', 'POST', { status: 'TAKEN' }),
    'Recording a dose as taken',
  );
  assert.equal(change('/medication-logs/d1/other'), 'A change to a dose of Metformin');
  assert.equal(change('/medications/m1', 'PATCH'), 'Edits to the medicine “Metformin”');
  assert.equal(change('/medications/m1/stop'), 'Stopping the medicine “Metformin”');
  assert.equal(change('/documents/x/archive'), 'A change to a document');
  assert.equal(change('/notifications/read-all'), 'Marking notifications as read');
  assert.equal(change('/groups/g1', 'PATCH'), 'A change to the care circle');
  assert.equal(change('/groups/g1/emergency-contacts', 'PUT'), 'A change to the care circle');
  assert.equal(change('/something/else'), 'A change');
  assert.equal(change(''), 'A change');
});

test('the name of a held change never carries the request, a query or an overlong title', () => {
  assert.equal(change('/tasks/t1/accept?x=1'), 'Accepting the handover “Cardiology appointment”');
  const long = describeChange(
    {
      path: '/groups/g1/tasks',
      method: 'POST',
      body: { title: 'x'.repeat(200), notes: 'private' },
    },
    records,
  );
  assert.equal(long.length, 'A new handover “”'.length + 80);
  assert.ok(long.endsWith('…”'));
  assert.equal(long.includes('private'), false);
  // A body that is not an object, or a title that is not text, is ignored.
  assert.equal(change('/groups/g1/tasks', 'POST', 'title'), 'A new handover');
  assert.equal(change('/groups/g1/tasks', 'POST', { title: 42 }), 'A new handover');
  assert.equal(change('/groups/g1/tasks', 'POST', null), 'A new handover');
});

test('an offline dose action is named by its medicine and what was recorded', () => {
  const q = (status, doseId = 'd1') => ({ doseId, body: { status } });
  assert.equal(queuedTitle(q('TAKEN'), records.doseLogs), 'Metformin: Taken');
  assert.equal(queuedTitle(q('SKIPPED'), records.doseLogs), 'Metformin: Skipped');
  // Recorded in another circle, or the dose is no longer on screen.
  assert.equal(queuedTitle(q('TAKEN', 'other'), records.doseLogs), 'A dose: Taken');
  assert.deepEqual(queuedPill(waiting), { label: 'Waiting to send', tone: 'warning' });
  assert.deepEqual(queuedPill(review), { label: 'Needs you', tone: 'danger' });
});

test('the wording is plain: no request keys, no "authoritative", no "idempotency"', () => {
  for (const text of [
    HELD_TITLE,
    HELD_EXPLANATION,
    REFUSED_EXPLANATION,
    DISCARD_HELD,
    DISCARD_QUEUED,
  ]) {
    assert.doesNotMatch(text, /idempoten|authoritative|request key|snapshot|local request/i);
    assert.ok(text.length > 20);
  }
  assert.match(HELD_EXPLANATION, /nothing is done twice/);
  assert.match(DISCARD_HELD, /stays saved/);
});
