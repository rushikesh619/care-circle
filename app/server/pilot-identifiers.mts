// Identifier policy for the synthetic-data pilot. Fictional @example.test addresses are always
// accepted. Real addresses are accepted only when CARE_CIRCLE_PILOT_EMAILS explicitly invites
// them (exact address or @domain entry). Health data stays synthetic in every case.
export type IdentifierPolicy = {
  addresses: ReadonlySet<string>;
  domains: ReadonlySet<string>;
};

export const SYNTHETIC_IDENTIFIER = /^[a-z0-9][a-z0-9._+-]{0,63}@example\.test$/;
const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_ENTRIES = 200;

export const closedPolicy: IdentifierPolicy = Object.freeze({
  addresses: new Set<string>(),
  domains: new Set<string>(),
});

export function isDomain(value: string): boolean {
  if (value.length > 253) return false;
  const labels = value.split('.');
  return (
    labels.length >= 2 &&
    labels.every((label) => DOMAIN_LABEL.test(label)) &&
    /[a-z]/.test(labels[labels.length - 1])
  );
}

/** Syntactic check for a normalized (trimmed, lower-case) deliverable mailbox address. */
export function isMailbox(value: string): boolean {
  if (value.length > 254) return false;
  const at = value.lastIndexOf('@');
  if (at < 1 || at !== value.indexOf('@')) return false;
  const local = value.slice(0, at);
  return local.length <= 64 && LOCAL_PART.test(local) && isDomain(value.slice(at + 1));
}

export function parsePilotAllowlist(value: string | undefined): IdentifierPolicy {
  if (value === undefined || value.trim() === '') return closedPolicy;
  const entries = value
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length > MAX_ENTRIES)
    throw new Error('CARE_CIRCLE_PILOT_EMAILS accepts at most ' + MAX_ENTRIES + ' entries.');
  const addresses = new Set<string>(),
    domains = new Set<string>();
  for (const entry of entries) {
    if (entry.startsWith('@') && isDomain(entry.slice(1))) {
      if (entry === '@example.test') continue;
      domains.add(entry.slice(1));
    } else if (isMailbox(entry)) addresses.add(entry);
    else
      throw new Error(
        'CARE_CIRCLE_PILOT_EMAILS must list email addresses or @domain entries, separated by commas.',
      );
  }
  return Object.freeze({ addresses, domains });
}

export function policyAllows(policy: IdentifierPolicy, normalized: string): boolean {
  if (SYNTHETIC_IDENTIFIER.test(normalized)) return true;
  if (!isMailbox(normalized)) return false;
  return (
    policy.addresses.has(normalized) ||
    policy.domains.has(normalized.slice(normalized.indexOf('@') + 1))
  );
}

let cached: { source: string | undefined; policy: IdentifierPolicy } | null = null;
/** Policy from the process environment, parsed once per distinct value. */
export function environmentPolicy(env: NodeJS.ProcessEnv = process.env): IdentifierPolicy {
  const source = env.CARE_CIRCLE_PILOT_EMAILS;
  if (cached === null || cached.source !== source)
    cached = { source, policy: parsePilotAllowlist(source) };
  return cached.policy;
}
