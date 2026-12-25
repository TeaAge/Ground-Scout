// Offers that one answer of the seller could decide, with the question to copy. Nothing is sent
// from here, and no value or advantage below is a verdict.
import { existsSync, readFileSync } from 'node:fs';
import { commissionOf, feeOf } from './commission.mjs';
import { townZones } from './garden-zone-list.mjs';
import { buildingPlaceValue, farmPlaceValue, PLACE_SOURCE } from './land-values.mjs';
import { comparisonOf, landLevel, mixedUse } from './market-compare.mjs';
import { priceBorne, parkingTerms, rentNeeded } from './parking-finder.mjs';
import { namedParcels } from './plot-finder.mjs';
import { ZONE_LIMITS } from './zone-gardens.mjs';

export const QUESTIONS = { shown: 15, share: 0.8, old_days: 180 };
const HEAD = 'Keine Empfehlung. Antworten prüfen und erst nach Gegenprüfung entscheiden.';

const num = (n) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const textOf = (o) => `${o.title ?? ''} ${o.text ?? ''} ${o.note ?? ''}`;

// Grounds that no answer about a single missing fact removes.
const CLOSED =
  /Ab-Preis|Laut (?:Titel|Text) kein|aneignungsrecht|herrenlos|erbbau|erbpacht|pachtgrund|pachtland|pachtgarage|versteiger|auktion|mindestgebot|höchstgebot|kein(?:e|en)? (?:zufahrt|zugang|zuwegung)|gefangene/i;
const NOT_A_PLOT = /fertiggarage|blechgarage|container|bausatz|carport/i;
const MISSING =
  /^(?:Richtwert fehlt|Miete fehlt|Flurstück (?:unsicher|erfragen))|erst die Flurstücksnummer/;
// Each of these moves an offer behind all others.
const DOUBTS = [
  [/verfall|verwildert|abriss|abbruch|ruine|sanierungsbedürftig/i, 'Verfall oder Abriss im Text'],
  [/hang(?:lage)?\b|steilhang|gefälle|böschung/i, 'Hang'],
  [/schutzgebiet|biotop|überschwemm|hochwasser|altlast/i, 'Schutzgebiet, Hochwasser oder Altlast'],
];

export const readParking = (file) =>
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).offers ?? []) : [];

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// The usual monthly rent per space: near the postcode, else of all adverts read.
export function usualRent(o, parking) {
  const rented = parking.filter((p) => p.rent_eur_month > 0 && !p.leased_land);
  const code = /\b\d{5}\b/.exec(o.location ?? '')?.[0];
  const near = code ? rented.filter((p) => p.location?.startsWith(code.slice(0, 2))) : [];
  const list = near.length >= 3 ? near : rented;
  if (list.length < 3) return null;
  return {
    eur: median(list.map((p) => p.rent_eur_month / (p.units || 1))),
    where: near.length >= 3 ? `im Postleitgebiet ${code.slice(0, 2)}` : 'aller gelesenen Anzeigen',
    count: list.length,
  };
}

// Known values per square metre that fit this kind of land. State means are too coarse.
export function knownValues(o) {
  const found = [];
  const add = (eur_m2, name, share = QUESTIONS.share) =>
    eur_m2 > 0 && found.push({ eur_m2, name, share });
  if (o.value_eur_m2 && !(o.zone_kind === 'kleingarten'))
    add(
      o.value_eur_m2,
      o.zone_kind
        ? 'Gartenzonenwert'
        : o.value_source === PLACE_SOURCE || o.value_cautious
          ? 'niedrigsten Richtwert im Ort'
          : o.value_source
            ? 'Richtwert am Punkt der Anzeige (nicht amtlich)'
            : 'Richtwert des vermuteten Flurstücks',
      o.zone_kind ? ZONE_LIMITS.share : QUESTIONS.share,
    );
  if (o.kind === 'bauplatz' && o.value_source !== PLACE_SOURCE) {
    const place = buildingPlaceValue(o);
    add(place?.eur_m2, `niedrigsten Baulandwert (${place?.place})`);
  }
  if (o.kind === 'garten') {
    const values = townZones(o)
      .zones.filter((z) => !z.water && ['freizeit', 'wochenend'].includes(z.kind))
      .map((z) => z.eur_m2);
    if (values.length) {
      add(Math.min(...values), 'niedrigsten Gartenzonenwert der Gemeinde', ZONE_LIMITS.share);
      add(median(values), 'mittleren Gartenzonenwert der Gemeinde', ZONE_LIMITS.share);
    }
  }
  if (['acker', 'gruen', 'wald', 'garten'].includes(o.kind)) {
    // A garden is at least measured against meadow.
    const kind = o.kind === 'garten' ? 'gruen' : o.kind;
    if (mixedUse(o)) {
      const got = comparisonOf(o);
      if (got && !got.basis.includes('Landesmittel')) add(got.value, 'Wert der billigsten Nutzung');
    } else {
      if (o.kind === 'acker' || /grün/i.test(o.local_value?.use ?? ''))
        add(o.local_value?.eur_m2, 'Wert im Ortsgebiet');
      const place = farmPlaceValue(o, kind);
      add(place?.eur_m2, place?.name);
      const level = landLevel(o.state, kind, o.district);
      if (level?.ags)
        add(
          level.eur_m2,
          `${level.ags.length === 3 ? 'Bezirkswert' : 'Kreiswert'} für ${kind === 'gruen' ? 'Grünland' : kind === 'wald' ? 'Wald' : 'Acker'} (${level.area})`,
        );
    }
  }
  return found;
}

