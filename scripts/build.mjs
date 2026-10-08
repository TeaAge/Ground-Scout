import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {build} from 'esbuild';
await writeFile('src/llm-guide.mjs','export const LLM_GUIDE='+JSON.stringify(await readFile('docs/llm-recherche.md','utf8'))+';\n');
await writeFile('src/llm-schema.mjs','export const LLM_PACKET_SCHEMA='+JSON.stringify(JSON.parse(await readFile('docs/llm-listing-schema.json','utf8')))+';\n');
await writeFile('src/exploitation-guide.mjs','export const EXPLOITATION_GUIDE='+JSON.stringify(await readFile('docs/grundstueck-verwertung.md','utf8'))+';\nexport const EXPLOITATION_SOURCES='+JSON.stringify(JSON.parse(await readFile('docs/verwertungs-quellen.json','utf8')))+';\n');
await mkdir('dist/server',{recursive:true});
await build({entryPoints:['src/worker.mjs'],outfile:'dist/server/index.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true});
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'grundscout',main:'index.js',compatibility_date:'2026-09-01',d1_databases:[{binding:'DB',database_name:'grundscout',database_id:'00000000-0000-0000-0000-000000000000',migrations_dir:'../../drizzle'}]},null,2));
console.log('Worker build ready: dist/server/index.js');
