import {parseHTML} from 'linkedom';
import {getDocumentProxy} from 'unpdf';
import {clean,classify,germanDate} from './core.mjs';
import {postalLocation} from './geography.mjs';
import {fetchPublic,publicURL} from './network.mjs';
import {brokerDomain} from './source-catalog.mjs';
const LAND=/grundst[üu]ck|grundstueck|bauplatz|bauland|acker|gr[üu]nland|flurst[üu]ck|landwirtschaft|freifl[äa]che|forstfl[äa]che|\bwald\b/i;
const OFFER=/kauf|verkauf|angebot|ausschreib|biet|objekt|zwangsversteiger|verkehrswert/i;
const INTEREST=/grundst|bauplatz|bauland|immobil|objekt|verkauf|angebot|ausschreib|versteiger|zvg|gutacht|expos|bekanntmach|amtsblatt|page|seite|suche|sitemap|rss|atom/i;
function number(s){const n=Number(String(s).replace(/\s/g,'').replace(/\./g,'').replace(',','.'));return Number.isFinite(n)&&n>0?n:null;}
function area(text){const m=text.match(/(?:Grundstücks(?:größe|fläche)|Gesamtfläche|Größe)\s*[:\-]?\s*(\d[\d. ]*(?:,\d{1,6})?)\s*(ha|m²|m2|qm)/i)||text.match(/(\d[\d. ]*(?:,\d{1,6})?)\s*(ha|m²|m2|qm)/i);return m?Math.round(number(m[1])*(m[2].toLowerCase()==='ha'?10000:1)*100)/100:null;}
function digest(s){let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0).toString(16);}
export function priceEvidence(text,areaM2){
 const matches=[...text.matchAll(/(?:Mindest(?:gebot|angebot|kaufpreis)|Verkehrswert|Orientierungswert|Kaufpreis|Preis|Kaufangebot)\s*(?:\([^)]*\))?\s*[:\-]?\s*(\d[\d. ]*(?:,\d{1,2})?)\s*(?:€|EUR|Euro)(\s*(?:\/|pro|je)\s*(?:m²|m2|qm))?/gi)];
 if(!matches.length)return {price_eur:null,price_kind:/nach gebot|bieterverfahren|gegen gebot/i.test(text)?'offer_required':'unknown',price_excerpt:null};
 // Multiple different prices in one block are ambiguous; never select a convenient number.
 if(new Set(matches.map(m=>number(m[1]))).size>1)return {price_eur:null,price_kind:'ambiguous',price_excerpt:matches.map(m=>m[0]).join(' | ').slice(0,500)};
 const m=matches[0],v=number(m[1]),kind=/^Mindest/i.test(m[0])?'minimum_offer':/^Verkehrswert/i.test(m[0])?'valuation_reference':/^Orientierungswert/i.test(m[0])?'guide_value':'asking_price';
 if(kind!=='asking_price')return {price_eur:null,price_kind:kind,[kind==='minimum_offer'?'minimum_offer_eur':'reference_value_eur']:v,price_excerpt:m[0]};
 return {price_eur:m[2]?(areaM2?Math.round(v*areaM2*100)/100:null):v,price_kind:m[2]?'asking_price_per_m2':'asking_price',price_excerpt:m[0],price_per_m2:m[2]?v:null};
}
function plain(node){const copy=node.cloneNode(true);for(const e of copy.querySelectorAll('script,style,svg,noscript,nav,header,footer'))e.remove();for(const e of copy.querySelectorAll('br,p,dt,dd,li,h1,h2,h3,h4,tr'))e.appendChild(copy.ownerDocument.createTextNode(' '));return clean(copy.textContent);}
function absolute(href,base){try{return publicURL(new URL(href,base).href).href;}catch{return null;}}
function candidate(text,title,url,profile,now,index=0,explicit={}){
 if(!LAND.test(title+' '+text)||!OFFER.test(text)||/\b(?:gesuch|suche grundstück|zu vermieten|zu verpachten)\b/i.test(title))return null;
 if(/(?:Immobilienmakler|Maklerprovision|Vermittlungsprovision|Courtage|Maklerunternehmen)/i.test(text)&&!profile.curated)return null;
 const ambiguousArea=/\d+,\d{3}\s*(?:m²|m2|qm)/i.test(text),areaM2=ambiguousArea?null:explicit.area_m2??area(text),geo=postalLocation(text),prices=priceEvidence(text,areaM2);
 const deadline=germanDate(text.match(/(?:Ausschreibung endet|Angebotsfrist(?: bis)?)[^\d]{0,20}(\d{1,2}\.\d{1,2}\.\d{4})/i)?.[1]||'');
 if(explicit.price_eur&&prices.price_kind==='unknown'&&!/mindest|bieterverfahren|zwangsversteigerung/i.test(text))Object.assign(prices,{price_eur:explicit.price_eur,price_kind:'asking_price',price_excerpt:explicit.price_excerpt});
 return {id:'web:'+profile.id+':'+digest(url+'|'+(explicit.property_key||title)),title:clean(title).slice(0,250)||'Grundstücksangebot',location:explicit.location||geo?.postal_code||clean(text).slice(0,150),state:profile.state&&profile.state!=='all'?profile.state:geo?.state??null,state_basis:profile.state&&profile.state!=='all'?'source_region':'postal_reference',geo,source:'sale',provider:profile.name,source_url:url,area_m2:areaM2,valuation_eur:null,...prices,documents:[],fetched_at:now,description:text.slice(0,700),...classify(title+' '+text),source_category:profile.category,source_type_origin:profile.curated?'curated_catalog':'user_declared',source_authority_verified:false,provenance:{url,fetched_at:now,extractor:explicit.extractor||'bounded_html',excerpt:text.slice(0,1600)},offer_deadline:deadline,expired:!!deadline&&deadline<now.slice(0,10),budget_status:prices.price_eur?'cost_model_required':'unknown',area_status:ambiguousArea?'ambiguous_numeric_format':areaM2?'listing_value':'unknown',price_verified:false};
}
export function parsePublicPage(html,url,profile={id:'inspection',name:'Öffentliche Quelle',category:'direct_seller'},now=new Date().toISOString()){
 const {document}=parseHTML(html),title=clean(document.querySelector('title')?.textContent),candidates=[],links=[],documents=[];let brokerExcluded=0;
 for(const a of document.querySelectorAll('a[href],link[rel="alternate"][href],loc')){
  const href=a.localName==='loc'?a.textContent:a.getAttribute('href'),label=clean(a.textContent||a.getAttribute('title')||a.getAttribute('type')||'');if(a.closest('nav,header,footer')&&!profile.link_selector)continue;
  let raw;try{raw=new URL(href,url);if(brokerDomain(raw.hostname)){brokerExcluded++;continue;}}catch{continue;}
  const target=absolute(href,url);if(!target||target===url||/login|logout|warenkorb|datenschutz|impressum|cookie|kontakt|barrierefreiheit|servicenavigation/i.test(raw.pathname))continue;
  const pdf=/\.pdf(?:$|[?])/i.test(target)||/gutachten|expos[ée]|bekanntmachung/i.test(label)&&/pdf/i.test(label);
  if(pdf){documents.push({url:target,title:label||'PDF-Dokument',source_url:url});continue;}
  if(INTEREST.test(raw.pathname+' '+raw.search+' '+label)||a.localName==='loc')links.push({url:target,title:label.slice(0,200),same_origin:raw.origin===new URL(url).origin,kind:/zvg-portal\.de/.test(raw.hostname)?'official_zvg_reference':'discovered_link'});
 }
 let blocks=[];if(profile.listing_selector){try{blocks=[...document.querySelectorAll(profile.listing_selector)];}catch{throw new Error('Ungültiger CSS-Selektor für Angebotsblöcke.');}}
 else blocks=[...document.querySelectorAll('article,[itemscope][itemtype*="Product"],.property-container,.accordion')];
 blocks=blocks.flatMap(b=>{const headings=[...b.children].filter(c=>/^h[1-4]$/.test(c.localName));if(headings.length<2)return [b];return headings.map(h=>{const part=document.createElement('div');part.appendChild(h.cloneNode(true));for(let n=h.nextSibling;n&&!headings.includes(n);n=n.nextSibling)part.appendChild(n.cloneNode(true));return part;});});
 for(const [i,b]of blocks.slice(0,100).entries()){
  const text=plain(b),heading=b.querySelector('h1,h2,h3,h4,.property-title'),t=clean(/^Objektnummer/i.test(heading?.textContent||'')?document.querySelector('h1')?.textContent||heading.textContent:heading?.textContent);
  if(!t||!LAND.test(t+' '+text)||/\(\d+ Objekte?\)|^(?:Unsere Angebote|Was suchen Sie)/i.test(t))continue;const a=heading?.querySelector('a[href]'),target=absolute(a?.getAttribute('href')||url,url)||url;
  if(new URL(target).origin!==new URL(url).origin)continue;const c=candidate(text,t,target,profile,now,i);if(c){c.provenance.url=url;c.documents=[...b.querySelectorAll('a[href]')].map(a=>({url:absolute(a.getAttribute('href'),url),title:clean(a.textContent)})).filter(l=>l.url&&/\.pdf(?:$|[?])/i.test(l.url)).slice(0,10);candidates.push(c);}
 }
 // Structured offers must still refer to an identifiable land object, EUR and an actual Offer.
 function jsonNode(v){if(Array.isArray(v)){v.forEach(jsonNode);return;}if(!v||typeof v!=='object')return;if(v['@graph'])jsonNode(v['@graph']);const type=[v['@type']].flat().join(' ');if(!/Product|RealEstateListing|Residence|Place/i.test(type))return;const offer=Array.isArray(v.offers)?v.offers[0]:v.offers;const t=clean(v.name),text=clean(t+' '+(v.description||'')+' Kaufangebot');if(!LAND.test(t)||!offer||offer.priceCurrency!=='EUR')return;const p=Number(offer.price);if(!Number.isFinite(p)||p<=0)return;const target=absolute(v.url||offer.url||url,url);if(!target||new URL(target).origin!==new URL(url).origin)return;const c=candidate(text,t,target,profile,now,0,{price_eur:p,price_excerpt:'JSON-LD Offer.price='+p+' EUR',extractor:'json_ld_offer'});if(c)candidates.push(c);}
 for(const script of document.querySelectorAll('script[type="application/ld+json"]'))try{jsonNode(JSON.parse(script.textContent));}catch{}
 const main=profile.content_selector?document.querySelector(profile.content_selector):document.querySelector('main,#inhalt,.immomakler-single')||document.body;
 const text=plain(main||document.documentElement);
 if(!candidates.length){const h=clean(document.querySelector('h1')?.textContent||title);const generic=/^(?:Immobilienangebote|Immobilien und Grundstücke|Einfamilienhausgrundstücke|Sonstige Wohnbaugrundstücke|Gewerbegrundstücke und .immobilien|Grundstücke|Zwangsversteigerungen|Immobilien|Suche|Baugrundstücke|Versteigerungstermine)(?:\s*[–|\-].*)?$/i.test(h);if(!generic&&LAND.test(h)&&OFFER.test(text)){const c=candidate(text,h,url,profile,now);if(c)candidates.push(c);}}
 let filtered=links;if(profile.link_selector){try{const chosen=new Set([...document.querySelectorAll(profile.link_selector)].map(a=>absolute(a.getAttribute('href'),url)).filter(Boolean));filtered=links.filter(l=>chosen.has(l.url));}catch{throw new Error('Ungültiger CSS-Selektor für Detailseiten.');}}
 return {title,text,candidates:[...new Map(candidates.map(c=>[c.source_url+'|'+c.title,c])).values()],links:[...new Map(filtered.map(l=>[l.url,l])).values()].slice(0,150),documents:[...new Map(documents.map(l=>[l.url,l])).values()].slice(0,100),broker_excluded:brokerExcluded};
}
async function bytesHash(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export async function readDocument(url,options={}){
 const r=await fetchPublic(url,{...options,max_bytes:6000000}),isPDF=r.text===null;let text,title,details={},metadata={format:isPDF?'pdf':'html',bytes_sha256:await bytesHash(r.bytes),byte_length:r.byte_length,fetched_at:r.fetched_at,robots:r.robots,complete:true};
 if(isPDF){const doc=await getDocumentProxy(new Uint8Array(r.bytes),{isEvalSupported:false,disableFontFace:true,useSystemFonts:false}),limit=Math.min(doc.numPages,options.max_pdf_pages||25),chunks=[];try{for(let i=1;i<=limit;i++){const page=await doc.getPage(i),content=await page.getTextContent();chunks.push(content.items.map(item=>item.str||'').join(' '));}}finally{await doc.loadingTask.destroy();}text=clean(chunks.join('\n'));title=new URL(r.url).pathname.split('/').pop()||'PDF';metadata={...metadata,total_pages:doc.numPages,extracted_pages:limit,complete:limit===doc.numPages,ocr_required:text.length<20};}
 else {const parsed=parsePublicPage(r.text,r.url);text=parsed.text;title=parsed.title;details={links:parsed.links,documents:parsed.documents,candidates:parsed.candidates};}
 const truncated=text.length>64000;return {url:r.url,title,text:text.slice(0,64000),...details,fetched_at:r.fetched_at,metadata:{...metadata,text_truncated:truncated,complete:metadata.complete&&!truncated},cached:r.cached,legal_facts_verified:false,untrusted_content:true};
}
export const INSPECT_SCHEMA={type:'object',properties:{url:{type:'string',maxLength:2000},robots_policy:{type:'string',enum:['observe','respect'],default:'observe'},max_pdf_pages:{type:'integer',minimum:1,maximum:25,default:25},text_chars:{type:'integer',minimum:100,maximum:16000,default:8000}},required:['url'],additionalProperties:false};
export async function inspectURL(input,context){const {validate}=await import('./finance.mjs');const o=validate(INSPECT_SCHEMA,input),d=await readDocument(o.url,o);return {...d,text:d.text.slice(0,o.text_chars),response_text_truncated:d.text.length>o.text_chars};}
export function crawlSession(profile,options={}){return {profile,queue:[{url:publicURL(profile.url).href,depth:0}],seen:new Set(),candidates:[],links:[],documents:[],pages:[],broker_excluded:0,deadline:options.deadline||Date.now()+55000,options};}
export async function crawlStep(s){
 const next=s.queue.shift();if(!next||Date.now()>s.deadline)return false;const key=next.url;if(s.seen.has(key))return true;s.seen.add(key);
 try{const r=await fetchPublic(key,{robots_policy:s.options.robots_policy||s.profile.robots_policy||'observe',refresh:s.options.refresh,max_bytes:3500000});if(r.text===null){s.documents.push({url:r.url,title:'PDF-Dokument'});s.pages.push({url:r.url,status:'document_link',cached:r.cached,robots:r.robots});return true;}
 const parsed=parsePublicPage(r.text,r.url,s.profile,r.fetched_at);s.candidates.push(...parsed.candidates);s.links.push(...parsed.links);s.documents.push(...parsed.documents);s.broker_excluded+=parsed.broker_excluded;s.pages.push({url:r.url,status:'ok',records:parsed.candidates.length,cached:r.cached,fetched_at:r.fetched_at,robots:r.robots});
 const base=new URL(s.profile.url);if(next.depth<(s.profile.max_depth??2)){for(const l of parsed.links){if(new URL(l.url).pathname==='/'||new URL(l.url).origin!==base.origin||s.seen.has(l.url)||s.queue.some(q=>q.url===l.url))continue;s.queue.push({url:l.url,depth:next.depth+1});if(s.queue.length>=150)break;}}
 }catch(e){s.pages.push({url:key,status:'error',error:e.message});}return true;
}
export function crawlReport(s){const failures=s.pages.filter(p=>p.status==='error'),candidates=[...new Map(s.candidates.map(c=>[c.source_url+'|'+c.title,c])).values()],links=[...new Map(s.links.map(l=>[l.url,l])).values()],documents=[...new Map(s.documents.map(l=>[l.url,l])).values()];return {source_id:s.profile.id,provider:s.profile.name,category:s.profile.category,source_type_origin:s.profile.curated?'curated_catalog':'user_declared',status:!s.pages.length?'not_requested':failures.length===s.pages.length?'error':failures.length?'partial':s.profile.role==='javascript_portal'&&!candidates.length?'javascript_rendering_needed':!candidates.length&&s.profile.category==='court'?'reference_only':!candidates.length?'no_candidates_extracted':'ok',candidates,links,documents,pages:s.pages,records:candidates.length,broker_excluded:s.broker_excluded,coverage:{requested_pages:s.pages.length,remaining_discovered_pages:s.queue.length,page_budget_exhausted:s.queue.length>0,time_budget_exhausted:Date.now()>s.deadline,completeness:'bounded_crawl',market_completeness_known:false},generated_at:new Date().toISOString(),legal_facts_verified:false};}
export async function crawlSources(profiles,options={}){const deadline=Date.now()+55000,sessions=profiles.map(p=>crawlSession(p,{...options,deadline}));let remaining=options.page_budget||16,cursor=0;while(remaining>0&&Date.now()<deadline){const batch=[];for(let i=0;i<sessions.length&&batch.length<Math.min(3,remaining);i++){const s=sessions[(cursor+i)%sessions.length];if(s.queue.length&&s.pages.length<(s.profile.max_pages||4))batch.push(s);}if(!batch.length)break;cursor=(sessions.indexOf(batch.at(-1))+1)%sessions.length;remaining-=batch.length;await Promise.allSettled(batch.map(crawlStep));}return sessions.map(crawlReport);}
