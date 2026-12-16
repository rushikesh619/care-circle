import test from 'node:test';
import assert from 'node:assert/strict';
import { listOrder, taskOrders } from '../server/list-order.mts';
import {
  defaultTaskFilters,
  filtersActive,
  parseTaskSort,
  taskListQuery,
} from '../src/task-list-query.mts';

test('task list keeps scheduled-desc as the server default and maps named sorts', () => {
  assert.deepEqual(listOrder(undefined, taskOrders, 'scheduled-desc'), {
    field: 'scheduledAt',
    order: -1,
  });
  assert.deepEqual(listOrder('newest', taskOrders, 'scheduled-desc'), { field: '_id', order: -1 });
  assert.deepEqual(listOrder('scheduled-asc', taskOrders, 'scheduled-desc'), {
    field: 'scheduledAt',
    order: 1,
  });
});

test('unknown or non-string sort values are rejected, never used as a field name', () => {
  for (const raw of ['', 'createdAt', '__proto__', 'constructor', ['newest'], 1, null])
    assert.throws(
      () => listOrder(raw, taskOrders, 'scheduled-desc'),
      (e) => e.status === 400 && e.code === 'INVALID_REQUEST',
      String(raw),
    );
});

test('handover filters build a stable query and the browser defaults to newest first', () => {
  assert.equal(taskListQuery(defaultTaskFilters), '?sort=newest');
  assert.equal(
    taskListQuery({
      sort: 'scheduled-asc',
      executionStatus: 'IN_PROGRESS',
      assignmentStatus: 'ACCEPTED',
      type: 'LAB_TEST',
      assigneeId: 'a'.repeat(24),
      overdueOnly: true,
    }),
    '?sort=scheduled-asc&executionStatus=IN_PROGRESS&assignmentStatus=ACCEPTED&type=LAB_TEST&assigneeId=' +
      'a'.repeat(24) +
      '&isOverdue=true',
  );
  assert.equal(filtersActive(defaultTaskFilters), false);
  assert.equal(filtersActive({ ...defaultTaskFilters, sort: 'scheduled-asc' }), false);
  assert.equal(filtersActive({ ...defaultTaskFilters, type: 'ERRAND' }), true);
  assert.equal(parseTaskSort('scheduled-desc'), 'scheduled-desc');
  assert.equal(parseTaskSort('anything-else'), 'newest');
});
