import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (
      entry.isFile() &&
      !entry.name.endsWith('.d.mts') &&
      /\.(?:mjs|cjs|js|mts)$/.test(entry.name)
    )
      yield path;
  }
}

const files = [
  join(root, 'eslint.config.mjs'),
  ...['server', 'src', 'tests', 'scripts'].flatMap((dir) => [...sourceFiles(join(root, dir))]),
];
let failures = 0;
for (const path of files) {
  const result = spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' });
  if (result.status !== 0) failures += 1;
}
console.log(`Syntax checked: ${files.length} files; ${failures} failures.`);
process.exitCode = failures ? 1 : 0;