// Only what the advert leaves open, the decisive fact first, five at most.
export function questionsFor(o) {
  const said = textOf(o);
  const land = o.kind !== 'garage';
  const list = [];
  const ask = (key, text) => list.push({ key, text });
  if (!land && !parkingTerms(o).rent_eur_month)
    ask(
      'rent',
      'Ist der Platz derzeit vermietet, zu welcher Monatsmiete, und wie hoch sind Hausgeld und Rücklage (sind Sonderumlagen beschlossen)?',
    );
  if (land && !namedParcels(said).size)
    ask('parcel', 'Wie lauten Gemarkung, Flur und Flurstücksnummer?');
  if (
    !/eigentumsland|eigenes land|volleigentum|kein(?:e)? (?:pacht|erbpacht|erbbau)|eigentumsgrundstück/i.test(
      said,
    )
  )
    ask(
      'owner',
      'Gehört laut Grundbuch auch der Boden zum Verkauf (Eigentum, keine Pacht und kein Erbbaurecht)?',
    );
  if (
    ['bauplatz', 'sonstiges'].includes(o.kind) &&
    !/baugenehmigung liegt|genehmigte[rn]? bauvor|positive[rn]? bauvor/i.test(said)
  )
    ask('building', 'Gibt es einen Bauvorbescheid oder eine schriftliche Auskunft zum Baurecht?');
  if (o.kind === 'garten' && /laube|bungalow|datsche|gartenhaus|hütte/i.test(said))
    ask('building', 'Liegt für die Hütte bzw. das Gartenhaus eine schriftliche Genehmigung vor?');
  if (
    land &&
    !/zufahrt|zuwegung|erschlossen|(?:feld|wald|wirtschafts)weg|an (?:der|einer) [\p{L} -]*stra(?:ß|ss)e/iu.test(
      said,
    )
  )
    ask('access', 'Wie ist die Zufahrt geregelt (öffentlicher Weg oder eingetragenes Wegerecht)?');
  const fee = commissionOf(said, o.price_eur);
  if (!fee) ask('commission', 'Fällt für Käufer eine Provision an, und wie hoch ist sie?');
  else if (fee.label.includes('angesetzt')) ask('commission', 'Wie hoch ist die Käuferprovision?');
  if (['acker', 'gruen', 'wald'].includes(o.kind) || /verpachtet|pächter|pachtvertrag/i.test(said))
    ask(
      'contracts',
      'Gibt es laufende Pacht- oder Nutzungsverträge, mit welcher Laufzeit und Zahlung?',
    );
  if (['bauplatz', 'garten'].includes(o.kind) && !/abwasser|kanal|voll erschlossen/i.test(said))
    ask('supply', 'Liegen Wasser, Strom und Abwasser an?');
  ask('reason', 'Aus welchem Grund verkaufen Sie, und seit wann wird angeboten?');
  return list.slice(0, 5);
}

export function questionText(o, questions = questionsFor(o)) {
  const where = o.location ? ` in ${o.location}` : '';
  return [
    'Guten Tag,',
    '',
    `zu Ihrem Angebot${where} habe ich ein paar Fragen:`,
    '',
    ...questions.map((q, i) => `${i + 1}. ${q.text}`),
    '',
    'Vielen Dank und freundliche Grüße',
  ].join('\n');
}

// Mostly a district of the town, sometimes another town altogether: only the seller can tell.
const otherPlace = (o) => {
  const name = /(?:Ortseingang|Ortsausgang|Ortsrand) (?:von|in) (\p{Lu}[\p{L}-]+)/u.exec(
    textOf(o),
  )?.[1];
  return name && !(o.location ?? '').includes(name) ? name : null;
};
const doubtsOf = (o) => {
  const said = `${textOf(o)} ${(o.faults ?? []).join(' ')} ${(o.reasons ?? []).join(' ')}`;
  return [
    ...DOUBTS.filter(([re]) => re.test(said)).map(([, name]) => name),
    ...(o.faults ?? []),
    o.age > QUESTIONS.old_days && `seit ${o.age} Tagen im Netz`,
    o.stale && 'alter Stand, Anzeige zuletzt nicht gelesen',
    otherPlace(o) && `Text nennt ${otherPlace(o)} statt des Orts der Anzeige`,
    o.place_conflict && 'Ortsangabe widersprüchlich',
  ].filter(Boolean);
};

