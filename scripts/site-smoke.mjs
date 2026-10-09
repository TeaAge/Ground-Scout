// Uses a Sites-issued request credential through hidden stdin. It never forges a user identity.
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
if(process.stdin.isTTY)spawnSync('stty',['-echo'],{stdio:'inherit'});
console.log('Ready for Sites request credential JSON on stdin (input is hidden).');
const rl=createInterface({input:process.stdin});
const line=await new Promise(resolve=>rl.once('line',resolve));rl.close();
if(process.stdin.isTTY)spawnSync('stty',['echo'],{stdio:'inherit'});
const {url,token}=JSON.parse(line),origin=new URL(url).origin;
if(!token||!origin.startsWith('https://')||!new URL(origin).hostname.endsWith('.chatgpt.site'))throw new Error('Sites origin and native request credential required.');
const checks=[],headers={'OAI-Sites-Authorization':'Bearer '+token};let id=0;
async function rpc(path,method,params={}){
 const r=await fetch(origin+path,{method:'POST',redirect:'error',headers:{...headers,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(25000)});
 const body=await r.json();checks.push({path,method,tool:params.name??null,http_status:r.status,is_error:body.result?.isError??!!body.error});assert.equal(r.status,200);assert.equal(body.result?.isError??!!body.error,false);return body.result;
}
try{
 const r=await fetch(origin+'/health',{redirect:'error',headers,signal:AbortSignal.timeout(25000)}),health=await r.json();assert.equal(r.status,200);assert.equal(health.version,'7.0.0');assert.equal(health.storage,true);checks.push({path:'/health',http_status:r.status,version:health.version,storage:health.storage});
 const init=await rpc('/mcp','initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'groundscout-release-smoke',version:'7.0.0'}});assert.equal(init.serverInfo.version,'7.0.0');
 const primary=await rpc('/mcp','tools/list'),advanced=await rpc('/mcp/advanced','tools/list');assert.equal(primary.tools.length,12);assert.equal(advanced.tools.length,71);
 await rpc('/mcp','tools/call',{name:'get_land_capabilities',arguments:{}});
 const jobs=await rpc('/mcp/advanced','tools/call',{name:'list_land_search_jobs',arguments:{}});checks.push({private_tool_read_succeeded:true,job_count:Array.isArray(jobs.structuredContent?.jobs)?jobs.structuredContent.jobs.length:null});
 const md=await fetch(origin+'/audit-v7.md',{redirect:'error',headers,signal:AbortSignal.timeout(25000)});assert.equal(md.status,200);assert.match(md.headers.get('content-type'),/text\/markdown/);assert.match(await md.text(),/GrundScout 7/);checks.push({path:'/audit-v7.md',http_status:md.status});
}finally{
 const result={origin,scope:'Actual private Site HTTPS using native Sites-issued credential; no forged authenticated-user header, no production mutations. This is not an MCP-plugin OAuth installation test.',checks};if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
