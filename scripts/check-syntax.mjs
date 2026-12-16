import { globSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// node --check accepts a single filename. Check every module, even unimported scripts.
const files = globSync(['{src,scripts,tests}/**/*.{mjs,js,cjs}', 'eslint.config.mjs']);
if (!files.length) throw new Error('No JavaScript files found');
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}
console.log('Syntax checked:', files.length, 'files');
