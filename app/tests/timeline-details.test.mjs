import test from 'node:test';
import assert from 'node:assert/strict';
import { eventDetails } from '../server/timeline-details.mjs';
test('completion uses selected historical outcome, not current corrected outcome', () => {
  const task = {
    title: 'Test appointment',
    type: 'APPOINTMENT',
    outcome: { summaryNote: 'Later correction', revision: 2 },
    prerequisiteDocIds: ['private'],
  };
  const r = eventDetails(
    { sourceType: 'TASK', entryType: 'TASK_COMPLETED' },
    {
      task,
      outcome: { summaryNote: 'Original summary', revision: 1, uploadedDocIds: ['private'] },
    },
  );
  assert.equal(r.summary, 'Original summary');
  assert.equal(r.detailBasis, 'EVENT');
  assert.ok(!JSON.stringify(r).includes('private'));
  assert.equal(eventDetails({ sourceType: 'TASK' }, { task }).summary, undefined);
});
test('medication uses revision fields and omits private prescription identifiers', () => {
  const r = eventDetails(
    { sourceType: 'MEDICATION', entryType: 'MEDICATION_STOPPED' },
    {
      medication: {
        name: 'Fictional regimen',
        dosage: 'Recorded text',
        frequencyType: 'FIXED_TIMES',
        fixedTimes: ['08:00'],
        isActive: false,
        linkedPrescriptionDocId: 'private',
      },
      revisionReason: 'Recorded stop',
    },
  );
  assert.equal(r.sourceTitle, 'Fictional regimen');
  assert.ok(r.details.some((x) => x.value === 'Stopped at event'));
  assert.ok(!JSON.stringify(r).includes('private'));
});
test('legacy membership without snapshot does not misrepresent current role', () => {
  const r = eventDetails({ sourceType: 'MEMBERSHIP' }, { memberName: 'Test member' });
  assert.equal(r.detailBasis, 'PARTIAL');
  assert.deepEqual(r.details, []);
});
