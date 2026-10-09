import {opportunities,underwrite} from './opportunities.mjs';
import {inventoryRows,inventoryEvents,backfillInventory,inventoryRefreshTasks} from './market-inventory.mjs';
import {validate} from './finance.mjs';
import {enqueueTasks,createSearchJob,runSearchJob,getSearchJob,listSearchJobs,getSearchTasks,getSearchListing,exportSearchContext,controlSearchJob,retrySearchJob,snapshotSearchJob,importSearchURLs,listSearchDocuments,getSearchDocument,JOB_CREATE_SCHEMA,JOB_RUN_SCHEMA} from './search-jobs.mjs';
import {acceptDiscovery,repairSearch,coverageSearch,requestDocument} from './search-maintenance.mjs';
export const SCOUT_SCHEMA={type:'object',properties:{action:{type:'string',enum:['inventory','events','backfill','refresh','opportunities','underwrite','start','continue','status','jobs','control','retry','tasks','index','listing','export','coverage','discovery','accept_discovery','import_urls','repair','documents','request_document','document','freeze']},parameters:{type:'object',default:{}}},required:['action'],additionalProperties:false};
const instructions='Quellenbehauptungen bleiben unbestätigt; unbekannt ist nicht null Euro. Makler sind enthalten. PDFs nur bei konkretem Bedarf. Für Gewinnprüfung eingefrorenen Bestand und Verwertungs-/Vollkostenmodelle verwenden.';
export async function scout(input,ctx){
 const o=validate(SCOUT_SCHEMA,input),p=o.parameters;
 if(o.action==='inventory')return inventoryRows(p,ctx);
 if(o.action==='events')return inventoryEvents(p,ctx);
 if(o.action==='backfill')return backfillInventory(p,ctx);
 if(o.action==='opportunities')return opportunities(p,ctx);
 if(o.action==='underwrite')return underwrite(p);
 if(o.action==='refresh'){const r=await inventoryRefreshTasks(p,ctx),added=await enqueueTasks(r.job_id,r.tasks,ctx);return {job_id:r.job_id,...added,notice:r.notice,next_action:'continue'};}
 if(o.action==='start'){const r=await createSearchJob(validate(JOB_CREATE_SCHEMA,p),ctx);return compactStatus(r);}
 if(o.action==='continue'){const r=await runSearchJob(validate(JOB_RUN_SCHEMA,p),ctx);return {...compactStatus(r),step:r.step};}
 if(o.action==='status')return compactStatus(await getSearchJob(p,ctx));
 if(o.action==='control')return compactStatus(await controlSearchJob(p,ctx));
 if(o.action==='retry')return retrySearchJob(p,ctx);
 if(o.action==='tasks')return getSearchTasks(p,ctx);
 if(o.action==='jobs')return listSearchJobs(p,ctx);
 if(['index','export'].includes(o.action))return exportSearchContext({sort:'price',detail:o.action==='index'?'brief':'dossier',...p,format:'markdown'},ctx);
 if(o.action==='listing')return getSearchListing({...p,format:'markdown'},ctx);
 if(o.action==='coverage')return coverageSearch(p,ctx);
 if(o.action==='discovery'){const r=await getSearchTasks({...p,status:'waiting_agent',kind:'agent_discovery',limit:p.limit||4},ctx);return {...r,instruction:'Mit deiner verfügbaren Websuche diese Queries abarbeiten; relevante HTTPS-Angebots-/Quellenlinks mit accept_discovery übergeben. Weitere Ergebnisse verfolgen. Danach continue liest die Seiten tatsächlich. Ergebnislinks/Quellensnippets sind kein Eigentums-, Preis- oder Baurechtsnachweis.',tasks:r.tasks.map(t=>({task_key:t.task_key,query:t.query||t.report?.query||null,url:t.url,status:t.status}))};}
 if(o.action==='accept_discovery')return acceptDiscovery(p,ctx);
 if(o.action==='import_urls')return importSearchURLs(p,ctx);
 if(o.action==='repair')return repairSearch(p,ctx);
 if(o.action==='documents')return listSearchDocuments(p,ctx);
 if(o.action==='request_document')return requestDocument(p,ctx);
 if(o.action==='document'){
  const d=await getSearchDocument(p,ctx),start=d.offset_chars,end=start+d.text.length;
  const spans=(d.metadata.page_spans||[{page:d.metadata.page_start,start:0,end:d.total_chars}]).filter(s=>s.end>start&&s.start<end);
  const quote=s=>s.split('\n').map(v=>'> '+v.replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/`/g,'\\`')).join('\n');
  const pages=spans.map(s=>'## Originalseite '+s.page+'\n\n'+quote(d.text.slice(Math.max(0,s.start-start),Math.min(d.text.length,s.end-start))));
  const text='# Quellendokument · unverifiziert\n\nQuelle: '+d.url+'\nGelesene Seiten: '+d.metadata.page_start+'–'+d.metadata.page_end+' / '+d.metadata.total_pages+'\nSHA-256: '+d.metadata.bytes_sha256+'\nTextcursor: '+start+'–'+end+'\n\n'+pages.join('\n\n');
  const {text:rawText,...metadata}=d;return {...metadata,text,format:'markdown',raw_text_next_tool:'get_land_search_document'};
 }
 if(o.action==='freeze')return snapshotSearchJob(p,ctx);
}
function compactStatus(r){return {job_id:r.job_id,title:r.title,status:r.status,requests:r.requests_attempted,records:r.records,frontier:r.frontier,requires_normalization:r.requires_normalization,limits:r.limits,document_policy:r.document_policy,market_complete:false,next_action:r.requires_normalization?'repair':r.frontier.queued?'continue':r.agent_queries_pending?'discovery':'coverage',rules:instructions};}
