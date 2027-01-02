import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const rest = JSON.parse(readFileSync(new URL('../../contracts/openapi.json', import.meta.url)));
const audit = readFileSync(
  new URL('../../docs/06_QA_Traceability_Verification.md', import.meta.url),
  'utf8',
);
const operations = [];
for (const [path, methods] of Object.entries(rest.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
    const cases = [];
    if (method === 'get' && !(Array.isArray(op.security) && !op.security.length)) {
      cases.push({ id: 'QA-AUTH ' + op.operationId, suite: 'qa/expanded-api.test.mjs' });
      if (
        op.responses?.['200']?.content?.['application/json']?.schema &&
        !/\{(?:uploadId|docId|requestId)\}/.test(path)
      ) {
        cases.push({ id: 'QA-API-03 ' + op.operationId, suite: 'qa/expanded-api.test.mjs' });
      }
    }
    if (op.requestBody?.content?.['application/json']?.schema) {
      cases.push({ id: 'QA-SCHEMA ' + op.operationId, suite: 'qa/contract-boundaries.test.mjs' });
    }
    if (
      method !== 'get' &&
      (op.security ?? rest.security).some((s) => Object.hasOwn(s, 'bearerAuth'))
    ) {
      const pending = ['post_devices', 'delete_devices_deviceId'].includes(op.operationId);
      cases.push({
        id: pending ? 'QA-AUTH-PENDING' : 'QA-AUTH-WRITE ' + op.operationId,
        suite: 'qa/auth-role-matrix.test.mjs',
      });
    }
    if (op.operationId === 'post_auth_refresh')
      cases.push({ id: 'QA-AUTH-REFRESH', suite: 'qa/auth-role-matrix.test.mjs' });
    operations.push({
      id: op.operationId,
      method,
      path,
      cases,
      positiveBoundaryAndFailureMapping: 'REVIEW_REQUIRED',
      productionAcceptance: 'NOT_RUN',
    });
  }
}
const findings = [...new Set(audit.match(/\bCC-\d{3}\b/g) ?? [])].sort();
// 78 original operations + POST /auth/verify/resend + PATCH /tasks/{taskId}/checklist
// + GET and PUT /account/notification-preferences + the six operations added up to REST 2.19.0
// + GET /notifications/unread-count and POST /notifications/read-all (REST 2.20.0)
// + POST /client-logs (REST 2.22.0) + GET /groups/{groupId}/dose-summary (REST 2.24.0).
// + GET /groups/{groupId}/planned-doses (REST 2.25.0)
// + PUT and DELETE /account/picture and GET /users/{userId}/picture (REST 2.26.0).
// + GET place-search/status and POST place-search/suggestions and /details (REST 2.27.0).
// + GET and POST saved-places, PATCH /saved-places/{id} and POST …/remove (REST 2.29.0).
// + POST place-search/link (REST 2.31.0).
assert.equal(operations.length, 104);
assert.equal(findings.length, 78);
assert.equal(new Set(operations.map((op) => op.id)).size, operations.length);
const scopedAuditCases = {
  'CC-004': ['QA-BIZ-03: decline, history and version checks'],
  'CC-005': ['QA-BIZ-01: handover completion'],
  'CC-014': ['qa/contract-check.mjs'],
  'CC-021': [
    'QA-DR-03: post-commit process death and exact replay',
    'QA-TX-TASK',
    'QA-TX-COMPLETE',
    'QA-TX-REGIMEN',
    'QA-TX-MEMBER',
    'qa/transaction-recovery.test.mjs',
  ],
  'CC-028': ['QA-RBAC-01', 'QA-RBAC-02'],
  'CC-036': ['qa/contract-boundaries.test.mjs'],
  'CC-038': ['QA-API-01'],
  'CC-059': ['QA-RBAC-01', 'QA-RBAC-READ'],
  'CC-062': ['QA-RBAC-01', 'QA-RBAC-READ'],
  'CC-070': ['QA-RBAC-READ: list authorization only'],
  'CC-077': [
    'QA-ID-01: registration, verification, reset',
    'QA-ID-03: MFA',
    'QA-AUTH-REFRESH: invalid cookie',
  ],
  'CC-040': ['qa/integration.test.mjs: concurrent acknowledgements'],
  'CC-044': ['QA-BIZ-03: stale assignee and assignment revision rejection'],
  'CC-050': ['QA-BIZ-01'],
  'CC-054': ['QA-NET-01', 'QA-NET-02', 'qa/vault-faults.test.mjs'],
  'CC-055': [
    'QA-DR-01',
    'QA-DR-S3-01',
    'QA-DR-03: API process recovery on one replica',
    'QA-WORKER-02: recurring slot reconciliation',
  ],
  'CC-063': ['QA-RBAC-01', 'QA-TX-TASK'],
  'CC-064': ['QA-BIZ-01', 'QA-RBAC-01'],
  'CC-072': ['qa/vault-http.test.mjs', 'qa/vault-services.test.mjs'],
  'CC-006': ['QA-BIZ-06: PRN and warning'],
  'CC-008': ['QA-BIZ-07: blank skip reason'],
  'CC-022': [
    'QA-BIZ-08: same and changed key payload',
    'QA-TX-COMPLETE',
    'QA-OFFLINE-01: same-key replay',
  ],
  'CC-030': ['QA-BIZ-04: concurrent same-user redemption'],
  'CC-033': ['QA-BIZ-06: regimen revision and historical dose', 'QA-BIZ-07: correction'],
  'CC-037': ['QA-BIZ-05: removed assignee'],
  'CC-046': ['QA-BIZ-05', 'QA-TX-MEMBER'],
  'CC-047': [
    'QA-BIZ-04: concurrent bound redemption only',
    'QA-BIZ-14: one-use shared code, second approval refused',
    'QA-BIZ-17: two simultaneous approvals on a care receiver code',
  ],
  'CC-049': ['QA-BIZ-05: last admin leave only'],
  'CC-052': ['QA-BIZ-07: dose history only'],
  'CC-069': ['QA-BIZ-04: token format and no plaintext token field; encrypted recovery supported'],
  'CC-076': ['QA-BIZ-08: privacy intake only', 'QA-ID-03: consent required'],
  'CC-002': ['QA-BIZ-09: same identity separate group roles'],
  'CC-003': ['QA-ID-03: creator-only group'],
  'CC-007': ['tests/schedules.test.mjs: timezone, interval anchor and DST unit cases'],
  'CC-009': ['QA-VAULT-07: omitted sharing flag'],
  'CC-011': ['QA-ID-03: group-created timeline', 'QA-VAULT-07: document timeline'],
  'CC-012': ['QA-BIZ-10: synthetic contact and member attestation only'],
  'CC-016': ['tests/outbox-rules.test.mjs: restricted refresh audience only; no socket acceptance'],
  'CC-017': ['QA-OFFLINE-02: authoritative reconnect in browser'],
  'CC-020': [
    'QA-TX-COMPLETE: persisted outbox',
    'QA-SIGNAL-01',
    'QA-SIGNAL-02: polling signal materialization; no socket delivery acceptance',
  ],
  'CC-026': [
    'QA-OFFLINE-01: lost response and same-key retry',
    'QA-OFFLINE-03: encrypted checklist journal across reload only',
  ],
  'CC-048': ['QA-BIZ-11: expired invite tombstone 410'],
  'CC-056': ['QA-ID-03: unknown recipient defaults'],
  'CC-061': ['QA-VAULT-07: private and archived timeline visibility'],
  'CC-067': [
    'QA-ID-01',
    'QA-ID-02: copied bearer revoked',
    'QA-ID-05: expired session told from a withdrawn one',
  ],
  'CC-068': ['QA-ID-02: concurrent rotation, grace and reuse'],
  'CC-071': ['QA-VAULT-07: cross-group and wrong-owner commit'],
  'CC-073': ['qa/vault-http.test.mjs: content gateway after revocation'],
  'CC-074': [
    'QA-OFFLINE-02: offline record lock',
    'QA-OFFLINE-03: scoped encrypted checklist journal; full offline cache pending',
  ],
  'CC-001': ['QA-BIZ-01: task note and operation inventory'],
  'CC-013': [
    'qa/contract-boundaries.test.mjs: request representations',
    'qa/expanded-api.test.mjs: response schemas',
  ],
  'CC-018': ['qa/contract-check.mjs: event payload schema compilation only'],
  'CC-024': ['QA-WORKER-01: missed-dose audience'],
  'CC-025': ['QA-WORKER-01: durable inbox dedupe/read, not push delivery'],
  'CC-027': ['QA-WORKER-02: real concurrent slot generation'],
  'CC-042': ['QA-WORKER-01: reminder write rejection and missed deadline'],
  'CC-043': ['QA-WORKER-02: stop then reconciliation; concurrent stop race remains pending'],
  'CC-045': ['QA-WORKER-03: obsolete assignment alert denial'],
  'CC-058': ['qa/integration.test.mjs', 'tooling/live-e2e/qa-foundation.spec.mjs'],
  'CC-065': ['QA-DR-03: cross-process revocation and exact retry; cache race pending'],
  'CC-010': ['QA-VAULT-08: recipient document and assignment access'],
  'CC-015': ['QA-VAULT-08: explicit user-entered summary provenance, API only'],
  'CC-023': ['QA-BIZ-13: stale revision and manipulated client clock'],
  'CC-029': ['QA-BIZ-12: competing final membership slot'],
  'CC-031': ['QA-DB-01: indexed task explain; target-load comparison still pending'],
  'CC-039': ['QA-DB-01: initialized infrastructure indexes and duplicate slot rejection'],
  'CC-041': ['QA-WORKER-04: competing worker/acknowledgment and alert resolution'],
  'CC-051': [
    'qa/vault-http.test.mjs: upload and commit replay, rollback',
    'QA-VAULT-10: orphan versions, committed object and prefix neighbor isolation',
  ],
  'CC-060': ['QA-VAULT-08: linked prerequisite projection after sharing changes'],
  'CC-032': ['QA-VAULT-09: retention cutoff, legal hold, purge fault and retry'],
  'CC-034': [
    'QA-AUDIT-01: application append behavior and read authorization; DB writer privileges pending',
  ],
  'CC-075': [
    'QA-AUDIT-01: scoped audit/outbox metadata redaction only; telemetry and push pending',
  ],
  'CC-019': [
    'QA-SIGNAL-01: out-of-order persisted invalidations',
    'QA-ORDER-01: delayed snapshot; Socket.IO pending',
  ],
  'CC-078': ['qa/security-tools.mjs'],
};
// Separate reviewed implemented scope from mere contract/auth/schema inventory.
const implementedMutationCases = {
  patch_tasks_taskId: ['QA-EXIST-01'],
  patch_tasks_taskId_assign: ['QA-EXIST-02'],
  post_tasks_taskId_cancel: ['QA-EXIST-03', 'QA-EXIST-04'],
  post_tasks_taskId_notes: ['QA-EXIST-05'],
  patch_tasks_taskId_checklist_itemId: ['QA-EXIST-06'],
  patch_tasks_taskId_checklist: ['QA-EXIST-11'],
  put_account_notification_preferences: ['QA-EXIST-12'],
  post_notifications_read_all: ['QA-NOTIFY-02'],
  put_account_picture: ['QA-PICTURE-01'],
  delete_account_picture: ['QA-PICTURE-01'],
  post_groups_groupId_place_search_suggestions: ['QA-PLACE-01'],
  post_groups_groupId_place_search_details: ['QA-PLACE-01'],
  post_groups_groupId_place_search_link: ['QA-PLACE-01'],
  post_groups_groupId_saved_places: ['QA-PLACE-03'],
  patch_saved_places_savedPlaceId: ['QA-PLACE-03'],
  post_saved_places_savedPlaceId_remove: ['QA-PLACE-03'],
  patch_medications_medId_stop: ['QA-EXIST-07'],
  post_medication_logs_logId_correct: ['QA-EXIST-08'],
  post_medication_logs_logId_ack: ['QA-EXIST-09'],
  post_groups_groupId_emergency_notes: ['QA-EXIST-10', 'QA-TX-EMERGENCY'],
};
const pendingImplementation = new Set(['post_devices', 'delete_devices_deviceId']);
const implementedScope = operations.map((op) => ({
  operationId: op.id,
  method: op.method,
  path: op.path,
  development: pendingImplementation.has(op.id)
    ? 'NOT_IMPLEMENTED'
    : implementedMutationCases[op.id]
      ? 'IMPLEMENTED_REVIEWED_SCOPE'
      : 'REVIEW_REQUIRED',
  scopedCases: implementedMutationCases[op.id] ?? [],
  authSchemaInventory: op.cases.map((c) => c.id),
  roleOwnershipReplay: implementedMutationCases[op.id]
    ? 'AUTHORED_SCOPED_CASES_REQUIRE_RUN'
    : pendingImplementation.has(op.id)
      ? 'BLOCKED_BY_DEVELOPMENT'
      : 'REVIEW_REQUIRED',
  fullApplicableAcceptance: pendingImplementation.has(op.id)
    ? 'BLOCKED_BY_DEVELOPMENT'
    : 'NOT_ESTABLISHED',
}));
const coverageSummary = {
  totalContractOperations: operations.length,
  knownUnimplemented: implementedScope.filter((x) => x.development === 'NOT_IMPLEMENTED').length,
  explicitlyReviewedMutationScope: implementedScope.filter(
    (x) => x.development === 'IMPLEMENTED_REVIEWED_SCOPE',
  ).length,
  needsDevelopmentAndAcceptanceReview: implementedScope.filter(
    (x) => x.development === 'REVIEW_REQUIRED',
  ).length,
  fullyAccepted: 0,
  note: 'Not a QA completion percentage. Full applicable acceptance requires an approved granular scenario denominator and executed evidence.',
};
const inventory = {
  implementedScope,
  coverageSummary,
  operations,
  findings: findings.map((id) => ({
    id,
    acceptanceId: 'QA-' + id,
    cases: scopedAuditCases[id] ?? [],
    evidenceMapping: scopedAuditCases[id]
      ? 'SCOPED_MAPPING_REQUIRES_VERIFICATION'
      : 'REVIEW_REQUIRED',
    productionAcceptance: 'NOT_RUN',
  })),
};
if (process.env.QA_REPORT_DIR) {
  writeFileSync(
    join(process.env.QA_REPORT_DIR, 'traceability-inventory.json'),
    JSON.stringify(inventory, null, 2),
  );
}
console.log(
  'Inventory: ' + operations.length + ' operations, ' + findings.length + ' audit findings.',
);
