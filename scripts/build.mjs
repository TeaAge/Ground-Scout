import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import * as documentation from '../src/documentation.mjs';
import { ACTION_SCHEMAS } from '../src/scout.mjs';
import { PRIMARY_TOOLS, TOOLS } from '../src/tools.mjs';

// Workers receive the same documentation as Node without filesystem imports.
const documentationPlugin = {
  name: 'documentation',
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]documentation\.mjs$/ }, () => ({
      contents: Object.entries(documentation)
        .map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`)
        .join('\n'),
      loader: 'js',
    }));
  },
};

await mkdir('dist/server', { recursive: true });
await mkdir('dist/docs', { recursive: true });
await build({
  entryPoints: ['src/worker.mjs'],
  outfile: 'dist/server/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  plugins: [documentationPlugin],
});
await writeFile(
  'dist/server/wrangler.json',
  JSON.stringify(
    {
      name: 'grundscout',
      main: 'index.js',
      compatibility_date: '2026-09-01',
      // Continues search jobs with background continuation switched on (src/background.mjs).
      triggers: { crons: ['*/10 * * * *'] },
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'grundscout',
          database_id: '00000000-0000-0000-0000-000000000000',
          migrations_dir: '../../drizzle',
        },
      ],
    },
    null,
    2,
  ),
);
await writeFile('dist/docs/tool-schemas.json', JSON.stringify(TOOLS, null, 2) + '\n');
await writeFile('dist/docs/action-schemas.json', JSON.stringify(ACTION_SCHEMAS, null, 2) + '\n');
await writeFile(
  'dist/docs/primary-tool-schemas.json',
  JSON.stringify({ tools: PRIMARY_TOOLS }, null, 2) + '\n',
);
console.log('Worker build ready: dist/server/index.js');
