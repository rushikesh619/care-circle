import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_FILE_BYTES,
  caregiverNames,
  categories,
  categoryFilterLabels,
  categoryLabel,
  categoryLabels,
  displayDate,
  downloadName,
  fileProblem,
  groupByMonth,
  isImage,
  monthKey,
  monthLabel,
  parseCategory,
  sharing,
  sizeText,
  storableTypes,
  titleFromFileName,
  typeLabel,
  uploadErrors,
  uploadProgress,
  uploadSteps,
  vaultFilterCount,
} from '../src/document-rules.mts';

const zone = 'Asia/Kolkata';

test('every category has a name for one document and for the filter', () => {
  for (const c of categories) {
    assert.ok(categoryLabels[c], c);
    assert.ok(categoryFilterLabels[c], c);
  }
  assert.equal(categoryLabel('LAB_REPORT'), 'Lab report');
  assert.equal(categoryLabel('SOMETHING_NEW'), 'Other');
  assert.equal(parseCategory('INSURANCE'), 'INSURANCE');
  assert.equal(parseCategory('insurance'), '');
  assert.equal(parseCategory(''), '');
});

test('vaultFilterCount: a category and archived records count, the order does not', () => {
  assert.equal(vaultFilterCount({ category: '', archived: false }), 0);
  assert.equal(vaultFilterCount({ category: 'LAB_REPORT', archived: false }), 1);
  assert.equal(vaultFilterCount({ category: '', archived: true }), 1);
  assert.equal(vaultFilterCount({ category: 'SCAN', archived: true }), 2);
});

test('typeLabel and isImage', () => {
  assert.equal(typeLabel('application/pdf'), 'PDF');
  assert.equal(typeLabel('image/jpeg'), 'JPEG');
  assert.equal(typeLabel('image/webp'), 'WebP');
  assert.equal(typeLabel('text/html'), 'File');
  assert.equal(isImage('image/png'), true);
  assert.equal(isImage('application/pdf'), false);
  assert.equal(isImage('text/html'), false);
  assert.deepEqual([...storableTypes].sort(), [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
  ]);
});

test('sizeText: whole kilobytes below a megabyte, one decimal above', () => {
  assert.equal(sizeText(0), '1 KB');
  assert.equal(sizeText(300), '1 KB');
  assert.equal(sizeText(1536), '2 KB');
  assert.equal(sizeText(655360), '640 KB');
  assert.equal(sizeText(1024 * 1024), '1.0 MB');
  assert.equal(sizeText(2.44 * 1024 * 1024), '2.4 MB');
  assert.equal(sizeText(MAX_FILE_BYTES), '15.0 MB');
  assert.equal(sizeText(-1), '');
  assert.equal(sizeText(Number.NaN), '');
});

test('displayDate', () => {
  assert.equal(displayDate('2026-12-09'), '9 Dec 2026');
  assert.equal(displayDate('2026-01-31'), '31 Jan 2026');
  assert.equal(displayDate('2026-02-31'), '2026-02-31');
  assert.equal(displayDate('yesterday'), 'yesterday');
});

test('downloadName: the title with the extension of the type', () => {
  assert.equal(downloadName('Blood test report', 'application/pdf'), 'Blood test report.pdf');
  assert.equal(downloadName('X-ray left knee', 'image/jpeg'), 'X-ray left knee.jpg');
  assert.equal(downloadName('Scan', 'image/png'), 'Scan.png');
  assert.equal(downloadName('Scan', 'image/webp'), 'Scan.webp');
});

test('downloadName: characters a file name cannot hold are taken out', () => {
  assert.equal(downloadName('Report: 9/12 <final>?', 'application/pdf'), 'Report 9 12 final.pdf');
  assert.equal(downloadName('a\\b|c*d"e', 'application/pdf'), 'a b c d e.pdf');
  assert.equal(downloadName('line\nbreak\ttab', 'application/pdf'), 'line break tab.pdf');
  assert.equal(downloadName('  ..hidden..  ', 'application/pdf'), 'hidden.pdf');
  // Other scripts are kept as they are.
  assert.equal(downloadName('रक्त जांच रिपोर्ट', 'application/pdf'), 'रक्त जांच रिपोर्ट.pdf');
});

