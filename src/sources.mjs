import {STATES,parseAuctions,parseSales,rankAndFilter,validateSearch} from './core.mjs';
const cache=new Map(),pending=new Map();
const TTL=15*60*1000;
const HEADERS={'user-agent':'GrundScout/1.0 (private land research; limited requests)','accept':'text/html, text/plain;q=0.9'};
const ALLOWED=new Set(['www.zvg-portal.de','zvg-portal.de','www.kleinanzeigen.de','kleinanzeigen.de']);
async function read(url,init={}) {
  let u=new URL(url);if(u.protocol!=='https:'||!ALLOWED.has(u.hostname))throw new Error('Nicht freigegebene Datenquelle.');
  for(let i=0;i<4;i++) {
    const r=await fetch(u,{...init,headers:{...HEADERS,...init.headers},redirect:'manual',signal:AbortSignal.timeout(14000)});
    if(r.status>=300&&r.status<400){u=new URL(r.headers.get('location'),u);if(u.protocol!=='https:'||!ALLOWED.has(u.hostname))throw new Error('Unerwartete Weiterleitung der Quelle.');continue;}
    if(!r.ok)throw new Error('Quelle antwortet mit HTTP '+r.status);
    const reader=r.body.getReader();let chunks=[],n=0;
    while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>1800000){await reader.cancel();throw new Error('Quellseite überschreitet das Größenlimit.');}chunks.push(value);}
    const bytes=new Uint8Array(n);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length;}
    const ct=r.headers.get('content-type')||'';return new TextDecoder(/charset=iso-8859-1|charset=windows-1252/i.test(ct)?'windows-1252':'utf-8').decode(bytes);
  }
  throw new Error('Zu viele Weiterleitungen.');
}
export function allowedByRobots(text,path) {
  let agents=[],rules=[],groups=[],hasRules=false;
  for(const raw of text.split(/\r?\n/)) {
    const line=raw.replace(/#.*/,'').trim(),i=line.indexOf(':');if(i<0)continue;
    const k=line.slice(0,i).trim().toLowerCase(),v=line.slice(i+1).trim();
    if(k==='user-agent'){if(hasRules){groups.push({agents,rules});agents=[];rules=[];hasRules=false;}agents.push(v.toLowerCase());}
    else if((k==='allow'||k==='disallow')&&agents.length){hasRules=true;if(v)rules.push({allow:k==='allow',pattern:v});}
  }
  groups.push({agents,rules});const matches=groups.filter(g=>g.agents.includes('*')).flatMap(g=>g.rules).filter(r=>{
    const pattern=r.pattern.replace(/[.+?^{}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');try{return new RegExp('^'+pattern).test(path);}catch{return false;}
  }).sort((a,b)=>b.pattern.replace(/\*/g,'').length-a.pattern.replace(/\*/g,'').length||Number(b.allow)-Number(a.allow));
  return !matches.length||matches[0].allow;
}
async function cached(key,fn,ttl=TTL) {
  const old=cache.get(key);if(old&&Date.now()-old.time<ttl)return {...old.value,cached:true};
  if(pending.has(key))return pending.get(key);
  const job=fn().then(value=>{cache.set(key,{time:Date.now(),value});if(cache.size>80)cache.delete(cache.keys().next().value);return {...value,cached:false};}).finally(()=>pending.delete(key));pending.set(key,job);return job;
}
async function permitted(url,init={}) {
  const u=new URL(url);const robot=await cached('robots:'+u.origin,async()=>({text:await read(u.origin+'/robots.txt')}),24*60*60*1000);
  if(!allowedByRobots(robot.text,u.pathname+u.search))throw new Error('Die Quelle schließt diesen Abruf über robots.txt aus.');
  return read(url,init);
}
async function pool(values,fn,concurrency=3){const results=[];let index=0;await Promise.all(Array.from({length:Math.min(concurrency,values.length)},async()=>{while(index<values.length){const i=index++;try{results[i]=await fn(values[i]);}catch(e){results[i]={error:e.message};}}}));return results;}
async function auctions(state) {
  return cached('auction:'+state,async()=>{
    const body=new URLSearchParams({land_abk:state,ger_id:'0',order_by:'2',vtermin:new Date().toISOString().slice(0,10)});
    for(const x of ['15','16','17'])body.append('obj_arr[]',x);
    const html=await permitted('https://www.zvg-portal.de/index.php?button=Suchen&all=1',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:body.toString()});
    const items=parseAuctions(html,state);
    if(!items.length&&!/keine[\s\S]{0,100}(?:termine|objekte|ergebnisse|gefunden)|0 Treffer|keine Einträge/i.test(html))throw new Error('Keine Termine lesbar; leere Liste oder geändertes Seitenformat.');
    return {items,state,provider:'ZVG-Portal',fetched_at:new Date().toISOString(),status:'ok'};
  });
}
async function sales(use) {
  const terms=use==='solar'?['acker','freiflaeche']:use==='building'?['baugrundstueck']:['baugrundstueck','acker'];
  return cached('sale:'+use,async()=>{
    const jobs=terms.flatMap(term=>[1,2].map(page=>({term,page})));const batches=await pool(jobs,async({term,page})=>{
      const url=`https://www.kleinanzeigen.de/s-grundstuecke-garten/${page>1?'seite:'+page+'/':''}${term}/k0c207`;
      const html=await permitted(url);const items=parseSales(html);
      if(!items.length&&!/keine (?:Anzeigen|Ergebnisse)|0 Ergebnisse/i.test(html))throw new Error('Keine Verkaufsangebote lesbar; Suchseite oder Format prüfen.');
      return {items,url};
    },2);
    return {items:batches.flatMap(x=>x.items||[]),provider:'Kleinanzeigen',status:batches.some(x=>x.error)?'partial':'ok',errors:batches.filter(x=>x.error).map(x=>x.error),fetched_at:new Date().toISOString(),pages:jobs.length};
  });
}
export async function searchLand(input={}) {
  const options=validateSearch(input);const states=options.state==='all'?Object.keys(STATES):[options.state];
  const [a,s]=await Promise.all([options.source==='sale'?[]:pool(states,auctions),options.source==='auction'?null:sales(options.use).catch(e=>({items:[],status:'error',error:e.message,provider:'Kleinanzeigen'}))]);
  let market=s?.items||[];
  // Verkaufsangebote haben auf der Übersicht oft kein belastbares Bundesland. Nicht raten.
  if(options.state!=='all')market=market.filter(x=>x.state===options.state);
  const raw=[...a.flatMap(x=>x.items||[]),...market];const ranked=rankAndFilter(raw,options);
  return {filters:options,results:ranked.slice(0,options.max_results),total_matches:ranked.length,scanned_records:raw.length,generated_at:new Date().toISOString(),sources:[...a.map((x,i)=>({provider:'ZVG-Portal',state:states[i],status:x.error?'error':x.status,records:x.items?.length||0,cached:x.cached??false,fetched_at:x.fetched_at??null,error:x.error??null})),...(s?[{provider:'Kleinanzeigen',status:options.state!=='all'?'not_region_verified':s.status,records:market.length,pages:s.pages,cached:s.cached??false,fetched_at:s.fetched_at??null,error:s.error??null,errors:s.errors??[]}]:[])],coverage_notes:['Deutschlandweit bedeutet Abfrage der 16 Bundesländer im amtlichen Portal, keine vollständige Marktdeckung. Nicht alle Gerichte und Anlagen sind dort vollständig veröffentlicht.','Verkaufsangebote sind eine begrenzte Stichprobe öffentlich abrufbarer Kleinanzeigen-Suchseiten; keine vollständige Portalsuche.','Bei Bundeslandfilter werden Verkaufsangebote ohne belegtes Bundesland ausgeschlossen.','Wald, Wege und Anteile sind gekennzeichnet. Unbebaute Grundstücke haben ohne weiteren Nachweis kein bestätigtes Baurecht.','Preisabschläge beziehen sich gegebenenfalls auf vergleichbare Angebotspreise; eine sichere Unterbewertung wird nicht behauptet.','Auktionen werden nach Verkehrswert bzw. gewähltem Gebotsszenario gefiltert. Zuschlagspreis, Wertgrenzen und bestehenbleibende Rechte bleiben offen.','Cache: 15 Minuten, Abrufzeit je Quelle ausgewiesen. Amtsdokumente und gesperrte Detailseiten werden verlinkt, nicht automatisiert abgerufen.']};
}
