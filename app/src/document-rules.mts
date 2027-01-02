// Rules of the Vault screen, kept apart from the page so they can be tested on their own: how a
// document's category, type, size and dates read, what a downloaded file is called, which files
// can be stored, and how the list is grouped.
import { EARLIEST_DAY } from './date-limits.mts';

export const categories = [
  'PRESCRIPTION',
  'LAB_REPORT',
  'DISCHARGE_SUMMARY',
  'SCAN_IMAGING',
  'INSURANCE',
  'OTHER',
] as const;
export type Category = (typeof categories)[number];
/** One document. */
export const categoryLabels: Record<Category, string> = {
  PRESCRIPTION: 'Prescription',
  LAB_REPORT: 'Lab report',
  DISCHARGE_SUMMARY: 'Discharge summary',
  SCAN_IMAGING: 'Scan',
  INSURANCE: 'Insurance',
  OTHER: 'Other',
};
/** A group of documents, for the filter. */
export const categoryFilterLabels: Record<Category, string> = {
  PRESCRIPTION: 'Prescriptions',
  LAB_REPORT: 'Lab reports',
  DISCHARGE_SUMMARY: 'Discharge summaries',
  SCAN_IMAGING: 'Scans',
  INSURANCE: 'Insurance',
  OTHER: 'Other',
};
export const parseCategory = (v: string): Category | '' => categories.find((c) => c === v) ?? '';

/**
 * How many choices narrow the vault's list: a category, and archived records in place of the
 * current ones. The order of the list is not a filter. Shown as "Filters (1)" on a phone.
 */
export const vaultFilterCount = (f: { category: string; archived: boolean }): number =>
  (f.category ? 1 : 0) + (f.archived ? 1 : 0);
export const categoryLabel = (v: string): string => {
  const known = parseCategory(v);
  return known ? categoryLabels[known] : 'Other';
};

const types: Record<string, { label: string; extension: string; image: boolean }> = {
  'application/pdf': { label: 'PDF', extension: 'pdf', image: false },
  'image/jpeg': { label: 'JPEG', extension: 'jpg', image: true },
  'image/png': { label: 'PNG', extension: 'png', image: true },
  'image/webp': { label: 'WebP', extension: 'webp', image: true },
};
export const storableTypes: readonly string[] = Object.keys(types);
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const typeLabel = (mime: string): string => types[mime]?.label ?? 'File';
export const isImage = (mime: string): boolean => types[mime]?.image === true;

/** "640 KB" or "2.4 MB": whole kilobytes below a megabyte, one decimal above. */
export function sizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/** "9 Dec 2026" for a "YYYY-MM-DD" date; the text itself when it is not a date. */
export function displayDate(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(at).toISOString().slice(0, 10) !== day) return day;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(at);
}

/**
 * The name a downloaded document is saved under: its title, without the characters a file name
 * cannot hold, and the extension of its type. A title that says nothing usable gives "document".
 */
export function downloadName(title: string, mime: string): string {
  const extension = types[mime]?.extension ?? 'bin';
  // Characters Windows, macOS or Linux refuse in a file name, and control characters.
  const refused = (ch: string) =>
    ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || '\\/:*?"<>|'.includes(ch);
  let name = Array.from(title, (ch) => (refused(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  // The title may already end with the extension ("Report.pdf").
  const suffix = '.' + extension;
  if (name.toLowerCase().endsWith(suffix)) name = name.slice(0, -suffix.length);
  name = name
    .slice(0, 80)
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  return (name || 'document') + suffix;
}

/** Why a chosen file cannot be stored, in words; empty when it can. */
export function fileProblem(file: { type: string; size: number }): string {
  if (!storableTypes.includes(file.type))
    return 'This kind of file cannot be stored. Choose a PDF, JPEG, PNG or WebP file.';
  if (file.size < 1) return 'This file is empty.';
  if (file.size > MAX_FILE_BYTES)
    return 'This file is ' + sizeText(file.size) + '. The largest that can be stored is 15 MB.';
  return '';
}

/** A first title from a file name: no extension, separators as spaces, at most 200 characters. */
export function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** The month ("YYYY-MM") an instant falls in, on the clock of a time zone; '' if unreadable. */
export function monthKey(iso: string, zone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(+at)) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit' })
      .format(at)
      .slice(0, 7);
  } catch {
    return '';
  }
}

/** "December 2026" for "2026-12"; "Earlier" for anything else. */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return 'Earlier';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
}

