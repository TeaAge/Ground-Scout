const parseNumber=s=>{const n=Number(s.replace(/\s/g,'').replace(/\./g,'').replace(',','.'));return Number.isFinite(n)&&n>0?n:null;};
export function areaEvidence(text,structuredArea=null){
 const unit='(?:m²|m2|qm)',value='(\\d{1,3}(?:[. ]\\d{3})+|\\d+)(?:,(\\d{1,2}))?';
 const minimum=new RegExp('(?:ab|mindestens|Mindest(?:fläche|größe)\\s*:?)\\s*'+value+'\\s*'+unit,'i').exec(text);
 const min=minimum?parseNumber(minimum[1]+(minimum[2]?','+minimum[2]:'')):null;
 const range=new RegExp(value+'\\s*(?:'+unit+'\\s*)?(?:bis|–|-)\\s*'+value+'\\s*'+unit,'i').exec(text);
 const observations=minimum?[{kind:'minimum',area_m2:min,quote:minimum[0],start:minimum.index}]:[];
 if(structuredArea!=null)observations.push({kind:'structured_area_claim',area_m2:structuredArea});
 const conflict=min!=null&&structuredArea!=null&&structuredArea<min;
 return {area_kind:conflict?'conflicting':minimum?'minimum':range?'range':structuredArea?'specific_claim':'unknown',area_conflict:conflict,area_min_m2:min,area_observations:observations,area_m2:conflict||minimum||range?null:structuredArea};
}
export function unitPriceIndicated(display,amount,description=''){
 const unit='(?:m²|m2|qm|Quadratmeter)',direct=new RegExp('(?:€|EUR)\\s*(?:/|pro|je)\\s*'+unit,'i');
 if(direct.test(display))return true;
 if(new RegExp('(?:Preis|Kaufpreis)\\s*(?:je|pro)\\s*'+unit,'i').test(description))return true;
 const quotes=new RegExp('(\\d[\\d. ]*(?:,\\d{1,2})?)\\s*(?:€|EUR)\\s*(?:/|pro|je)\\s*'+unit,'gi');
 // An unrelated unit-price example must not multiply the separately advertised total.
 return [...description.matchAll(quotes)].some(m=>parseNumber(m[1])===amount);
}
export function priceEvidence(text,areaM2){
 const regex=/(?<![\p{L}])(?:Mindest(?:gebot|angebot|kaufpreis)|Verkehrswert|Orientierungs(?:wert|preis)|Kaufpreisvorstellung|Auktionslimit|Startpreis|Kaufpreis|Preis|Kaufangebot)\s*(?:\([^)]*\))?\s*[:\-]?\s*(\d[\d. ]*(?:,\d{1,2})?)\s*(?:€|EUR|Euro)(\s*(?:\/|pro|je)\s*(?:m²|m2|qm|ha|Hektar))?/giu;
 const observations=[...text.matchAll(regex)].filter(m=>!/(?:\bkein(?:e[rns]?)?|\bnicht)\s*$/i.test(text.slice(Math.max(0,m.index-35),m.index))).map(m=>{const kind=/^(?:Mindest|Auktionslimit|Startpreis)/i.test(m[0])?'minimum_offer':/^Verkehrswert/i.test(m[0])?'valuation_reference':/^(?:Orientierungs|Kaufpreisvorstellung)/i.test(m[0])?'guide_value':'asking_price',unit=m[2]?/ha|Hektar/i.test(m[2])?'ha':'m2':'object',amount=parseNumber(m[1]);return {kind,amount,currency:'EUR',unit,quote:m[0],start:m.index,end:m.index+m[0].length};}).filter(o=>o.amount!==null);
 const base={price_eur:null,price_kind:'unknown',price_excerpt:null,price_observations:observations};
 if(!observations.length)return {...base,price_kind:/nach gebot|bieterverfahren|gegen gebot/i.test(text)?'offer_required':'unknown'};
 const total=o=>o.unit==='object'?o.amount:areaM2?Math.round(o.amount*areaM2/(o.unit==='ha'?10000:1)*100)/100:null;
 const different=new Set(observations.map(o=>total(o)??o.amount));if(different.size>1)return {...base,price_kind:'ambiguous',price_excerpt:observations.map(o=>o.quote).join(' | ').slice(0,500)};
 const rank={minimum_offer:3,guide_value:2,valuation_reference:1,asking_price:0},o=[...observations].sort((a,b)=>rank[b.kind]-rank[a.kind])[0];
 if(o.kind!=='asking_price')return {...base,price_kind:o.kind,[o.kind==='minimum_offer'?'minimum_offer_eur':'reference_value_eur']:o.unit==='object'?o.amount:total(o),price_excerpt:o.quote};
 if(/bieterverfahren|gegen gebot|nach gebot/i.test(text))return {...base,price_kind:'offer_required',price_excerpt:o.quote};
 return {...base,price_eur:total(o),price_kind:o.unit==='ha'?'asking_price_per_ha':o.unit==='m2'?'asking_price_per_m2':'asking_price',price_excerpt:o.quote,...(o.unit==='m2'?{price_per_m2:o.amount}:o.unit==='ha'?{price_per_ha_eur:o.amount}:{})};
}
