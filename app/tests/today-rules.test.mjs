import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATTENTION_LIMIT,
  COMING_DOSES,
  NEXT_HANDOVERS,
  attention,
  comingDoses,
  counted,
  nextHandovers,
  todayLine,
  whenText,
} from '../src/today-rules.mts';

const zone = 'Asia/Kolkata';
// Sunday 27 December 2026, 2:30 PM in the care circle (09:00 UTC).
const now = new Date('2026-12-27T09:00:00.000Z');
const at = (day, clock) => new Date(day + 'T' + clock + ':00+05:30').toISOString();
const me = 'user-me',
  meera = 'user-meera';
const nameOf = (id) => ({ [me]: 'Rushikesh', [meera]: 'Meera Joshi' })[id];

let n = 0;
const task = (title, scheduledAt, patch = {}) => ({
  id: 'task-' + String(++n).padStart(3, '0'),
  title,
  scheduledAt,
  assigneeId: meera,
  assignmentStatus: 'ACCEPTED',
  executionStatus: 'NOT_STARTED',
  isOverdue: false,
  ...patch,
});
const dose = (name, scheduledAt, status = 'SCHEDULED', patch = {}) => ({
  id: 'dose-' + String(++n).padStart(3, '0'),
  doseType: 'SCHEDULED',
  status,
  scheduledAt,
  medicationName: name,
  dosage: '500 mg',
  instructions: 'After food',
  ...patch,
});
const ask = (patch) =>
  attention({
    tasks: [],
    doses: [],
    me,
    role: 'PRIMARY_ADMIN',
    zone,
    waitingRequests: 0,
    nameOf,
    now,
    ...patch,
  });

test('todayLine: the day on the care circle’s clock, not the device’s', () => {
  assert.equal(todayLine(zone, now), 'Sunday, 27 December');
  // 20:00 UTC on the 27th is already Monday in India and still Sunday in New York.
  const late = new Date('2026-12-27T20:00:00.000Z');
  assert.equal(todayLine(zone, late), 'Monday, 28 December');
  assert.equal(todayLine('America/New_York', late), 'Sunday, 27 December');
});

test('whenText: today, tomorrow and yesterday by name, other days by date', () => {
  assert.equal(whenText(at('2026-12-27', '16:30'), zone, now), 'Today, 4:30 PM');
  assert.equal(whenText(at('2026-12-28', '10:00'), zone, now), 'Tomorrow, 10:00 AM');
  assert.equal(whenText(at('2026-12-26', '17:00'), zone, now), 'Yesterday, 5:00 PM');
  assert.equal(whenText(at('2026-12-29', '10:00'), zone, now), 'Tue 29 Dec, 10:00 AM');
  assert.equal(whenText(at('2026-12-20', '09:15'), zone, now), 'Sun 20 Dec, 9:15 AM');
  // Just after midnight in the circle is "tomorrow" even though it is the same UTC day.
  assert.equal(whenText('2026-12-27T19:00:00.000Z', zone, now), 'Tomorrow, 12:30 AM');
  assert.equal(whenText('not a date', zone, now), '');
});

test('nextHandovers: the soonest three that are open, each with one status word', () => {
  const tasks = [
    task('Cardiology appointment', at('2026-12-29', '10:00'), {
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    }),
    task('Collect blood test report', at('2026-12-27', '16:30'), { assigneeId: me }),
    task('Physiotherapy visit', at('2026-12-26', '17:00'), { isOverdue: true }),
    task('Pharmacy run', at('2026-12-30', '11:00'), { assignmentStatus: 'PENDING_ACCEPTANCE' }),
    task('Done already', at('2026-12-27', '08:00'), { executionStatus: 'COMPLETED' }),
    task('Called off', at('2026-12-27', '09:00'), { executionStatus: 'CANCELLED' }),
  ];
  const { lines, total } = nextHandovers(tasks, zone, nameOf, now);
  assert.equal(total, 4);
  assert.equal(lines.length, NEXT_HANDOVERS);
  assert.deepEqual(
    lines.map((l) => [l.title, l.detail, l.status, l.tone]),
    [
      ['Physiotherapy visit', 'Yesterday, 5:00 PM · Meera Joshi', 'Overdue', 'danger'],
      [
        'Collect blood test report',
        'Today, 4:30 PM · in 2 hours · Rushikesh',
        'Accepted',
        'accepted',
      ],
      ['Cardiology appointment', 'Tue 29 Dec, 10:00 AM · Not assigned', 'Unassigned', 'warning'],
    ],
  );
  const rest = nextHandovers(
    [
      task('Pharmacy run', at('2026-12-30', '11:00'), { assignmentStatus: 'PENDING_ACCEPTANCE' }),
      task('Lab visit', at('2026-12-27', '15:00'), { executionStatus: 'IN_PROGRESS' }),
      task('Left the circle', at('2026-12-28', '15:00'), { assigneeId: 'user-gone' }),
    ],
    zone,
    nameOf,
    now,
  ).lines;
  assert.deepEqual(
    rest.map((l) => [l.status, l.tone]),
    [
      ['In progress', 'progress'],
      ['Accepted', 'accepted'],
      ['Waiting for answer', 'info'],
    ],
  );
  // A member who is no longer listed is not named.
  assert.equal(rest[1].detail, 'Tomorrow, 3:00 PM · A member');
  assert.deepEqual(nextHandovers([], zone, nameOf, now), { lines: [], total: 0 });
});

