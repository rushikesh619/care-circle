import { readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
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
  ...['server', 'src', 'tests', 'scripts', 'qa'].flatMap((dir) => [
    ...sourceFiles(join(root, dir)),
  ]),
];
let failures = 0;
for (const path of files) {
  try {
    const result = path.endsWith('.mts')
      ? spawnSync(process.execPath, ['--input-type=module', '--check'], {
          input: stripTypeScriptTypes(readFileSync(path, 'utf8'), { mode: 'strip' }),
          stdio: ['pipe', 'inherit', 'inherit'],
        })
      : spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' });
    if (result.status !== 0) {
      console.error('Syntax check failed: ' + path);
      failures += 1;
    }
  } catch {
    console.error('Syntax check failed: ' + path);
    failures += 1;
  }
}
console.log(`Syntax checked: ${files.length} files; ${failures} failures.`);
process.exitCode = failures ? 1 : 0;
