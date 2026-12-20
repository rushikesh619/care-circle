// Vault virus-scanning policy. ClamAV is the default. VAULT_SCANNER=none is an explicit opt-in
// for the hosted Atlas configuration on hosts that cannot run ClamAV, in the synthetic and the
// real flow alike (owner decision, 20 Dec 2026: allowed in the real flow with a visible warning): uploads keep every other check (size, checksum, file signature, private
// versioned bucket, download-only delivery) and are recorded as NOT_SCANNED, never CLEAN.
export type ScannerPolicy = 'clamav' | 'none';
export type ScanState = 'CLEAN' | 'NOT_SCANNED';

export function scannerPolicy(env: NodeJS.ProcessEnv = process.env): ScannerPolicy {
  const value = env.VAULT_SCANNER ?? '';
  if (value === '' || value === 'clamav') return 'clamav';
  if (value !== 'none') throw new Error('VAULT_SCANNER must be clamav or none.');
  if (env.CARE_CIRCLE_STAGE !== 'synthetic-atlas' || env.NODE_ENV === 'test')
    throw new Error('VAULT_SCANNER=none is allowed only for the hosted synthetic-atlas stage.');
  return 'none';
}

export const scanStateFor = (policy: ScannerPolicy): ScanState =>
  policy === 'none' ? 'NOT_SCANNED' : 'CLEAN';

/**
 * States a stored document may be served in. Unscanned files are available only while the
 * pilot policy is active: switching back to ClamAV hides them until they are uploaded again.
 */
export const acceptedScanStates = (policy: ScannerPolicy): ScanState[] =>
  policy === 'none' ? ['CLEAN', 'NOT_SCANNED'] : ['CLEAN'];

let active: ScannerPolicy | null = null;
/** Policy of this process, read once from the environment. */
export function activeScanner(): ScannerPolicy {
  active ??= scannerPolicy();
  return active;
}

export function scanAccepted(state: unknown, policy: ScannerPolicy = activeScanner()) {
  const accepted: readonly string[] = acceptedScanStates(policy);
  return typeof state === 'string' && accepted.includes(state);
}

/** Mongo filter fragment for documents that may be listed or linked. */
export const acceptedScanFilter = (policy: ScannerPolicy = activeScanner()) => ({
  $in: acceptedScanStates(policy),
});