const open = (o, budget_eur) =>
  o.status === 'nicht prüfbar' &&
  o.price_kind === 'fest' &&
  o.price_eur > 0 &&
  o.price_eur <= budget_eur &&
  !CLOSED.test(`${textOf(o)} ${(o.reasons ?? []).join(' ')}`) &&
  (o.reasons ?? []).some((r) => MISSING.test(r));

function garageCase(o, parking, budget_eur) {
  if (NOT_A_PLOT.test(o.title ?? '') || parkingTerms(o).rent_eur_month) return null;
  const usual = usualRent(o, parking);
  if (!usual) return null;
  const units = parkingTerms(o).units;
  const borne = priceBorne(o, usual.eur * units, { budget_eur });
  const needed = rentNeeded(o, { budget_eur });
  if (!needed || !(o.price_eur < borne * QUESTIONS.share)) return null;
  return {
    missing: 'Miete',
    ratio: o.price_eur / borne,
    why: `Mit der mittleren Miete von ${num(usual.eur)} € ${usual.where} (${usual.count} Anzeigen) trüge die Regel ${euro(borne)}, gefordert sind ${euro(o.price_eur)}.`,
    from: `Miete mindestens ${num(needed)} €/Monat.`,
    against: 'Die übliche Miete ist eine Angebotsmiete und sagt nichts über diesen Platz.',
  };
}

function landCase(o) {
  if (!(o.area_m2 >= 100) || o.area_unsure) return null;
  const values = knownValues(o);
  if (!values.length) return null;
  const rate = (o.price_eur + (feeOf(o)?.eur ?? 0)) / o.area_m2;
  const low = values.reduce((a, b) => (b.eur_m2 < a.eur_m2 ? b : a));
  const mid = median(values.map((v) => v.eur_m2));
  if (!(rate < mid * low.share)) return null;
  const under = (value) => `${Math.round((1 - rate / value) * 100)} %`;
  return {
    missing: namedParcels(textOf(o)).size ? 'Bestätigung der Lage' : 'Lage/Flurstück',
    ratio: rate / low.eur_m2,
    why:
      rate < low.eur_m2
        ? `${num(rate)} €/m² liegen ${under(low.eur_m2)} unter dem ${low.name} von ${num(low.eur_m2)} €/m².`
        : `${num(rate)} €/m² liegen ${under(mid)} unter dem mittleren bekannten Wert von ${num(mid)} €/m² (vorsichtigster Wert: ${num(low.eur_m2)} €/m²).`,
    from: `Amtlicher Richtwert am Flurstück für diese Nutzung mindestens ${num(Math.ceil((rate / low.share) * 100) / 100)} €/m².`,
    against: 'Der Vergleichswert gehört nicht sicher zu diesem Grundstück.',
  };
}

export function selectQuestions({ offers, budget_eur }, { parking = [], limit } = {}) {
  const seen = new Set();
  return offers
    .filter((o) => open(o, budget_eur))
    .flatMap((o) => {
      const found = o.kind === 'garage' ? garageCase(o, parking, budget_eur) : landCase(o);
      const key = `${o.location}|${o.price_eur}|${o.area_m2}`;
      if (!found || seen.has(key)) return [];
      seen.add(key);
      const doubts = doubtsOf(o);
      return [{ offer: o, ...found, doubts, questions: questionsFor(o) }];
    })
    .sort((a, b) => Math.sign(a.doubts.length) - Math.sign(b.doubts.length) || a.ratio - b.ratio)
    .slice(0, limit ?? QUESTIONS.shown);
}

export function marketQuestions(found, options = {}) {
  const list = selectQuestions(found, options);
  return [
    `# Rückfragen${found.scanned_at ? ` (Stand ${found.scanned_at})` : ''}`,
    HEAD,
    'Das Werkzeug verschickt nichts.',
    ...(list.length ? [] : ['Kein Angebot, bei dem eine Antwort einen Vorteil zeigen könnte.']),
    ...list.map((x, i) => {
      const o = x.offer;
      const size = o.area_m2 ? `, ${num(o.area_m2)} m²` : '';
      return [
        `## ${i + 1}. ${o.location ?? 'Ort offen'}: ${euro(o.price_eur)}${size}`,
        '',
        `[Anzeige](${o.url})`,
        '',
        `- Warum interessant: ${x.why}`,
        `- Was dagegen spricht: ${x.doubts.length ? `${x.doubts.join(', ').replace(/\.(?=,|$)/g, '')}.` : x.against}`,
        `- Ab welcher Antwort lohnt es sich: ${x.from}`,
        '',
        '```text',
        questionText(o, x.questions),
        '```',
      ].join('\n');
    }),
  ].join('\n\n');
}
