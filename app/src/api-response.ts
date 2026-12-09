import type { ApiSchemas } from './api-types';
import definitions from './api-schemas.json';

export type ApiRequest = (path: string, options?: RequestInit) => Promise<unknown>;
export type RequestBody = Record<string, unknown>;
export type Page<T> = { items: T[]; nextCursor: string | null };
type Schema = {
  $ref?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  oneOf?: Schema[];
  anyOf?: Schema[];
  properties?: Record<string, Schema | undefined>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  uniqueItems?: boolean;
};
const schemas: Record<string, Schema> = definitions;
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function matches(schema: Schema, value: unknown): boolean {
  if (schema.$ref) {
    const key = schema.$ref.split('/').at(-1);
    return !!key && !!schemas[key] && matches(schemas[key], value);
  }
  if ('const' in schema && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.oneOf) return schema.oneOf.filter((s) => matches(s, value)).length === 1;
  if (schema.anyOf) return schema.anyOf.some((s) => matches(s, value));
  switch (schema.type) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return (
        typeof value === 'string' &&
        value.length >= (schema.minLength ?? 0) &&
        value.length <= (schema.maxLength ?? Infinity) &&
        (!schema.pattern || new RegExp(schema.pattern).test(value))
      );
    case 'integer':
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (schema.type !== 'integer' || Number.isInteger(value)) &&
        value >= (schema.minimum ?? -Infinity) &&
        value <= (schema.maximum ?? Infinity)
      );
    case 'array': {
      if (!Array.isArray(value)) return false;
      const values: unknown[] = value;
      return (
        values.length >= (schema.minItems ?? 0) &&
        values.length <= (schema.maxItems ?? Infinity) &&
        (!schema.items || values.every((v) => matches(schema.items!, v))) &&
        (!schema.uniqueItems ||
          new Set(values.map((v) => JSON.stringify(v))).size === values.length)
      );
    }
    case 'object':
      if (!isRecord(value)) return false;
      if (schema.required?.some((key) => !Object.hasOwn(value, key))) return false;
      return Object.entries(value).every(([key, v]) => {
        const field =
          schema.properties && Object.hasOwn(schema.properties, key)
            ? schema.properties[key]
            : undefined;
        if (field) return matches(field, v);
        if (schema.additionalProperties === false) return false;
        if (typeof schema.additionalProperties === 'object')
          return matches(schema.additionalProperties, v);
        return true;
      });
    default:
      return 'const' in schema || !!schema.enum;
  }
}
// Structural response checks; authoritative format/business validation remains on the server.
export function isResponse<K extends keyof ApiSchemas>(
  name: K,
  value: unknown,
): value is ApiSchemas[K] {
  return matches(schemas[name], value);
}
export function parseResponse<K extends keyof ApiSchemas>(name: K, value: unknown): ApiSchemas[K] {
  if (!isResponse(name, value)) throw new Error('INVALID_API_RESPONSE');
  return value;
}
export async function readResponse<K extends keyof ApiSchemas>(
  request: ApiRequest,
  name: K,
  path: string,
  options?: RequestInit,
): Promise<ApiSchemas[K]> {
  return parseResponse(name, await request(path, options));
}
export const pageReader =
  <K extends keyof ApiSchemas>(name: K) =>
  (value: unknown) =>
    parseResponse(name, value);
export function human(value: unknown): string {
  return (
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : 'Unknown'
  ).replaceAll('_', ' ');
}
export function tokenClaims(token: string): { sub: string; exp: number } {
  const part = token.split('.')[1];
  if (!part) throw new Error('INVALID_SESSION_TOKEN');
  const data: unknown = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')));
  if (
    !isRecord(data) ||
    typeof data.sub !== 'string' ||
    typeof data.exp !== 'number' ||
    !Number.isFinite(data.exp)
  )
    throw new Error('INVALID_SESSION_TOKEN');
  return { sub: data.sub, exp: data.exp };
}