test('downloadName: no doubled extension, a length limit and a fallback', () => {
  assert.equal(downloadName('Report.pdf', 'application/pdf'), 'Report.pdf');
  assert.equal(downloadName('Report.PDF', 'application/pdf'), 'Report.pdf');
  assert.equal(downloadName('Report.pdf', 'image/png'), 'Report.pdf.png');
  assert.equal(downloadName('x'.repeat(300), 'application/pdf'), 'x'.repeat(80) + '.pdf');
  assert.equal(downloadName('', 'application/pdf'), 'document.pdf');
  assert.equal(downloadName(' /// ', 'application/pdf'), 'document.pdf');
  assert.equal(downloadName('...', 'image/jpeg'), 'document.jpg');
  assert.equal(downloadName('Thing', 'text/html'), 'Thing.bin');
});

test('fileProblem: type, empty and too large are refused in words', () => {
  assert.equal(fileProblem({ type: 'application/pdf', size: 1 }), '');
  assert.equal(fileProblem({ type: 'image/webp', size: MAX_FILE_BYTES }), '');
  assert.match(fileProblem({ type: 'image/heic', size: 10 }), /Choose a PDF, JPEG, PNG or WebP/);
  assert.match(fileProblem({ type: '', size: 10 }), /cannot be stored/);
  assert.equal(fileProblem({ type: 'image/png', size: 0 }), 'This file is empty.');
  assert.equal(
    fileProblem({ type: 'image/png', size: MAX_FILE_BYTES + 1 }),
    'This file is 15.0 MB. The largest that can be stored is 15 MB.',
  );
  assert.match(
    fileProblem({ type: 'image/png', size: 40 * 1024 * 1024 }),
    /^This file is 40\.0 MB/,
  );
});

test('titleFromFileName', () => {
  assert.equal(titleFromFileName('blood_test-report.pdf'), 'blood test report');
  assert.equal(titleFromFileName('IMG_20261209_101500.jpg'), 'IMG 20261209 101500');
  assert.equal(titleFromFileName('Dr. Rao prescription.final.PDF'), 'Dr Rao prescription final');
  assert.equal(titleFromFileName('noextension'), 'noextension');
  assert.equal(titleFromFileName('.pdf'), '');
  assert.equal(titleFromFileName('x'.repeat(300) + '.png').length, 200);
});

test('monthKey is taken on the circle clock; monthLabel names it', () => {
  // 31 Dec, 20:00 UTC is already 1 Jan in India.
  assert.equal(monthKey('2026-12-31T20:00:00Z', zone), '2027-01');
  assert.equal(monthKey('2026-12-31T20:00:00Z', 'America/New_York'), '2026-12');
  assert.equal(monthKey('not a date', zone), '');
  assert.equal(monthKey('2026-12-31T20:00:00Z', 'Nowhere/Invalid'), '');
  assert.equal(monthLabel('2026-12'), 'December 2026');
  assert.equal(monthLabel('2027-01'), 'January 2027');
  assert.equal(monthLabel(''), 'Earlier');
  assert.equal(monthLabel('2026-13'), 'Earlier');
});

test('groupByMonth keeps the order given and starts a group at each change of month', () => {
  const doc = (id, createdAt) => ({ id, createdAt });
  const groups = groupByMonth(
    [
      doc('a', '2026-12-09T06:30:00Z'),
      doc('b', '2026-12-01T06:30:00Z'),
      doc('c', '2026-11-20T06:30:00Z'),
      doc('d', 'unreadable'),
    ],
    zone,
  );
  assert.deepEqual(
    groups.map((g) => [g.key, g.label, g.items.map((d) => d.id)]),
    [
      ['2026-12', 'December 2026', ['a', 'b']],
      ['2026-11', 'November 2026', ['c']],
      ['', 'Earlier', ['d']],
    ],
  );
  assert.deepEqual(groupByMonth([], zone), []);
});

