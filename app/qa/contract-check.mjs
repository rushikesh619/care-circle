import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../../contracts/' + name, import.meta.url), 'utf8'));
const rest = read('openapi.json'),
  events = read('asyncapi.json');
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
function refs(root, value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string') {
    assert.ok(value.$ref.startsWith('#/'), 'Unexpected external reference');
    let node = root;
    for (const segment of value.$ref.slice(2).split('/')) {
      const key = segment.replace(/~1/g, '/').replace(/~0/g, '~');
      assert.ok(node && Object.hasOwn(node, key), 'Unresolved contract reference: ' + value.$ref);
      node = node[key];
    }
  }
  for (const child of Object.values(value)) refs(root, child);
}
refs(rest, rest);
refs(events, events);
assert.match(rest.openapi, /^3\.1\./);
assert.match(events.asyncapi, /^3\./);
let compiled = 0;
function compile(schema) {
  ajv.compile({ ...schema, components: rest.components });
  compiled++;
}
for (const schema of Object.values(rest.components.schemas)) compile(schema);
const ids = new Set();
for (const methods of Object.values(rest.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
    assert.ok(op.operationId && !ids.has(op.operationId), 'Duplicate or absent operation ID');
    ids.add(op.operationId);
    for (const content of Object.values(op.requestBody?.content ?? {})) {
      if (content.schema) compile(content.schema);
    }
    for (const response of Object.values(op.responses)) {
      for (const content of Object.values(response.content ?? {})) {
        if (content.schema) compile(content.schema);
      }
    }
  }
}
for (const message of Object.values(events.components.messages)) {
  if (message.payload) {
    ajv.compile(message.payload);
    compiled++;
  }
}
console.log(
  'Contract checks passed: ' +
    ids.size +
    ' REST operations, ' +
    compiled +
    ' schemas and resolved internal references.',
);
