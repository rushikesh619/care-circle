import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

const spec = JSON.parse(
  await readFile(new URL('../../contracts/openapi.json', import.meta.url), 'utf8'),
);
const schemas = {
  ...spec.components.schemas,
  VaultStatus:
    spec.paths['/groups/{groupId}/vault-status'].get.responses['200'].content['application/json']
      .schema,
};
const alias = (name) => (name === 'Error' ? 'ApiErrorBody' : name);
function typeOf(schema) {
  if (schema.$ref) return alias(schema.$ref.split('/').at(-1));
  if (Object.hasOwn(schema, 'const')) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (schema.oneOf || schema.anyOf) return (schema.oneOf || schema.anyOf).map(typeOf).join(' | ');
  if (schema.type === 'array') return 'Array<' + typeOf(schema.items) + '>';
  if (schema.type === 'object') {
    if (typeof schema.additionalProperties === 'object')
      return 'Record<string, ' + typeOf(schema.additionalProperties) + '>';
    const fields = Object.entries(schema.properties || {});
    if (!fields.length)
      return schema.additionalProperties === false
        ? 'Record<string, never>'
        : 'Record<string, unknown>';
    return (
      '{ ' +
      fields
        .map(
          ([key, value]) =>
            key + (schema.required?.includes(key) ? '' : '?') + ': ' + typeOf(value) + ';',
        )
        .join(' ') +
      ' }'
    );
  }
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (['string', 'boolean', 'null'].includes(schema.type)) return schema.type;
  throw new Error('Unsupported schema type');
}
const declarations =
  '// Derived from contracts/openapi.json (REST ' +
  spec.info.version +
  '). Regenerate when response schemas change.\n' +
  Object.entries(schemas)
    .map(([key, schema]) => 'export type ' + alias(key) + ' = ' + typeOf(schema) + ';')
    .join('\n') +
  '\nexport interface ApiSchemas {\n' +
  Object.keys(schemas)
    .map((key) => '  ' + key + ': ' + alias(key) + ';')
    .join('\n') +
  '\n}\n';
for (const [name, value] of [
  ['api-types.ts', declarations],
  ['api-schemas.json', JSON.stringify(schemas, null, 2)],
]) {
  const path = fileURLToPath(new URL('../src/' + name, import.meta.url));
  const formatted = await prettier.format(value, {
    ...(await prettier.resolveConfig(path)),
    filepath: path,
  });
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== formatted)
      throw new Error('Contract types are stale. Run npm run generate:api.');
  } else await writeFile(path, formatted);
}
