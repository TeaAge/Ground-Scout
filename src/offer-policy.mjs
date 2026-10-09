import {unitPriceIndicated,areaEvidence,priceAreaSelection,monetaryObservations} from './prices.mjs';
import {classify} from './core.mjs';
import {withMediation} from './intermediation.mjs';
// Retrieval policy, not investment or legal verification.
export function offerQuality(r){
 const title=String(r.title||''),text=String(r.source_text||r.description||'');
 const wanted=/\b(?:gesucht|gesuch)\b|^(?:suche|wir suchen|ich suche)\b/i.test(title);
 const rental=r.transaction_type==='rental'||/\b(?:verpachte|vermiete|zu vermieten|zur miete|zur pacht|zu verpachten|zum anpachten|mietgarten|pachtgarten)\b/i.test(title)||/(?:Art|Angebotsart|Transaktionsart)\s*:?\s*(?:Mieten|Miete|Pacht)\b|(?:zur\s+(?:Pacht|Miete)\s+(?:steht|stehen))/i.test(text);
 const symbolic=r.price_eur!=null&&r.price_eur<100&&!/per_m2|per_ha/.test(r.price_kind||'');
 return {version:6,kind:wanted?'wanted':rental?'rental':'candidate',excluded_from_sale_views:wanted||rental,reason:wanted?'Kaufgesuch':rental?'Miete/Pachtangebot':null,symbolic_price:symbolic};
}
export function normalizeOffer(r){
 const quality=offerQuality(r),text=r.source_text||r.title||'',facts=areaEvidence(text,r.advertised_area_m2_claim??r.area_m2),selection=priceAreaSelection(text,r.advertised_area_m2_claim??r.area_m2),reclassified=classify(text),out={...withMediation(r),...reclassified,issues:[...new Set([...(r.issues||[]).filter(i=>i!=='Wald / Forst'),...reclassified.issues])],offer_quality:quality,...(['minimum','range','conflicting'].includes(facts.area_kind)?facts:{}),...selection};
 if(['minimum','range','conflicting'].includes(facts.area_kind)&&r.area_m2!=null)out.advertised_area_m2_claim=r.advertised_area_m2_claim??r.area_m2;
 if(r.listing_identity==='dataset_feature'&&!r.source_feed?.profile?.layer_name){const u=new URL(r.source_url),layer=[...u.searchParams].find(([k])=>/^typenames?$/i.test(k))?.[1];if(layer){out.legacy_layer_binding_unverified=true;out.location='Ort ungeklärt · '+layer;out.location_basis='legacy_layer_binding_requires_refresh';out.provider='Amtlicher Verkaufsdatensatz · '+layer;out.issues=[...new Set([...out.issues,'Alte Kommune/Layer-Zuordnung ungeprüft: ursprünglichen Feed mit aktuellem Katalogprofil neu lesen'])];}}
 if(/(?:^|\.)kleinanzeigen\.de$/.test(new URL(r.source_url).hostname)&&/^asking_price/.test(r.price_kind||'')&&r.display_price_eur_claim>0&&!r.price_unit_ambiguous){const ha=r.price_kind==='asking_price_per_ha'||monetaryObservations(text).some(o=>o.unit==='ha'&&o.amount===r.display_price_eur_claim),per=ha||unitPriceIndicated('',r.display_price_eur_claim,text),divisor=ha?10000:1,total=per?(out.area_m2?r.display_price_eur_claim*out.area_m2/divisor:null):r.display_price_eur_claim;out.price_eur=total;out.price_kind=ha?'asking_price_per_ha':per?'asking_price_per_m2':'asking_price';if(per&&facts.area_min_m2)out.minimum_total_price_claim_eur=r.display_price_eur_claim*facts.area_min_m2/divisor;}
 if(facts.area_conflict||r.area_conflict){out.price_eur=null;out.price_unit_ambiguous=true;out.issues=[...new Set([...(r.issues||[]),'Flächenwiderspruch: Gesamtkaufpreis ungeklärt'])];}
 if(selection.object_selection_required){out.advertised_price_eur_claim=r.display_price_eur_claim??r.advertised_price_eur_claim??r.price_eur;out.advertised_area_m2_claim=r.advertised_area_m2_claim??r.area_m2;out.price_eur=null;out.area_m2=null;out.price_unit_ambiguous=true;out.issues=[...new Set([...(out.issues||[]),selection.object_selection_reason])];}
 if((out.area_m2===1||r.advertised_area_m2_claim===1)&&/mehrere|\b(?:[2-9]|zwei|drei|vier|fünf|sechs)\s+(?:(?:verfügbar\w*|verschieden\w*|attraktiv\w*)\s*)?(?:Baugrundstücke|Bauparzellen|Grundstücke)?/i.test(text)){out.advertised_area_m2_claim=1;out.area_m2=null;out.price_eur=null;out.price_review_required=true;out.area_kind='selection_required';out.object_selection_required=true;out.issues=[...new Set([...(out.issues||[]),'Mehrere Bauplätze mit 1-m²-Platzhalter: Kaufgegenstand, Fläche und Gesamtpreis ungeklärt'])];}
 if(['minimum','range'].includes(facts.area_kind)&&out.price_eur!=null&&!/Gesamt(?:kauf)?preis\s*:?\s*[\d. ,]+\s*(?:€|EUR|Euro)/i.test(text)&&out.building_status==='indicated'){out.advertised_price_eur_claim=out.price_eur;out.price_eur=null;out.price_review_required=true;out.issues=[...new Set([...(out.issues||[]),'Bauplatzangebot mit Mindestfläche/Spanne: individueller Gesamtkaufpreis ungeklärt'])];}
 if(out.extraction_stage!=='detail'&&out.building_status==='indicated'&&out.price_eur&&out.area_m2&&out.price_eur/out.area_m2<1){out.previous_price_claim_eur=out.price_eur;out.price_eur=null;out.price_review_required=true;out.price_kind='unknown';out.issues=[...new Set([...(out.issues||[]),'Sehr niedrige Bauland-Preisangabe: Gesamtkaufpreis und Einheit auf Detailseite klären'])];}
 if(out.price_eur!==null&&out.price_eur<100&&!/per_m2|per_ha/.test(out.price_kind||'')){out.display_price_eur_claim=r.price_eur;out.price_eur=null;out.price_kind='unknown';out.issues=[...new Set([...(r.issues||[]),'Symbolischer Preis unter 100 EUR: Gesamtkaufpreis ungeklärt'])];}
 out.price_per_m2=out.price_eur!=null&&out.area_m2>0?Math.round(out.price_eur/out.area_m2*100)/100:null;
 if(quality.excluded_from_sale_views){out.rental_price_eur_claim=r.rental_price_eur_claim??out.price_eur;out.price_eur=null;out.price_per_m2=null;out.price_kind='not_for_sale';}
 if(out.price_eur==null){out.costs=null;out.acquisition_costs=null;out.budget_fit=null;}
 out.issues.sort();out.normalization_version=6;return out;
}
export function documentPurpose(d){
 const s=(d.title||'')+' '+d.url;
 const kind=/bietermerk|merkblatt|datenschutz|privacy|agb|formular|vordruck|steuer|information.{0,12}(?:mieter|eigentümer)|teilnahmebeding/i.test(s)?'general_information':/gutachten|verkehrswert|appraisal/i.test(s)?'appraisal':/expos[ée]|objektbeschreibung/i.test(s)?'expose':/bebauungsplan|bauvorbescheid|baugenehmigung|lageplan|flurkarte/i.test(s)?'planning_document':'unclassified';
 return {...d,purpose:kind,content_read:false,automatic_read_recommended:false,next_action:kind==='general_information'?'Nur bei passender Fachfrage lesen':'Für einen konkreten Kandidaten gezielt nachladen'};
}
export function followOfferLink(l){
 const u=new URL(l.url),s=u.pathname+' '+u.search+' '+(l.title||'');
 if(/(?:^|\.)(?:wa\.me|whatsapp\.com|facebook\.com|twitter\.com|x\.com|linkedin\.com|xing\.com|pinterest\.(?:com|de))$/i.test(u.hostname))return false;
 if(/\.(?:jpg|png|svg|webp|css|js|zip|mp4|woff2?)(?:$|\?)/i.test(u.pathname))return false;
 if(/(?:ratgeber|lexikon|newsletter|karriere|pressemitteil|aktuelles\/archiv|objectListEnded|mustergrundst|datenschutz|impressum|cookie|login|logout)/i.test(s))return false;
 return true;
}
