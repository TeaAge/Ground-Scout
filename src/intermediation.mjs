import {brokerDomain} from './source-catalog.mjs';
const MARKETPLACES=['immobilienscout24.de','immowelt.de','immonet.de','kleinanzeigen.de'];
export function mediation(text='',url='',sellerRole=null){
 let host='';try{host=new URL(url).hostname;}catch{}
 const marketplace=MARKETPLACES.some(h=>host===h||host.endsWith('.'+h));
 const free=/(?:provisionsfrei|ohne\s+(?:Makler|Provision|Courtage)|kein(?:e|erlei)\s+(?:zusätzliche\s+)?(?:Käuferprovision|Maklerprovision|Courtage|Provision)|Courtage\s*[:\-]?\s*0)/i.test(text);
 const roleEvidence=[...text.matchAll(/(?:Immobilienmakler|Maklerunternehmen|Maklerbüro|im Auftrag (?:des Eigentümers|Dritter))/ig)].find(m=>!/(?:kein(?:e[rns]?)?|nicht|ohne)\s*$/i.test(text.slice(Math.max(0,m.index-25),m.index))),feeEvidence=/(?:Maklerprovision|Vermittlungsprovision|Käuferprovision|Courtage)/ig;
 const positive=roleEvidence||[...text.matchAll(feeEvidence)].find(m=>!/(?:ohne|kein(?:e|erlei)|keine zusätzliche)\s*$/i.test(text.slice(Math.max(0,m.index-35),m.index)));
 const privateClaim=sellerRole==='private'||/\b(?:Privat(?:anbieter|verkäufer)|von privat|Privater Anbieter)\b/i.test(text);
 const knownBroker=brokerDomain(host)&&!marketplace;
 const status=sellerRole==='broker'||knownBroker||roleEvidence||positive&&!free?'indicated':privateClaim?'private_claim':free?'direct_or_commission_free_claim':'unknown';
 const percent=/(?:Maklerprovision|Käuferprovision|Courtage|Provision)\s*[:\-]?\s*(\d{1,2}(?:[,.]\d{1,3})?)\s*%/i.exec(text);
 const commission=percent?Number(percent[1].replace(',','.')):free?0:null;
 return {status,seller_role_claim:sellerRole||(roleEvidence?'broker':privateClaim?'private':null),broker_indicated:status==='indicated',marketplace,commission_free_claim:free,commission_percent_claim:commission,commission_conflict:free&&commission>0,commission_verified:false,evidence:positive?.[0]||null,basis:sellerRole?'seller_metadata_claim':knownBroker?'known_intermediary_domain':positive?'listing_text':privateClaim?'private_seller_claim':marketplace?'marketplace_does_not_identify_seller':'not_observed',notice:free&&commission>0?'Widersprüchliche Provisionsangaben: provisionsfrei und positiver Prozentsatz. Vor Kostenprüfung klären.':status==='indicated'?'Makler/Vermittlung erkennbar. Breitere Vermarktung kann die Chance auf einen unentdeckten Preisvorteil verringern; das belegt weder Marktwert noch fehlende Rentabilität. Provision und Auftrag prüfen.':marketplace&&!privateClaim?'Portalangebot: Privatverkäufer oder Makler erst anhand der Anzeige feststellen.':null,profitability_verified:false};
}
export const withMediation=r=>({...r,intermediation:mediation(r.source_text||r.description||r.title,r.source_url,r.seller_role_claim||(r.intermediation?.basis==='seller_metadata_claim'?r.intermediation.seller_role_claim:null))});
