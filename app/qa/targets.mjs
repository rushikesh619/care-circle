// Target selection is explicit: no unrecognized target can fall back to the full suite.
export const qaTargets = Object.freeze({
  quality: [],
  'source-security': [],
  redis: [],
  'mocked-browser': [],
  atlas: [],
  'atlas-election': [],
  api: ['integration', 'expanded-api', 'business-journeys'],
  auth: ['auth-role-matrix', 'identity-lifecycle'],
  recovery: ['transaction-recovery', 'distributed-recovery'],
  vault: ['vault-http'],
  fixtures: [],
  browser: [],
  dast: [],
  faults: ['mongo-faults', 'vault-faults'],
});

export function selectTarget(args, configured) {
  const options = args.filter((arg) => arg.startsWith('--module='));
  if (options.length > 1) throw new Error('Select only one module per isolated runner.');
  const target = options.length ? options[0].slice('--module='.length) : (configured ?? 'full');
  if (target !== 'full' && !Object.hasOwn(qaTargets, target)) throw new Error('Unknown QA module.');
  return target;
}

export function targetNeedsCloud(target) {
  return !['quality', 'source-security', 'redis', 'mocked-browser'].includes(target);
}

export function databaseSlot(target) {
  if (target === 'api') return 'functional';
  if (target === 'fixtures') return 'vault';
  if (target === 'atlas-election') return 'atlas';
  if (['atlas', 'auth', 'browser', 'dast', 'vault', 'faults', 'recovery'].includes(target))
    return target;
  throw new Error('No persistent database slot for this QA module.');
}
