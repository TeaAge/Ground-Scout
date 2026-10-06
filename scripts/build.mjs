import {mkdir,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
await mkdir('dist/server',{recursive:true});
await build({entryPoints:['src/worker.mjs'],outfile:'dist/server/index.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true});
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'grundscout',main:'index.js',compatibility_date:'2026-09-01'},null,2));
console.log('Worker build ready: dist/server/index.js');