export type MonthGroup<T> = { key: string; label: string; items: T[] };

/**
 * Documents under the month they were added, in the order given. The list arrives sorted by
 * when each was added, so a month's documents are next to each other.
 */
export function groupByMonth<T extends { createdAt: string }>(
  items: readonly T[],
  zone: string,
): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const item of items) {
    const key = monthKey(item.createdAt, zone),
      last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, label: monthLabel(key), items: [item] });
  }
  return groups;
}

export type Sharing = {
  label: string;
  tone: 'neutral' | 'info' | 'warning';
  icon: 'lock' | 'people';
};

/** Who can open a document, as the list shows it. */
export function sharing(d: { isArchived: boolean; sharedWithCaregivers: boolean }): Sharing {
  if (d.isArchived) return { label: 'Archived', tone: 'warning', icon: 'lock' };
  return d.sharedWithCaregivers
    ? { label: 'Shared with caregivers', tone: 'info', icon: 'people' }
    : { label: 'Private to family and recipient', tone: 'neutral', icon: 'lock' };
}

/** The four steps an upload goes through, as the person is shown them. */
export const uploadSteps = ['Preparing', 'Uploading', 'Checking', 'Saved'] as const;
export type UploadStage = 'idle' | 'preparing' | 'uploading' | 'checking' | 'saving' | 'saved';
/** How many steps are finished, and which one is running (-1 when none). */
export function uploadProgress(stage: UploadStage): { done: number; current: number } {
  switch (stage) {
    case 'preparing':
      return { done: 0, current: 0 };
    case 'uploading':
      return { done: 1, current: 1 };
    case 'checking':
      return { done: 2, current: 2 };
    case 'saving':
      return { done: 3, current: 3 };
    case 'saved':
      return { done: 4, current: -1 };
    default:
      return { done: 0, current: -1 };
  }
}

export type UploadFields = {
  hasFile: boolean;
  title: string;
  /** "YYYY-MM-DD". */
  date: string;
  /** Today's date in the care circle's time zone. */
  today: string;
  /** A caregiver's upload, or one opened from a handover, must name the handover. */
  needsTask: boolean;
  taskChosen: boolean;
  acknowledged: boolean;
};
type UploadField = 'file' | 'title' | 'date' | 'task' | 'acknowledged';
export type UploadErrors = Partial<Record<UploadField, string>>;

/** What is wrong with an upload form, by field; empty when it can be sent. */
export function uploadErrors(f: UploadFields): UploadErrors {
  const errors: UploadErrors = {};
  if (!f.hasFile) errors.file = 'Choose the file to upload.';
  const length = f.title.trim().length;
  if (length < 1 || length > 200) errors.title = 'Enter a title (up to 200 characters).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) errors.date = 'Choose the date on the document.';
  else if (f.date > f.today) errors.date = 'The document date cannot be in the future.';
  else if (f.date < EARLIEST_DAY) errors.date = 'Check the year on the document date.';
  if (f.needsTask && !f.taskChosen) errors.task = 'Choose the handover this document belongs to.';
  if (!f.acknowledged) errors.acknowledged = 'Tick the confirmation before uploading.';
  return errors;
}

/** Who gains access when a document is shared with caregivers, as a sentence. */
export function caregiverNames(members: readonly { name: string; role: string }[]): string {
  const names = members.filter((m) => m.role === 'CAREGIVER').map((m) => m.name);
  if (!names.length)
    return 'There is no caregiver in this care circle now; anyone who joins as one will be able to open it.';
  return (
    (names.length === 1 ? 'The caregiver now is ' : 'The caregivers now are ') +
    (names.length <= 2
      ? names.join(' and ')
      : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]) +
    '. Anyone who joins as a caregiver later will be able to open it too.'
  );
}
