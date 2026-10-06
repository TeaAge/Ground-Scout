import { parseHTML } from 'linkedom';

export const STATES = {bw:'Baden-Württemberg',by:'Bayern',be:'Berlin',br:'Brandenburg',hb:'Bremen',hh:'Hamburg',he:'Hessen',mv:'Mecklenburg-Vorpommern',ni:'Niedersachsen',nw:'Nordrhein-Westfalen',rp:'Rheinland-Pfalz',sl:'Saarland',sn:'Sachsen',st:'Sachsen-Anhalt',sh:'Schleswig-Holstein',th:'Thüringen'};
export const TAX = {bw:.05,by:.035,be:.06,br:.065,hb:.055,hh:.055,he:.06,mv:.06,ni:.05,nw:.065,rp:.05,sl:.065,sn:.055,st:.05,sh:.065,th:.05};
export const SEARCH_SCHEMA = {type:'object',properties:{state:{type:'string',enum:['all',...Object.keys(STATES)],default:'all'},use:{type:'string',enum:['all','building','solar'],default:'all'},source:{type:'string',enum:['all','auction','sale'],default:'all'},budget_eur:{type:'number',minimum:100,maximum:100000000,default:20000,description:'Gesamtbudget einschließlich modellierter Erwerbsnebenkosten und Reserve.'},reserve_eur:{type:'number',minimum:0,maximum:100000000,default:0},auction_bid_fraction:{type:'number',minimum:.1,maximum:1,default:1,description:'Nur ein Gebotsszenario relativ zum Verkehrswert, kein Mindest- oder Zuschlagspreis.'},include_unknown:{type:'boolean',default:true},min_area_m2:{type:'number',minimum:0,maximum:100000000,default:0},max_results:{type:'integer',minimum:1,maximum:100,default:40}},additionalProperties:false};
export function validateSearch(input={}) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw new Error('Suchparameter müssen ein Objekt sein.');
  for(const k of Object.keys(input)) if(!SEARCH_SCHEMA.properties[k]) throw new Error('Unbekannter Suchparameter: '+k);
  const o={state:'all',use:'all',source:'all',budget_eur:20000,reserve_eur:0,auction_bid_fraction:1,include_unknown:true,min_area_m2:0,max_results:40,...input};
  for(const [key,s] of Object.entries(SEARCH_SCHEMA.properties)) {
    const v=o[key];if(s.enum&&!s.enum.includes(v)) throw new Error('Ungültiger Wert für '+key);
    if(s.type==='number'||s.type==='integer') if(typeof v!=='number'||!Number.isFinite(v)||v<s.minimum||v>s.maximum||(s.type==='integer'&&!Number.isInteger(v))) throw new Error('Ungültige Zahl für '+key);
    if(s.type==='boolean'&&typeof v!=='boolean') throw new Error('Ungültiger Wert für '+key);
  }
  if(o.reserve_eur>=o.budget_eur) throw new Error('Die Reserve muss kleiner als das Gesamtbudget sein.');
  return o;
}
export const clean = s => String(s??'').replace(/\s+/g,' ').trim();
export function deNumber(s) {
  const m=clean(s).match(/^-?\d[\d.\s]*(?:,\d{0,2})?/);if(!m)return null;
  const t=m[0].replace(/\s/g,'').replace(/\./g,'').replace(/,$/,'').replace(',','.');
  const n=Number(t);return Number.isFinite(n)&&n>0?n:null;
}
export function priceFromText(text) {
  const m=clean(text).match(/(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?\s*(?:€|EUR)/i);return m?deNumber(m[0]):null;
}
export function areaFromText(text) {
  const m=clean(text).match(/(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?\s*(?:m²|m2|qm)/i);return m?deNumber(m[0]):null;
}
export function classify(text) {
  const t=clean(text).toLowerCase();const issues=[];
  if(/(?:\b(?:\d+\s*\/\s*\d+)\s*[- ]?anteil|miteigentumsanteil|ideeller anteil|grundstücksanteil)/i.test(t)) issues.push('Nur Grundstücksanteil');
  if(/wegegrundstück|verkehrsfläche|straßenfläche|strassenfläche|arrondierungsfläche/.test(t)) issues.push('Wege-, Verkehrs- oder Arrondierungsfläche');
  if(/wald|forstwirtschaft|forstfläche/.test(t)) issues.push('Wald / Forst');
  if(/erbbaurecht/.test(t)) issues.push('Erbbaurecht statt Grundstückseigentum');
  if(/altlast|kontaminiert|belasteter boden/.test(t)) issues.push('Hinweis auf Bodenbelastung');
  const negative=/nicht bebaubar|kein bauland|keine bebauung|bebauung (?:ist )?(?:nicht|ausgeschlossen)|kleingarten|schrebergarten|pachtgarten/.test(t);
  const building=!negative&&!issues.some(x=>/wege|wald|anteil/i.test(x))&&/baugrundstück|baugrundstueck|bauland|baureifes land|baugenehmigung|bebauungsplan|§\s*34/.test(t);
  const solar=/solarpark|photovoltaik|pv[- ]?anlage|sondergebiet.{0,25}solar/.test(t)&&!issues.some(x=>/wege|wald|anteil/i.test(x));
  const land=/grundstück|grundstueck|bauland|acker|grünland|gruenland|wiese|freifläche/.test(t);
  return {building_status:negative?'unsuitable':building?'indicated':'unknown',solar_status:solar?'indicated':land&&!negative&&!issues.some(x=>/wege|wald|anteil/i.test(x))?'needs_review':'unsuitable',issues,evidence:clean(text).slice(0,200)};
}
export function germanDate(s) {
  const months=['januar','februar','märz','april','mai','juni','juli','august','september','oktober','november','dezember'];
  const m=clean(s).toLowerCase().match(/(\d{1,2})\.\s*(januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+(\d{4})/);
  if(m)return `${m[3]}-${String(months.indexOf(m[2])+1).padStart(2,'0')}-${m[1].padStart(2,'0')}`;
  const n=clean(s).match(/(\d{1,2})[.\-](\d{1,2})[.\-](\d{4})/);return n?`${n[3]}-${n[2].padStart(2,'0')}-${n[1].padStart(2,'0')}`:null;
}
export function parseAuctions(html,state,now=new Date()) {
  const blocks=html.split(/<!--Aktenzeichen-+>/i).slice(1);const out=[];
  for(const b of blocks) {
    const {document}=parseHTML('<html><body><table>'+b+'</table></body></html>');
    const link=[...document.querySelectorAll('a')].find(x=>x.getAttribute('href')?.includes('button=showZvg'));
    if(!link)continue;
    const url=new URL(link.getAttribute('href').replace(/&amp;/g,'&'),'https://www.zvg-portal.de/');
    const id=url.searchParams.get('zvg_id');if(!id||!/^\d+$/.test(id))continue;
    const fields={};for(const tr of document.querySelectorAll('tr')) {const cells=tr.querySelectorAll('td');if(cells.length>=2)fields[clean(cells[0].textContent)]=clean(cells[1].textContent);}
    const location=fields['Objekt/Lage']||'';const title=location.split(':')[0]||'Grundstück';
    const valueText=Object.entries(fields).find(([k])=>k.startsWith('Verkehrswert'))?.[1]||'';
    const nums=[...valueText.matchAll(/\d[\d. ]*(?:,\d{1,2}|,-)?/g)].map(x=>deNumber(x[0])).filter(Boolean);
    const value=nums.length===1?nums[0]:null;
    const date=fields.Termin||'';const auctionDate=germanDate(date);const canceled=/aufgehoben|eingestellt|abgesetzt/i.test(date+' '+location);
    const links=[...document.querySelectorAll('a')].filter(x=>x.getAttribute('href')?.includes('showAnhang')).map(x=>({title:clean(x.textContent),url:new URL(x.getAttribute('href').trim(),'https://www.zvg-portal.de/').href}));
    out.push({id:`zvg:${state}:${id}`,title,location:clean(location.replace(title+':','')),state,source:'auction',provider:'ZVG-Portal · Justiz',source_url:url.href,price_eur:null,valuation_eur:value,price_kind:'court_valuation',valuation_raw:valueText.slice(0,200),area_m2:areaFromText(location),auction_date:auctionDate,auction_label:date,canceled,expired:!!auctionDate&&auctionDate<now.toISOString().slice(0,10),case_number:clean(link.textContent.replace('(Detailansicht)','')),documents:links.slice(0,3),fetched_at:now.toISOString(),...classify(location)});
  }
  return out;
}
export function parseSales(html,now=new Date()) {
  const {document}=parseHTML(html);const out=[];
  for(const el of document.querySelectorAll('article[data-adid]')) {
    const id=el.getAttribute('data-adid'),href=el.getAttribute('data-href');if(!id||!href?.startsWith('/s-anzeige/'))continue;
    const scripts=el.querySelectorAll('script[type="application/ld+json"]');let data={};
    for(const s of scripts)try{const x=JSON.parse(s.textContent);if(x.title||x.name)data=x;}catch{}
    const heading=el.querySelector('h2,h3');const title=clean(heading?.textContent||data.title||data.name);
    for(const n of el.querySelectorAll('script,style,svg'))n.remove();
    const text=clean(el.textContent),description=clean(data.description||'');
    if(/(?:\bgesuch\b|suche.{0,30}(?:grundstück|grundstueck)|zu vermieten|verpacht|mietgarten|pachtgarten|tausche)/i.test(title))continue;
    const priceNodes=[...el.querySelectorAll('p,span')].map(n=>clean(n.textContent)).filter(t=>t.length<55&&/\d.*(?:€|EUR)/i.test(t));
    const priceText=priceNodes[0]||'';const price=priceFromText(priceText);if(!price||price<100)continue;
    const c=classify(title+' '+description);
    if(!/grundstück|grundstueck|bauland|bauplatz|acker|grünland|wiese|freifläche/i.test(title+' '+description))continue;
    const loc=[...el.querySelectorAll('span')].map(n=>clean(n.textContent)).find(t=>/^\d{5}\s+/.test(t));
    const areaNode=[...el.querySelectorAll('p,span')].map(n=>clean(n.textContent)).find(t=>/^\d[\d., ]*\s*(?:m²|m2|qm)$/.test(t));
    const area=areaFromText(areaNode||'');const perSq=/€\s*\/\s*(?:m²|qm|m2)|€\s*(?:pro|je)\s*(?:m²|qm|m2)/i.test(priceText);
    const auctionAd=/zwangsversteiger|verkehrswert/i.test(title+' '+description);
    out.push({id:`ka:${id}`,title,location:clean(loc||'Ort in der Quelle prüfen'),state:null,source:auctionAd?'auction':'sale',provider:auctionAd?'Kleinanzeigen · Versteigerungsanzeige':'Kleinanzeigen',source_url:'https://www.kleinanzeigen.de'+href,price_eur:auctionAd?null:perSq&&area?Math.round(price*area):perSq?null:price,valuation_eur:auctionAd?price:null,price_kind:auctionAd?'court_valuation':perSq?'asking_price_per_m2':'asking_price',price_per_m2:auctionAd?null:perSq?price:area?Math.round(price/area*100)/100:null,area_m2:area,auction_date:auctionAd?germanDate(description):null,auction_label:auctionAd?'Termin in der Originalquelle prüfen':null,documents:[],fetched_at:now.toISOString(),description:description.slice(0,180),...c});
  }
  return out;
}
export function acquisitionEstimate(item,options) {
  const base=item.source==='auction'?(item.valuation_eur?Math.round(item.valuation_eur*options.auction_bid_fraction):null):item.price_eur;
  const rate=TAX[item.state]??.065;const other=item.source==='auction'?.01:.02;
  return {basis:item.source==='auction'?'Gebotsszenario, kein bekannter Kaufpreis':'Angebotspreis',purchase_eur:base,transfer_tax_rate:rate,other_cost_rate:other,reserve_eur:options.reserve_eur,total_eur:base===null?null:Math.ceil(base*(1+rate+other)+options.reserve_eur),excludes:['Maklerprovision','Erschließung','Altlasten / Abriss','PV-Anlage und Netzanschluss, soweit nicht in der Reserve enthalten','Bestehenbleibende Rechte und zusätzliche Versteigerungskosten'],assumptions:'Grunderwerbsteuer nach bekanntem Bundesland, sonst konservativ 6,5 %. Weitere Gebühren pauschal modelliert; keine verbindliche Kostenberechnung.'};
}
function postal(item){return item.location.match(/\b\d{5}\b/)?.[0]??null;}
export function attachComparables(items) {
  return items.map(item=>{
    if(item.source!=='sale'||!item.price_eur||!item.area_m2||item.building_status!=='indicated'||!postal(item))return {...item,discount:null};
    const comps=items.filter(c=>c.id!==item.id&&c.source==='sale'&&c.price_eur&&c.area_m2&&postal(c)===postal(item)&&c.building_status===item.building_status&&c.area_m2>=item.area_m2*.5&&c.area_m2<=item.area_m2*2);
    if(comps.length<3)return {...item,discount:null};
    const a=comps.map(c=>c.price_eur/c.area_m2).sort((a,b)=>a-b),mid=Math.floor(a.length/2),median=a.length%2?a[mid]:(a[mid-1]+a[mid])/2;
    return {...item,discount:{percent:Math.round((1-item.price_eur/item.area_m2/median)*100),reference_eur:Math.round(median*item.area_m2),basis:'Median von Angebotspreisen gleicher PLZ, ähnlicher Fläche und Kategorie; keine Verkaufspreise oder amtliche Bewertung.',confirmed:false,comparable_count:comps.length,sources:comps.slice(0,8).map(c=>c.source_url)}};
  });
}
export function rankAndFilter(items,options) {
  const unique=[...new Map(items.map(x=>[x.id,x])).values()];const evaluated=attachComparables(unique).map(x=>{
    const costs=acquisitionEstimate(x,options);let score=0;
    if(x.building_status==='indicated')score+=35;if(x.solar_status==='indicated')score+=25;if(x.area_m2)score+=10;if(x.source==='auction')score+=8;
    if(costs.total_eur&&costs.total_eur<=options.budget_eur)score+=20;if(x.discount?.percent>=20)score+=25;score-=x.issues.length*20;
    return {...x,costs,research_score:Math.max(0,Math.min(100,score)),price_signal:x.discount?.percent>=20?'below_comparable_asking_prices':x.source==='auction'?'auction_opportunity':'unproven'};
  });
  return evaluated.filter(x=>!x.canceled&&!x.expired&&x.costs.total_eur!==null&&x.costs.total_eur<=options.budget_eur&&(!options.min_area_m2||x.area_m2>=options.min_area_m2)&&(options.use!=='building'||x.building_status==='indicated'||options.include_unknown&&x.building_status==='unknown'&&!x.issues.some(i=>/wege|wald|anteil/i.test(i)))&&(options.use!=='solar'||x.solar_status==='indicated'||options.include_unknown&&x.solar_status==='needs_review')&&(options.include_unknown||options.use!=='all'||x.building_status==='indicated'||x.solar_status==='indicated')).sort((a,b)=>b.research_score-a.research_score||(a.costs.total_eur??Infinity)-(b.costs.total_eur??Infinity));
}
export function researchPlan(input={}) {
  const o=validateSearch(input);return {filters:o,queries:[`Baugrundstück kaufen ${o.state==='all'?'Deutschland':STATES[o.state]} unter ${o.budget_eur} Euro`, `Grundstück Zwangsversteigerung Verkehrswert ${o.state==='all'?'':STATES[o.state]}`,`Grundstück Direktverkauf Gemeinde ${o.state==='all'?'':STATES[o.state]}`,`Solar Freifläche Sondergebiet Photovoltaik Grundstück ${o.state==='all'?'':STATES[o.state]}`],sources:[{name:'Amtliche Versteigerungen',url:'https://www.zvg-portal.de/index.php?button=Termine%20suchen'},{name:'Bodenrichtwerte',url:'https://www.bodenrichtwerte-boris.de/'},{name:'Bundeseigene Grundstücke',url:'https://www.bundesimmobilien.de/immobilienangebote'},{name:'Öffentliche Versteigerungen',url:'https://www.zoll-auktion.de/'}],verification:['Baurecht bei der Gemeinde: Bebauungsplan, § 34 / § 35, Bauvorbescheid und zulässige Nutzung','Eigentumsumfang, Grundbuch, Baulasten, Wegerecht und Erschließung','Bodenrichtwert zum passenden Stichtag und zur gleichen Nutzungsart; objektspezifische Abschläge begründen','Bei Auktionen: Gutachten, aktueller Termin, geringstes Gebot, Wertgrenzen und bestehenbleibende Rechte','Für PV: Gemeindeplanung und EEG-Förderfähigkeit getrennt prüfen; Netzanschluss schriftlich anfragen','Kaufpreis plus Steuer, Gebühren, Provision, Erschließung, Bodenrisiken und Projektkosten'],budget_note:'20.000 € bleiben ein Gesamtbudget. Ein Verkehrswert oder hypothetisches Gebot ist kein zugesicherter Kaufpreis.'};
}
export function assessLand(input) {
  if(!input||typeof input!=='object'||!Array.isArray(input.candidates)||!input.candidates.length||input.candidates.length>30)throw new Error('1 bis 30 Kandidaten übergeben.');
  const budget=input.budget_eur??20000;if(typeof budget!=='number'||!Number.isFinite(budget)||budget<=0)throw new Error('Ungültiges Budget.');
  return input.candidates.map(c=>{
    if(!c||typeof c!=='object')throw new Error('Ungültiger Kandidat.');
    const price=c.price_eur,ref=c.reference_value_eur,area=c.area_m2;
    for(const [k,v] of Object.entries({price_eur:price,reference_value_eur:ref,area_m2:area}))if(v!==undefined&&v!==null&&(typeof v!=='number'||!Number.isFinite(v)||v<=0))throw new Error('Ungültiger Wert: '+k);
    if(!['asking_price','bid_scenario','court_valuation'].includes(c.price_kind))throw new Error('price_kind muss Angebotspreis, Gebotsszenario oder Verkehrswert kennzeichnen.');
    let refUrl=null;try {const u=new URL(c.reference_url);if(u.protocol==='https:')refUrl=u.href;}catch{}
    const evidenced=!!ref&&!!refUrl&&['appraisal','boris','comparables'].includes(c.reference_type);
    const discount=evidenced&&price&&c.price_kind!=='court_valuation'?Math.round((1-price/ref)*100):null;
    if(c.additional_costs_eur!==undefined&&c.additional_costs_eur!==null&&(typeof c.additional_costs_eur!=='number'||!Number.isFinite(c.additional_costs_eur)||c.additional_costs_eur<0))throw new Error('Ungültige Nebenkosten.');
    const costs=typeof c.additional_costs_eur==='number'?c.additional_costs_eur:null;
    const classification=classify(clean(c.title)+' '+clean(c.description));
    return {id:clean(c.id).slice(0,120),...classification,price_kind:c.price_kind,price_eur:price??null,price_per_m2:price&&area?Math.round(price/area*100)/100:null,discount_percent:discount,reference_url:refUrl,reference_type:c.reference_type??null,reference_date:c.reference_date??null,assessment:discount>=20?'Deutlicher rechnerischer Abschlag gegenüber der angegebenen Referenz; Vergleichbarkeit und Referenzalter prüfen.':'Unterbewertung nicht belegt.',confirmed_undervaluation:false,total_eur:price&&costs!==null?price+costs:null,budget_status:!price||costs===null?'unknown':price+costs<=budget?'within_budget':'over_budget',warnings:[...(c.price_kind==='court_valuation'?['Verkehrswert ist kein Kaufpreis.']:[]),...(c.price_kind==='bid_scenario'?['Gebotsszenario ist kein zugesicherter Zuschlagspreis.']:[]),...(!evidenced?['Eine belastbare Wertereferenz mit HTTPS-Quellenlink fehlt.']:[]),...(costs===null?['Erwerbs- und Projektnebenkosten fehlen.']:[]),'Baurecht und PV-Eignung sind anhand des Angebotstextes nicht rechtsverbindlich bestätigt.']};
  });
}
