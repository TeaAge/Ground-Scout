import {unitPriceIndicated,areaEvidence} from './prices.mjs';
// Retrieval policy, not investment or legal verification.
export function offerQuality(r){
 const title=String(r.title||''),text=String(r.source_text||r.description||'');
 const wanted=/\b(?:gesucht|gesuch)\b|^(?:suche|wir suchen|ich suche)\b/i.test(title);
 const rental=r.transaction_type==='rental'||/\b(?:zu vermieten|zur miete|zur pacht|zu verpachten|zum anpachten|mietgarten|pachtgarten)\b/i.test(title)||/(?:Art|Angebotsart|Transaktionsart)\s*:?\s*(?:Mieten|Miete|Pacht)\b/i.test(text);
 const symbolic=r.price_eur!=null&&r.price_eur<100&&!/per_m2|per_ha/.test(r.price_kind||'');
 return {version:5,kind:wanted?'wanted':rental?'rental':'candidate',excluded_from_sale_views:wanted||rental,reason:wanted?'Kaufgesuch':rental?'Miete/Pachtangebot':null,symbolic_price:symbolic};
}
export function normalizeOffer(r){
 const quality=offerQuality(r),facts=areaEvidence(r.source_text||r.title||'',r.area_m2),out={...r,offer_quality:quality,...(['minimum','range','conflicting'].includes(facts.area_kind)?facts:{})};
 if(/(?:^|\.)kleinanzeigen\.de$/.test(new URL(r.source_url).hostname)&&/^asking_price/.test(r.price_kind||'')&&r.display_price_eur_claim>0&&!r.price_unit_ambiguous){const per=unitPriceIndicated('',r.display_price_eur_claim,r.source_text||''),total=per?(out.area_m2?r.display_price_eur_claim*out.area_m2:null):r.display_price_eur_claim;out.price_eur=total;out.price_kind=per?'asking_price_per_m2':'asking_price';if(per&&facts.area_min_m2)out.minimum_total_price_claim_eur=r.display_price_eur_claim*facts.area_min_m2;}
 if(facts.area_conflict||r.area_conflict){out.price_eur=null;out.price_unit_ambiguous=true;out.issues=[...new Set([...(r.issues||[]),'Flächenwiderspruch: Gesamtkaufpreis ungeklärt'])];}
 if(out.extraction_stage!=='detail'&&out.building_status==='indicated'&&out.price_eur&&out.area_m2&&out.price_eur/out.area_m2<1){out.previous_price_claim_eur=out.price_eur;out.price_eur=null;out.price_review_required=true;out.price_kind='unknown';out.issues=[...new Set([...(out.issues||[]),'Sehr niedrige Bauland-Preisangabe: Gesamtkaufpreis und Einheit auf Detailseite klären'])];}
 if(out.price_eur!==null&&out.price_eur<100&&!/per_m2|per_ha/.test(out.price_kind||'')){out.display_price_eur_claim=r.price_eur;out.price_eur=null;out.price_kind='unknown';out.issues=[...new Set([...(r.issues||[]),'Symbolischer Preis unter 100 EUR: Gesamtkaufpreis ungeklärt'])];}
 return out;
}
export function documentPurpose(d){
 const s=(d.title||'')+' '+d.url;
 const kind=/bietermerk|merkblatt|datenschutz|privacy|agb|formular|vordruck|steuer|information.{0,12}(?:mieter|eigentümer)|teilnahmebeding/i.test(s)?'general_information':/gutachten|verkehrswert|appraisal/i.test(s)?'appraisal':/expos[ée]|objektbeschreibung/i.test(s)?'expose':/bebauungsplan|bauvorbescheid|baugenehmigung|lageplan|flurkarte/i.test(s)?'planning_document':'unclassified';
 return {...d,purpose:kind,content_read:false,automatic_read_recommended:false,next_action:kind==='general_information'?'Nur bei passender Fachfrage lesen':'Für einen konkreten Kandidaten gezielt nachladen'};
}
export function followOfferLink(l){
 const u=new URL(l.url),s=u.pathname+' '+u.search+' '+(l.title||'');
 if(/(?:^|\.)(?:wa\.me|whatsapp\.com|facebook\.com|twitter\.com|x\.com|linkedin\.com|pinterest\.(?:com|de))$/i.test(u.hostname))return false;
 if(/\.(?:jpg|png|svg|webp|css|js|zip|mp4|woff2?)(?:$|\?)/i.test(u.pathname))return false;
 if(/(?:ratgeber|lexikon|newsletter|karriere|pressemitteil|aktuelles\/archiv|objectListEnded|mustergrundst|datenschutz|impressum|cookie|login|logout)/i.test(s))return false;
 return true;
}