test('sharing: who can open a document, as a word, a tone and an icon', () => {
  assert.deepEqual(sharing({ isArchived: false, sharedWithCaregivers: false }), {
    label: 'Private to family and recipient',
    tone: 'neutral',
    icon: 'lock',
  });
  assert.deepEqual(sharing({ isArchived: false, sharedWithCaregivers: true }), {
    label: 'Shared with caregivers',
    tone: 'info',
    icon: 'people',
  });
  // Archived wins: nobody can open it, whatever its sharing was.
  assert.equal(sharing({ isArchived: true, sharedWithCaregivers: true }).label, 'Archived');
});

test('uploadProgress: steps done and the one running', () => {
  assert.deepEqual(uploadSteps, ['Preparing', 'Uploading', 'Checking', 'Saved']);
  assert.deepEqual(uploadProgress('idle'), { done: 0, current: -1 });
  assert.deepEqual(uploadProgress('preparing'), { done: 0, current: 0 });
  assert.deepEqual(uploadProgress('uploading'), { done: 1, current: 1 });
  assert.deepEqual(uploadProgress('checking'), { done: 2, current: 2 });
  assert.deepEqual(uploadProgress('saving'), { done: 3, current: 3 });
  assert.deepEqual(uploadProgress('saved'), { done: 4, current: -1 });
});

const fields = (patch = {}) => ({
  hasFile: true,
  title: 'Blood test report',
  date: '2026-12-09',
  today: '2026-12-09',
  needsTask: false,
  taskChosen: false,
  acknowledged: true,
  ...patch,
});

test('uploadErrors: a complete form has none', () => {
  assert.deepEqual(uploadErrors(fields()), {});
  assert.deepEqual(uploadErrors(fields({ date: '2026-01-01' })), {});
  assert.deepEqual(uploadErrors(fields({ needsTask: true, taskChosen: true })), {});
});

test('uploadErrors: each problem is named at its own field', () => {
  assert.deepEqual(
    Object.keys(
      uploadErrors(
        fields({ hasFile: false, title: '  ', date: '', needsTask: true, acknowledged: false }),
      ),
    ).sort(),
    ['acknowledged', 'date', 'file', 'task', 'title'],
  );
  assert.ok(uploadErrors(fields({ title: 'x'.repeat(201) })).title);
  assert.equal(uploadErrors(fields({ title: 'x'.repeat(200) })).title, undefined);
  assert.equal(
    uploadErrors(fields({ date: '2026-12-10' })).date,
    'The document date cannot be in the future.',
  );
  assert.equal(
    uploadErrors(fields({ date: '10/12/2026' })).date,
    'Choose the date on the document.',
  );
  // A slipped year (0026 for 2026) is caught rather than stored.
  assert.equal(
    uploadErrors(fields({ date: '0026-12-01' })).date,
    'Check the year on the document date.',
  );
  assert.equal(uploadErrors(fields({ date: '1900-01-01' })).date, undefined);
});

test('caregiverNames says who gains access', () => {
  const m = (name, role = 'CAREGIVER') => ({ name, role });
  assert.match(caregiverNames([m('Asha', 'FAMILY_MEMBER')]), /^There is no caregiver/);
  assert.match(caregiverNames([m('Sunita')]), /^The caregiver now is Sunita\./);
  assert.match(
    caregiverNames([m('Sunita'), m('Ravi')]),
    /^The caregivers now are Sunita and Ravi\./,
  );
  assert.match(
    caregiverNames([m('Sunita'), m('Asha', 'PRIMARY_ADMIN'), m('Ravi'), m('Meena')]),
    /^The caregivers now are Sunita, Ravi and Meena\./,
  );
});
