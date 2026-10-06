import {STATES,parseAuctions,parseSales,rankAndFilter,validateSearch} from './core.mjs';
import {recordObservations} from './history.mjs';
const cache=new Map(),pending=new Map();
const TTL=15*60*1000;
const HEADERS={'user-agent':'GrundScout/2.1 (private land research; limited requests)','accept':'text/html, text/plain;q=0.9'};
const ALLOWED=new Set(['www.zvg-portal.de','zvg-portal.de','www.kleinanzeigen.de','kleinanzeigen.de','www.gesetze-im-internet.de','www.bundesimmobilien.de','www.zoll-auktion.de','www.bodenrichtwerte-boris.de','bodenrichtwerte-boris.de','www.berlin.de','www.bundesnetzagentur.de']);
let activeRequests=0;const waiting=[];
async function read(url,init={}) {
  if(activeRequests>=3)await new Promise(resolve=>waiting.push(resolve));
  else activeRequests++;
  try{return await readNetwork(url,init);}finally{const next=waiting.shift();if(next)next();else activeRequests--;}
}
async function readNetwork(url,init={}) {
  let u=new URL(url);if(u.protocol!=='https:'||!ALLOWED.has(u.hostname))throw new Error('Nicht freigegebene Datenquelle.');
  for(let i=0;i<4;i++) {
    const r=await fetch(u,{...init,headers:{...HEADERS,...init.headers},redirect:'manual',signal:AbortSignal.timeout(14000)});
    if(r.status>=300&&r.status<400){if(init.reject_redirect)throw new Error('Dokument-Weiterleitung: endgültige öffentliche URL selbst auswählen.');u=new URL(r.headers.get('location'),u);if(u.protocol!=='https:'||!ALLOWED.has(u.hostname))throw new Error('Unerwartete Weiterleitung der Quelle.');continue;}
    if(init.document_capture&&!/text\/|application\/(?:json|xhtml\+xml)/i.test(r.headers.get('content-type')||''))throw new Error('Dokument ist kein automatisch lesbarer HTML-/Textinhalt. PDF-Inhalt bei Bedarf als eingereichten Text hinterlegen; er wird dann nicht als unabhängig abgerufen behandelt.');
    if(!r.ok)throw new Error('Quelle antwortet mit HTTP '+r.status);
    const reader=r.body.getReader();let chunks=[],n=0;
    while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>1800000){await reader.cancel();throw new Error('Quellseite überschreitet das Größenlimit.');}chunks.push(value);}
    const bytes=new Uint8Array(n);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length;}
    const ct=r.headers.get('content-type')||'';return new TextDecoder(/charset=iso-8859-1|charset=windows-1252/i.test(ct)?'windows-1252':'utf-8').decode(bytes);
  }
  throw new Error('Zu viele Weiterleitungen.');
}
export function allowedByRobots(text,path,agent='grundscout') {
  let agents=[],rules=[],groups=[],hasRules=false;
  for(const raw of text.split(/\r?\n/)) {
    const line=raw.replace(/#.*/,'').trim(),i=line.indexOf(':');if(i<0)continue;
    const k=line.slice(0,i).trim().toLowerCase(),v=line.slice(i+1).trim();
    if(k==='user-agent'){if(hasRules){groups.push({agents,rules});agents=[];rules=[];hasRules=false;}agents.push(v.toLowerCase());}
    else if((k==='allow'||k==='disallow')&&agents.length){hasRules=true;if(v)rules.push({allow:k==='allow',pattern:v});}
  }
  groups.push({agents,rules});const specificity=g=>Math.max(-1,...g.agents.map(a=>a==='*'?0:agent.toLowerCase().includes(a)?a.length:-1));const best=Math.max(-1,...groups.map(specificity));const matches=groups.filter(g=>specificity(g)===best&&best>=0).flatMap(g=>g.rules).filter(r=>{
    const pattern=r.pattern.replace(/[.+?^{}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');try{return new RegExp('^'+pattern).test(path);}catch{return false;}
  }).sort((a,b)=>b.pattern.replace(/\*/g,'').length-a.pattern.replace(/\*/g,'').length||Number(b.allow)-Number(a.allow));
  return !matches.length||matches[0].allow;
}
async function cached(key,fn,ttl=TTL,refresh=false) {
  const old=cache.get(key);if(!refresh&&old&&Date.now()-old.time<ttl)return {...old.value,cached:true};
  if(pending.has(key))return pending.get(key);
  const job=fn().then(value=>{cache.set(key,{time:Date.now(),value});if(cache.size>80)cache.delete(cache.keys().next().value);return {...value,cached:false};}).finally(()=>pending.delete(key));pending.set(key,job);return job;
}
async function permitted(url,init={}) {
  const u=new URL(url);const robot=await cached('robots:'+u.origin,async()=>({text:await read(u.origin+'/robots.txt')}),24*60*60*1000);
  if(!allowedByRobots(robot.text,u.pathname+u.search))throw new Error('Die Quelle schließt diesen Abruf über robots.txt aus.');
  return read(url,init);
}
export async function readPublicDocument(url){return permitted(url,{reject_redirect:true,document_capture:true});}
async function pool(values,fn,concurrency=3){const results=[];let index=0;await Promise.all(Array.from({length:Math.min(concurrency,values.length)},async()=>{while(index<values.length){const i=index++;try{results[i]=await fn(values[i]);}catch(e){results[i]={error:e.message};}}}));return results;}
async function auctions(state,refresh=false) {
  return cached('auction:'+state,async()=>{
    const body=new URLSearchParams({land_abk:state,ger_id:'0',order_by:'2',vtermin:new Date().toISOString().slice(0,10)});
    for(const x of ['15','16','17'])body.append('obj_arr[]',x);
    const html=await permitted('https://www.zvg-portal.de/index.php?button=Suchen&all=1',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:body.toString()});
    const items=parseAuctions(html,state);
    if(!items.length&&!/keine[\s\S]{0,100}(?:termine|objekte|ergebnisse|gefunden)|0 Treffer|keine Einträge|Insgesamt\s*(?:<[^>]*>\s*)*0\b/i.test(html))throw new Error('Keine Termine lesbar; leere Liste oder geändertes Seitenformat.');
    return {items,state,provider:'ZVG-Portal',fetched_at:new Date().toISOString(),status:'ok'};
  },TTL,refresh);
}
export function saleJobs(options){
  const defaults=options.use==='solar'?['freiflaeche','acker','gruenland','solar','teilflaeche']:options.use==='building'?['baugrundstueck','bauplatz','bauland','restgrundstueck','teilflaeche','abrissgrundstueck']:['baugrundstueck','bauplatz','restgrundstueck','teilflaeche','acker','gruenland','freiflaeche'];
  const terms=options.sale_terms.length?[...new Set(options.sale_terms)]:defaults;
  const all=Array.from({length:options.sale_pages},(_,i)=>i+1).flatMap(page=>terms.map(term=>({term,page})));
  return {jobs:all.slice(0,options.sale_request_budget),planned:all.length,terms};
}
async function sales(options) {
  const {jobs,planned,terms}=saleJobs(options);
  return cached('sale:'+JSON.stringify(jobs),async()=>{
    const batches=await pool(jobs,async({term,page})=>{
      const url=`https://www.kleinanzeigen.de/s-grundstuecke-garten/${page>1?'seite:'+page+'/':''}${term}/k0c207`;
      const html=await permitted(url);const items=parseSales(html);
      if(!items.length&&!/keine (?:Anzeigen|Ergebnisse)|0 Ergebnisse/i.test(html))throw new Error('Keine Verkaufsangebote lesbar; Suchseite oder Format prüfen.');
      return {items,url,term,page,status:'ok'};
    },2);
    return {items:batches.flatMap(x=>x.items||[]),provider:'Kleinanzeigen',status:batches.some(x=>x.error)?'partial':'ok',errors:batches.filter(x=>x.error).map(x=>x.error),fetched_at:new Date().toISOString(),pages:jobs.length,coverage:{terms,requested_pages:jobs.length,planned_pages:planned,request_budget_exhausted:jobs.length<planned,pages:batches.map((x,i)=>({term:jobs[i].term,page:jobs[i].page,status:x.error?'error':'ok',records:x.items?.length||0,error:x.error??null})),completeness:'bounded_sample'}};
  },TTL,options.refresh);
}
export async function searchLand(input={},context={}) {
  const options=validateSearch(input);const states=options.state==='all'?Object.keys(STATES):[options.state];
  const [a,s]=await Promise.all([options.source==='sale'?[]:pool(states,state=>auctions(state,options.refresh)),options.source==='auction'?null:sales(options).catch(e=>({items:[],status:'error',error:e.message,provider:'Kleinanzeigen'}))]);
  let market=s?.items||[];
  // Verkaufsangebote haben auf der Übersicht oft kein belastbares Bundesland. Nicht raten.
  if(options.state!=='all')market=market.filter(x=>x.state===options.state||options.include_unverified_regions&&!x.state).map(x=>!x.state?{...x,region_unverified:true,issues:[...x.issues,'Bundesland nicht bestätigt']}:x);
  const raw=[...a.flatMap(x=>x.items||[]),...market];const ranked=rankAndFilter(raw,options);
  let history={status:'disabled',saved:0};if(options.record_history)try{history=await recordObservations([...new Map([...ranked,...raw].map(x=>[x.id,x])).values()],context);}catch{history={status:'unavailable',saved:0,error:'Suche erfolgreich, Historie derzeit nicht speicherbar.'};}
  return {filters:options,history,confirmed_deals:0,auction_affordability_verified:false,results:ranked.slice(options.offset,options.offset+options.max_results),total_matches:ranked.length,next_offset:options.offset+options.max_results<ranked.length?options.offset+options.max_results:null,summary:{auction_terms_required:ranked.filter(x=>x.source==='auction').length,sale_model_fits:ranked.filter(x=>x.source==='sale').length,building_indicated:ranked.filter(x=>x.building_status==='indicated').length,solar_indicated:ranked.filter(x=>x.solar_status==='indicated').length,auction:ranked.filter(x=>x.source==='auction').length,sale:ranked.filter(x=>x.source==='sale').length},scanned_records:raw.length,generated_at:new Date().toISOString(),sources:[...a.map((x,i)=>({provider:'ZVG-Portal',state:states[i],status:x.error?'error':x.status,records:x.items?.length||0,cached:x.cached??false,fetched_at:x.fetched_at??null,error:x.error??null})),...(s?[{provider:'Kleinanzeigen',status:s.status,region_basis:options.state!=='all'?'postal_reference_or_explicit_state':null,records:market.length,pages:s.pages,coverage:s.coverage??null,cached:s.cached??false,fetched_at:s.fetched_at??null,error:s.error??null,errors:s.errors??[]}]:[])],coverage_notes:['Deutschlandweit bedeutet Abfrage der 16 Bundesländer im amtlichen Portal, keine vollständige Marktdeckung. Nicht alle Gerichte und Anlagen sind dort vollständig veröffentlicht.','Verkaufsangebote: mehrere Suchbegriffe in einer begrenzten Seitenstichprobe, Seite für Seite über die Begriffe verteilt. Vollständige Marktabdeckung und bekannte Trefferquote werden nicht behauptet; Begriffe, geladene Seiten und Abrufgrenze sind ausgewiesen.','Bei Bundeslandfilter werden Verkaufsangebote ohne belegtes Bundesland standardmäßig ausgeschlossen; optional können sie ausdrücklich als ungeprüft angezeigt werden. Orts- und PLZ-Filter prüfen den sichtbaren Quellentext. Verkaufs-Bundesländer werden bei eindeutiger PLZ über GeoNames abgeleitet; die Zuordnung ist keine amtliche Flurstücksauskunft.','Wald, Wege und Anteile sind gekennzeichnet. Unbebaute Grundstücke haben ohne weiteren Nachweis kein bestätigtes Baurecht.','Preisabschläge beziehen sich gegebenenfalls auf vergleichbare Angebotspreise; eine sichere Unterbewertung wird nicht behauptet.','Auktions-Vorauswahl immer mit 100 % Verkehrswert plus Modellkosten und Sicherheitsliquidität. Ein frei gewähltes niedriges Gebot kann keine zusätzliche Budgetpassung erzeugen. Zuschlag und Versteigerungsbedingungen bleiben unbekannt.','Umkreissuche: ungefähre Distanz zwischen PLZ-Mittelpunkten, keine Grundstückskoordinaten. Quelle: GeoNames (www.geonames.org), Datenstand 06.10.2026; mehrdeutige PLZ ausgeschlossen.',
'Cache: 15 Minuten; maximal drei gleichzeitige Netzabrufe, Abrufzeit je Quelle ausgewiesen. Amtsdokumente und gesperrte Detailseiten werden verlinkt, nicht automatisiert abgerufen.']};
}