test('comingDoses: the next dose nobody recorded, then the following ones in time order', () => {
  const doses = [
    dose('Metformin', at('2026-12-27', '21:00')),
    dose('Amlodipine', at('2026-12-27', '08:00'), 'TAKEN'),
    dose('Aspirin', at('2026-12-27', '09:00'), 'MISSED'),
    dose('Metformin', at('2026-12-27', '14:00'), 'SCHEDULED', { instructions: '' }),
    dose('Atorvastatin', at('2026-12-27', '21:00'), 'SCHEDULED', { dosage: '' }),
    dose('Paracetamol', null, 'TAKEN', { doseType: 'PRN' }),
    dose('Stopped', at('2026-12-27', '18:00'), 'CANCELLED'),
  ];
  const coming = comingDoses(doses, zone);
  assert.deepEqual(
    { ...coming.next, id: undefined },
    {
      id: undefined,
      time: '2:00 PM',
      name: 'Metformin 500 mg',
      note: '',
      due: at('2026-12-27', '14:00'),
    },
  );
  assert.deepEqual(
    coming.later.map((d) => [d.time, d.name, d.note]),
    [
      ['9:00 PM', 'Metformin 500 mg', 'After food'],
      ['9:00 PM', 'Atorvastatin', 'After food'],
    ],
  );
  assert.equal(coming.more, 0);
  // More than the page lists: the rest is counted.
  const many = Array.from({ length: COMING_DOSES + 3 }, (_, i) =>
    dose('Dose ' + i, at('2026-12-27', String(15 + i).padStart(2, '0') + ':00')),
  );
  const long = comingDoses(many, zone);
  assert.equal(long.later.length, COMING_DOSES);
  assert.equal(long.more, 2);
  // Everything recorded: nothing is next.
  assert.deepEqual(comingDoses(doses.slice(1, 3), zone), { next: null, later: [], more: 0 });
});

test('attention: overdue first, then my answer, missed doses, unassigned, join requests', () => {
  const overdue = task('Physiotherapy visit', at('2026-12-26', '17:00'), { isOverdue: true }),
    mine = task('Pharmacy run', at('2026-12-28', '11:00'), {
      assigneeId: me,
      assignmentStatus: 'PENDING_ACCEPTANCE',
    }),
    theirs = task('Lab visit', at('2026-12-28', '12:00'), {
      assignmentStatus: 'PENDING_ACCEPTANCE',
    }),
    nobody = task('Cardiology appointment', at('2026-12-28', '10:00'), {
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    }),
    later = task('Eye test', at('2026-12-29', '10:00'), {
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    });
  const { lines, more } = ask({
    tasks: [later, nobody, theirs, mine, overdue],
    doses: [
      dose('Amlodipine', at('2026-12-27', '08:00'), 'MISSED', { dosage: '5 mg' }),
      dose('Metformin', at('2026-12-27', '14:00')),
    ],
    waitingRequests: 2,
  });
  assert.equal(more, 0);
  assert.deepEqual(
    lines.map((l) => [l.title, l.detail, l.action, l.target]),
    [
      [
        'Physiotherapy visit is overdue',
        'Was due yesterday, 5:00 PM · Assigned to Meera Joshi',
        'Open handover',
        { page: 'Handovers', taskId: overdue.id },
      ],
      [
        'Pharmacy run is waiting for your answer',
        'Tomorrow, 11:00 AM · Accept or decline',
        'Open handover',
        { page: 'Handovers', taskId: mine.id },
      ],
      [
        '1 dose was not marked in time',
        'Amlodipine 5 mg · 8:00 AM',
        'Open Medications',
        { page: 'Medications' },
      ],
      [
        'Cardiology appointment has nobody assigned',
        'Tomorrow, 10:00 AM',
        'Open handover',
        { page: 'Handovers', taskId: nobody.id },
      ],
      [
        '2 people are waiting to join',
        'The requests need your answer',
        'Open Team',
        { page: 'Team' },
      ],
    ],
  );
  // Each line has its own key, so the list can be drawn without repeats.
  assert.equal(new Set(lines.map((l) => l.key)).size, lines.length);
});

