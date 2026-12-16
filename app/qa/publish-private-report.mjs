import { publishPrivateReport } from './infrastructure.mjs';
import { storage } from '../server/vault-storage.mts';

try {
  // Recheck bucket versioning and all public-access blocks before writing credentials.
  await storage();
  await publishPrivateReport(process.env.QA_REPORT_DIR);
} catch {
  console.error('Private QA report publication failed. Inspect restricted AWS permissions.');
  process.exitCode = 1;
}
