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
assert.equal(operations.length, 78);
assert.equal(findings.length, 78);
assert.equal(new Set(operations.map((op) => op.id)).size, operations.length);
const inventory = {
  operations,
  findings: findings.map((id) => ({
    id,
    acceptanceId: 'QA-' + id,
    evidenceMapping: 'REVIEW_REQUIRED',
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

