// Handover list filters and sort, turned into the list endpoint's query string.
export type TaskListFilters = {
  sort: 'newest' | 'scheduled-desc' | 'scheduled-asc';
  executionStatus: string;
  assignmentStatus: string;
  type: string;
  assigneeId: string;
  overdueOnly: boolean;
};

export const defaultTaskFilters: TaskListFilters = {
  sort: 'newest',
  executionStatus: '',
  assignmentStatus: '',
  type: '',
  assigneeId: '',
  overdueOnly: false,
};

export const taskSortLabels: Record<TaskListFilters['sort'], string> = {
  newest: 'Newest first',
  'scheduled-desc': 'Scheduled: latest first',
  'scheduled-asc': 'Scheduled: earliest first',
};

export const parseTaskSort = (v: string): TaskListFilters['sort'] =>
  v === 'scheduled-desc' || v === 'scheduled-asc' ? v : 'newest';

/** Empty filters are omitted; values are URL-encoded. Order is stable for cursor binding. */
export function taskListQuery(f: TaskListFilters) {
  const q = new URLSearchParams({ sort: f.sort });
  if (f.executionStatus) q.set('executionStatus', f.executionStatus);
  if (f.assignmentStatus) q.set('assignmentStatus', f.assignmentStatus);
  if (f.type) q.set('type', f.type);
  if (f.assigneeId) q.set('assigneeId', f.assigneeId);
  if (f.overdueOnly) q.set('isOverdue', 'true');
  return '?' + q.toString();
}

export const filtersActive = (f: TaskListFilters) =>
  JSON.stringify({ ...f, sort: defaultTaskFilters.sort }) !== JSON.stringify(defaultTaskFilters);