test('attention: each role is told only what it can act on', () => {
  const nobody = task('Cardiology appointment', at('2026-12-27', '18:00'), {
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    }),
    overdueUnassigned = task('Scan', at('2026-12-25', '10:00'), {
      isOverdue: true,
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    });
  const input = { tasks: [nobody, overdueUnassigned], waitingRequests: 3 };
  const titles = (role) => ask({ ...input, role }).lines.map((l) => l.title);
  assert.deepEqual(titles('PRIMARY_ADMIN'), [
    'Scan is overdue',
    'Cardiology appointment has nobody assigned',
    '3 people are waiting to join',
  ]);
  // A family member can assign, but does not answer join requests.
  assert.deepEqual(titles('FAMILY_MEMBER'), [
    'Scan is overdue',
    'Cardiology appointment has nobody assigned',
  ]);
  // A caregiver and the care recipient can do neither.
  assert.deepEqual(titles('CAREGIVER'), ['Scan is overdue']);
  assert.deepEqual(titles('CARE_RECIPIENT'), ['Scan is overdue']);
  // An overdue handover is listed once, and says that nobody has it.
  assert.equal(ask(input).lines[0].detail, 'Was due Fri 25 Dec, 10:00 AM · Not assigned');
  assert.deepEqual(ask({}).lines, []);
});

test('attention: counts are worded, and at most five lines are listed', () => {
  const one = ask({ waitingRequests: 1 }).lines[0];
  assert.deepEqual(
    [one.title, one.detail],
    ['1 person is waiting to join', 'The request needs your answer'],
  );
  assert.equal(
    ask({ waitingRequests: 10 }).lines[0].title,
    '10 or more people are waiting to join',
  );
  assert.equal(
    ask({ waitingRequests: 25 }).lines[0].title,
    '10 or more people are waiting to join',
  );
  const missed = ['08:00', '09:00', '10:00', '11:00'].map((clock, i) =>
    dose('Medicine ' + (i + 1), at('2026-12-27', clock), 'MISSED', { dosage: '' }),
  );
  const doses = ask({ doses: missed }).lines[0];
  assert.equal(doses.title, '4 doses were not marked in time');
  assert.equal(doses.detail, 'Medicine 1 · 8:00 AM, Medicine 2 · 9:00 AM, and 2 more');
  // An as-needed dose is never "missed", and a cancelled or taken one is not listed.
  assert.deepEqual(
    ask({
      doses: [
        dose('Paracetamol', null, 'MISSED', { doseType: 'PRN' }),
        dose('Metformin', at('2026-12-27', '08:00'), 'TAKEN'),
      ],
    }).lines,
    [],
  );
  const overdue = Array.from({ length: ATTENTION_LIMIT + 3 }, (_, i) =>
    task('Visit ' + (i + 1), at('2026-12-2' + (i % 5), '10:00'), { isOverdue: true }),
  );
  const long = ask({ tasks: overdue, waitingRequests: 1 });
  assert.equal(long.lines.length, ATTENTION_LIMIT);
  assert.equal(long.more, 4);
  // The earliest planned comes first.
  assert.equal(long.lines[0].detail.startsWith('Was due Sun 20 Dec'), true);
});

test('counted: a figure with its noun', () => {
  assert.equal(counted(1, 'document', 'documents'), '1 document');
  assert.equal(counted(12, 'document', 'documents'), '12 documents');
  assert.equal(counted(0, 'member', 'members'), '0 members');
  assert.equal(counted(-2, 'member', 'members'), '0 members');
});
