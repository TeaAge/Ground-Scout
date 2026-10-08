import {brokerDomain} from './source-catalog.mjs';
const MARKETPLACES=['immobilienscout24.de','immowelt.de','immonet.de','kleinanzeigen.de'];
export function mediation(text='',url=''){
 let host='';try{host=new URL(url).hostname;}catch{}
 const marketplace=MARKETPLACES.some(h=>host===h||host.endsWith('.'+h));
 const positive=/(?:Immobilienmakler|Maklerunternehmen|Maklerprovision|Vermittlungsprovision|Käuferprovision|Courtage|im Auftrag (?:des Eigentümers|Dritter))/i.exec(text);
 const free=/(?:provisionsfrei|ohne (?:Makler|Provision)|keine (?:Maklerprovision|Courtage)|Courtage\s*[:\-]?\s*0)/i.test(text);
 const knownBroker=brokerDomain(host)&&!marketplace;
 const status=knownBroker||positive&&!free?'indicated':marketplace?'unknown':free?'direct_or_commission_free_claim':'unknown';
 const percent=/(?:Maklerprovision|Käuferprovision|Courtage|Provision)\s*[:\-]?\s*(\d{1,2}(?:[,.]\d{1,3})?)\s*%/i.exec(text);
 return {status,broker_indicated:status==='indicated',marketplace,commission_percent_claim:percent?Number(percent[1].replace(',','.')):null,commission_verified:false,evidence:positive?.[0]||null,basis:knownBroker?'known_intermediary_domain':positive?'listing_text':marketplace?'marketplace_does_not_identify_seller':'not_observed',notice:status==='indicated'?'Makler/Vermittlung erkennbar. Breitere Vermarktung kann die Chance auf einen unentdeckten Preisvorteil verringern; das belegt weder Marktwert noch fehlende Rentabilität. Provision und Auftrag prüfen.':marketplace?'Portalangebot: Privatverkäufer oder Makler erst anhand der Anzeige feststellen.':null,profitability_verified:false};
}
export const withMediation=r=>({...r,intermediation:mediation(r.source_text||r.description||r.title,r.source_url)});
