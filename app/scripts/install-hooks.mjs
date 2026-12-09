import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// npm installs from app/, while Git hooks belong to the repository root.
const root = fileURLToPath(new URL('../../', import.meta.url));
if (
  process.env.HUSKY !== '0' &&
  process.env.CI !== 'true' &&
  process.env.NODE_ENV !== 'production' &&
  existsSync(new URL('../../.git', import.meta.url))
) {
  process.chdir(root);
  const { default: husky } = await import('husky');
  const message = husky('app/.husky');
  if (message) {
    console.error(message);
    process.exitCode = 1;
  }
}
