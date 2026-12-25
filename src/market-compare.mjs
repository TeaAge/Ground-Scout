// Rough yardsticks for offers without a parcel: official values and state means. None of them is
// a verdict or a highest price; only a rent named in a garage advert leads to one.
import { coarseNote, steep } from './coarse-slope.mjs';
import { feeOf } from './commission.mjs';
import { brandenburgValue, farmlandValue, saxonyValue } from './auction-land.mjs';
import { evaluateForest, findForestLot, mapBytes, readStand } from './forest.mjs';
import { checkGarden } from './garden-finder.mjs';
import { farmPlaceValue, PLACE_SOURCE } from './land-values.mjs';
import LEVELS from './land-price-levels.json' with { type: 'json' };
import { courtHints, shareOnly } from './court-details.mjs';
import { reviewLine } from './lot-reviews.mjs';
import { assess, MARKET, NO_KIND } from './market-scan.mjs';
import { judgeParking, parkingTerms } from './parking-finder.mjs';
import { exactSize, namedParcels } from './plot-finder.mjs';
import {
  ZONE_CATEGORY,
  ZONE_LIMITS,
  ZONE_STATES,
  checkZoneGarden,
  namedZones,
  gardenNotes,
  limited,
} from './zone-gardens.mjs';
import { plotWarnings } from './plot-warnings.mjs';

const REFUSED = /\b(?:401|403|429)\b|captcha/i;
const num = (n) => n.toLocaleString('de-DE');
const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const forSale = (o) => !['pacht_jahr', 'erbbau', 'unklar', 'anfrage'].includes(o.price_kind);

// District before government region before the mean of the state, which hides large differences.
export const landLevel = (state, kind, district) => {
  const same = LEVELS.filter((x) => x.state === state && x.kind === kind);
  return (
    (district &&
      (same.find((x) => x.ags === district) ?? same.find((x) => x.ags === district.slice(0, 3)))) ||
    same.find((x) => !x.ags) ||
    null
  );
};
const REGIONAL = new Set(LEVELS.filter((x) => x.ags).map((x) => x.state));
const PLACES = 'https://openplzapi.org/de/Localities?postalCode=';
// The first two digits of a district key name the state.
const STATE_KEY = {
  sh: '01',
  ni: '03',
  nw: '05',
  he: '06',
  rp: '07',
  bw: '08',
  by: '09',
  sl: '10',
  br: '12',
  mv: '13',
  sn: '14',
  st: '15',
  th: '16',
};

const plain = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();
// A postcode in one district names it. Across districts the place named beside it decides,
// otherwise only the government region they share.
export function districtOf(places, location, state) {
  // A wrong postcode in the advert must not move the lot into another state.
  const here = places.filter(([, , key]) => key.startsWith(STATE_KEY[state]));
  const only = (list) => {
    const keys = [...new Set(list.map(([, , key]) => key))];
    return keys.length === 1 ? keys[0] : null;
  };
  const said = ` ${plain(location)} `;
  const named = (n) => here.filter((p) => p[n] && said.includes(` ${plain(p[n])} `));
  const regions = [...new Set(here.map(([, , key]) => key.slice(0, 3)))];
  return (
    only(here) ?? only(named(0)) ?? only(named(1)) ?? (regions.length === 1 ? regions[0] : null)
  );
}

// The district of a postcode (official key), for the states with district values. Answers are kept
// in "postcodes" from run to run, so that the limit only counts places not seen before.
export async function districtsOf(offers, { fetcher, pauseMs, errors, log, postcodes = {} }) {
  const open = offers.filter(
    (o) =>
      REGIONAL.has(o.state) &&
      ['acker', 'gruen', 'wald', 'landforst'].includes(o.kind) &&
      forSale(o) &&
      /\b\d{5}\b/.test(o.location ?? ''),
  );
  let asked = 0;
  let refused = false;
  const failed = new Set();
  const skipped = new Set();
  for (const o of open) {
    const code = /\b\d{5}\b/.exec(o.location)[0];
    if (!postcodes[code] && !failed.has(code) && !refused) {
      if (asked >= MARKET.district_lookups) skipped.add(code);
      else {
        if (asked++ && pauseMs) await wait(pauseMs);
        try {
          const places = JSON.parse((await fetcher(PLACES + code)).text);
          postcodes[code] = places
            .filter((p) => p.district?.key)
            .map((p) => [p.name ?? '', p.municipality?.name ?? '', p.district.key]);
        } catch (e) {
          const error = String(e.message || e).slice(0, 200);
          errors.push({ source: 'Kreiszuordnung', url: o.url, error });
          failed.add(code);
          refused = REFUSED.test(error);
        }
      }
    }
    const district = postcodes[code] && districtOf(postcodes[code], o.location, o.state);
    if (district) o.district = district;
  }
  log(`Kreise für ${open.length} Angebote, ${asked} Postleitzahlen neu gefragt`);
  if (skipped.size)
    errors.push({
      source: 'Kreiszuordnung',
      limit: true,
      error: `Grenze von ${MARKET.district_lookups} neuen Postleitzahlen erreicht: ${skipped.size} bleiben für den nächsten Lauf.`,
    });
}

// Asks a state service once per offer; a refusal ends that state.
async function perState(list, limit, pauseMs, errors, source, ask) {
  const asked = {};
  const refused = new Set();
  let skipped = 0;
  for (const o of list) {
    const n = asked[o.state] ?? 0;
    if (!refused.has(o.state) && n >= limit) skipped++;
    if (refused.has(o.state) || n >= limit) continue;
    asked[o.state] = n + 1;
    if (n && pauseMs) await wait(pauseMs);
    try {
      await ask(o);
    } catch (e) {
      const error = String(e.message || e).slice(0, 200);
      if (REFUSED.test(error)) refused.add(o.state);
      errors.push({ source, url: o.url, error });
    }
  }
  if (skipped)
    errors.push({
      source,
      limit: true,
      error: `Grenze von ${limit} je Land erreicht: ${skipped} Angebote nicht geprüft.`,
    });
}

const SERVICES = {
  br: {
    acker: (p, f) => brandenburgValue(p, f, 'farm'),
    gruen: (p, f) => brandenburgValue(p, f, 'farm'),
  },
  sn: { acker: (p, f) => saxonyValue(p, f, 'farm') },
  mv: { acker: (p, f) => farmlandValue(p, f), gruen: (p, f) => farmlandValue(p, f, 'gruenland') },
};
// Land named for several uses, or only as "Landwirtschaft", is worth what its cheapest use is
// worth: courts and appraisers often value such lots like meadow.
export function mixedUse(o) {
  // "Land- und forstwirtschaftlich" alone: field, meadow or forest, the cheapest counts.
  if (o.kind === 'landforst') return { gruen: true, wald: true, acker: true };
  if (!['acker', 'gruen'].includes(o.kind)) return null;
  // The last pattern of NO_KIND drops partial uses, which count here.
  let said = NO_KIND.slice(0, -1).reduce(
    (left, p) => left.replace(p, ' '),
    `${o.title ?? ''} ${o.text ?? ''}`,
  );
  for (const word of String(o.location ?? '').split(/[^\p{L}]+/u))
    if (word.length > 3) said = said.replaceAll(word, ' ');
  const court = o.court?.uses ?? [];
  const acker = /acker/i.test(said) || court.includes('Acker');
  const gruen = /wiese|grünland|weide(?!n)|streuobst/i.test(said) || court.includes('Grünland');
  const wald =
    /(?<!\p{L})(?:wald|forstfläche)|waldfläche|gehölz|unland/iu.test(said) ||
    court.includes('Wald');
  // The court's object type "land- und forstwirtschaftlich" says nothing about the use either.
  const unclear =
    !acker && /landwirtschaft|land- und forst|agrar/i.test(`${o.title ?? ''} ${o.text ?? ''}`);
  if (!wald && !(o.kind === 'acker' ? gruen || unclear : acker)) return null;
  return { gruen: gruen || !wald, wald };
}

// Official farmland values at the centre of the place: the parcel itself is not known.
export async function localValues(offers, { fetcher, pauseMs, errors, today, log }) {
  const open = offers.filter(
    (o) => SERVICES[o.state]?.[o.kind] && o.latitude && o.eur_m2 && forSale(o) && !o.value_asked_at,
  );
  log(`Ackerwerte für ${open.length} Angebote`);
  await perState(open, MARKET.values_per_state, pauseMs, errors, 'Ackerwerte', async (o) => {
    const kind = o.state === 'mv' && mixedUse(o) ? 'gruen' : o.kind;
    const found = await SERVICES[o.state][kind]({ lat: o.latitude, lon: o.longitude }, fetcher);
    o.value_asked_at = today;
    const use = o.state === 'mv' && kind === 'gruen' ? 'Grünland' : found?.use;
    if (found)
      o.local_value = { eur_m2: found.eur_m2, date: found.date ?? null, ...(use && { use }) };
  });
}

const openLot = (o) => !o.checked_at && forSale(o) && o.price_eur > 0 && o.area_m2 >= 100;
const gardenLot = (o) =>
  openLot(o) && o.latitude && (exactSize(o.area_m2) || namedParcels(`${o.title} ${o.text}`).size);
// Outside Baden-Württemberg a street or village in the advert is enough for the zone list.
const namedLot = (o) => openLot(o) && ['name', 'village'].includes(namedZones(o)?.basis);

// Gardens in Baden-Württemberg: parcel and land-use plan as in the garden search. Elsewhere: the
// garden zone of the official values.
export async function gardenChecks(offers, { budget_eur, fetcher, pauseMs, errors, today, log }) {
  const open = offers
    .filter((o) =>
      o.state === 'bw'
        ? o.kind === 'garten' && gardenLot(o)
        : ZONE_STATES.includes(o.state) &&
          ['garten', 'gruen'].includes(o.kind) &&
          (gardenLot(o) || namedLot(o)),
    )
    .sort((a, b) => a.eur_m2 - b.eur_m2);
  log(`Gartenprüfung für ${Math.min(open.length, MARKET.garden_checks)} Angebote`);
  const ask = limited(fetcher);
  const cache = new Map();
  await perState(open, MARKET.garden_checks, pauseMs, errors, 'Gartenprüfung', async (o) => {
    if (o.state !== 'bw') {
      applyZone(o, await checkZoneGarden(o, ask, { budget_eur, cache }), today);
      return;
    }
    const found = await checkGarden(o, ask, budget_eur);
    if (found.matches?.length === 1) o.spot = found.matches[0].at;
    const verdict = { PASS: 'MAX_BID', MAX_BID: 'MAX_BID', UNKNOWN: 'UNKNOWN', REJECT: 'REJECT' };
    Object.assign(
      o,
      assess(o, {
        verdict: verdict[found.verdict],
        reasons: found.reasons,
        max_price_eur: found.max_price_eur,
        commission_included: true,
        matches: found.matches,
        parcel_only: found.reasons.some((r) => r.startsWith('Kein Gartenhausgebiet und kein')),
      }),
      { checked_at: today },
    );
    // The value "on a slope or overgrown", should the coarse heights show one.
    if (o.max_price_eur)
      o.max_steep_eur = assess(o, {
        verdict: 'MAX_BID',
        reasons: [],
        max_price_eur: found.max_price_poor_eur,
        commission_included: true,
        matches: found.matches,
      }).max_price_eur;
  });
}

// A zone says what comparable gardens are worth, not that this one passes.
export function applyZone(o, found, today) {
  Object.assign(o, {
    status: 'nicht prüfbar',
    max_price_eur: null,
    checked_at: today,
    reasons: [...found.reasons, ...gardenNotes(o)],
    ...(found.spot ? { spot: found.spot } : {}),
  });
  // Land for recreation homes is no yardstick for a garden.
  if (!found.zone_kind || found.zone_kind === 'erholung') return o;
  Object.assign(o, {
    zone_kind: found.zone_kind,
    value_eur_m2: found.value_m2,
    value_source: 'Gartenzone',
    ...(found.sure ? {} : { parcel_doubt: `Flurstück unbestätigt, ${ZONE_CATEGORY}.` }),
  });
  return o;
}

// Forests in the states with a readable land register: measured where the advert places them.
const FOREST_STATES = ['sn', 'th', 'br', 'mv'];
const POINT = /(?<![\d.])(4[7-9]|5[0-5])\.(\d{4,})\s*°?\s*N?\s*[,;/ ]\s*((?:[6-9]|1[0-5])\.\d{4,})/;
export function forestPlace(o) {
  const said = `${o.title} ${o.text}`;
  const point = POINT.exec(said);
  if (point) return { lat: Number(`${point[1]}.${point[2]}`), lon: Number(point[3]) };
  // A parcel number is searched around the place of the postcode.
  return namedParcels(said).size && o.latitude ? { lat: o.latitude, lon: o.longitude } : null;
}
export async function forestChecks(
  offers,
  { budget_eur, fetcher, pauseMs, errors, today, log, readBytes = mapBytes },
) {
  const forests = offers.filter(
    (o) => o.kind === 'wald' && FOREST_STATES.includes(o.state) && forSale(o) && !o.checked_at,
  );
  for (const o of forests.filter((x) => !forestPlace(x) || !x.area_m2 || x.area_unsure))
    o.reasons = ['Lage fehlt: ohne Flurstück oder Koordinate und genaue Fläche keine Waldmessung.'];
  const open = forests
    .filter((o) => forestPlace(o) && o.area_m2 && !o.area_unsure)
    .sort((a, b) => a.eur_m2 - b.eur_m2);
  log(`Waldmessung für ${Math.min(open.length, MARKET.forest_checks)} Angebote`);
  await perState(open, MARKET.forest_checks, pauseMs, errors, 'Waldmessung', async (o) => {
    const { zone, own } = await findForestLot(
      {
        state: o.state,
        ...forestPlace(o),
        area_m2: o.area_m2,
        description: `${o.title} ${o.text}`,
      },
      fetcher,
    );
    if (!own.length) {
      o.reasons = ['Lage fehlt: im Kataster kein Flurstück eindeutig zugeordnet.'];
      return;
    }
    let tonnes = 0;
    for (const p of own)
      tonnes += ((await readStand(p.rings, zone, readBytes)).biomass_t_ha * p.area_m2) / 10000;
    const found = evaluateForest({
      area_m2: o.area_m2,
      biomass_t_ha: (tonnes * 10000) / o.area_m2,
      price_eur: o.price_eur,
      budget_eur,
    });
    const max = found.max_purchase_price_eur;
    Object.assign(
      o,
      assess(o, {
        verdict: found.verdict === 'PASS' || max ? 'MAX_BID' : 'REJECT',
        reasons: [`Waldmessung (Karten 2022/23): Höchstpreis nach der Regel ${max ?? 0} €.`],
        max_price_eur: max,
        matches: [{ parcels: own }],
      }),
      { checked_at: today, forest_max_eur: max ?? 0 },
    );
  });
}

// "Miete möglich 50 €" is a hope, not a rent.
// Whole words only ("ermöglicht" is no hope), and hope and rent have to share the clause.
const HOPE = String.raw`(?<!\p{L})(?:(?:miet)?potenti?al|(?:miet)?potenzial|(?:orts)?üblich(?:e[nmrs]?)?|(?:erzielbar|möglich|denkbar|erwartet)(?:e[nmrs]?)?|könnten?|kann|soll(?:te)?)(?!\p{L})`;
const HOPE_AFTER = String.raw`(?<!\p{L})(?:(?:erzielbar|möglich|denkbar|üblich)(?:e[nmrs]?)?|zu erwarten)(?!\p{L})`;
const HOPED = new RegExp(
  String.raw`${HOPE}[^.;!?,]{0,30}miet|miet\p{L}*[^.;!?,]{0,30}${HOPE_AFTER}`,
  'iu',
);

export function judgeGarage(o, budget_eur) {
  const said = `${o.title}. ${o.text}`;
  const terms = parkingTerms(o);
  const rent = HOPED.test(said) ? null : terms.rent_eur_month;
  Object.assign(o, { max_price_eur: null });
  if (terms.leased_land)
    return Object.assign(o, {
      status: 'abgelehnt',
      reasons: ['Boden gepachtet oder Erbbaurecht.'],
    });
  if (!rent)
    return Object.assign(o, {
      status: 'nicht prüfbar',
      reasons: ['Miete fehlt: keine Rendite berechnet.'],
    });
  o.rent_eur_month = rent;
  if (!forSale(o) || !o.price_eur)
    return Object.assign(o, { reasons: [`Miete ${rent} €/Monat, aber kein Kaufpreis.`] });
  const got = judgeParking({ ...o, details: '' }, { budget_eur });
  const reasons = [
    `Miete laut Text ${rent} €/Monat: im Plan ${num(got.base_irr_pct ?? 0)} %, schlechter Fall ${num(got.stress_irr_pct ?? 0)} % im Jahr.`,
    ...got.notes,
  ];
  const verdict = got.verdict === 'abgelehnt' ? 'REJECT' : 'MAX_BID';
  const result = { verdict, reasons, max_price_eur: got.max_price_eur, commission_included: true };
  return Object.assign(o, assess(o, result));
}

const named = (level, name) => level && { eur_m2: level.eur_m2, name };

const NO_PRICE = { verkehrswert: 'Verkehrswert', start: 'Startpreis', mindest: 'Mindestgebot' };

// Vineyards, waste land, water and ways are neither field nor forest.
const NOT_FARM =
  /reb(?:land|fläche|grundstück)|wein(?:berg|garten)(?:fläche|grundstück)|\((?:wein(?:berg|garten)|unland|weg)\)|(?<!\p{L})unland(?!\p{L})|wasserfläche|verkehrsfläche|wegefläche/iu;

// How far the price lies from the best yardstick that exists for this offer.
// The land value the court or its appraiser names for the lot itself.
export function appraiserValue(o) {
  const text =
    /Bodenrichtwert\s*(?:von|:|ca\.)*\s*(\d{1,3}(?:,\d{1,2})?)\s*(?:€|Euro|EUR)\s*(?:\/|je|pro)\s*(?:m²|m2|qm)/i.exec(
      `${o.title ?? ''} ${o.text ?? ''}`,
    )?.[1];
  const eur_m2 = o.facts?.land_value_eur_m2 ?? (text && Number(text.replace(',', '.')));
  if (!(eur_m2 > 0)) return null;
  const said = `${o.title ?? ''} ${o.text ?? ''}`;
  if (['acker', 'gruen', 'wald', 'landforst'].includes(o.kind)) {
    // A value far above the usual one beside a field or a wood is that of the next houses.
    const usual = landLevel(o.state, o.kind === 'landforst' ? 'acker' : o.kind, o.district)?.eur_m2;
    if (eur_m2 > Math.min(20, usual ? 4 * usual : 20)) return null;
    // One value cannot stand for house ground and field together.
    if (/gebäude- und freifläche|bauland|bauplatz/i.test(said)) return null;
  }
  // For gardens and the rest nothing says which use the value belongs to.
  else if (o.kind !== 'bauplatz' || /acker|grünland|landwirtschaftsfläche|wald(?!e)/i.test(said))
    return null;
  return { eur_m2, of: o.facts?.land_value_eur_m2 ? 'laut Gutachtenauszug' : 'laut Gerichtstext' };
}

export function comparisonOf(o) {
  if (!forSale(o) || !(o.price_eur > 0)) return null;
  // The commission is part of what the land costs.
  const fee = feeOf(o)?.eur ?? 0;
  const rate = fee && o.area_m2 ? (o.price_eur + fee) / o.area_m2 : o.eur_m2;
  const against = (value, basis, of = rate) => {
    const diff = Math.round((of / value - 1) * 100);
    const side = diff < 0 ? 'unter' : 'über';
    const gap = `${Math.abs(diff)} % ${side} ${basis}`;
    // A court value, start or minimum price is no purchase price: its gap says nothing is cheap.
    const asked = NO_PRICE[o.price_kind];
    return {
      diff_pct: diff,
      value,
      basis,
      text: asked ? `${asked} liegt ${gap}, kein Kaufpreis` : gap,
    };
  };
  if (o.kind === 'garage')
    return o.rent_eur_month && o.max_price_eur
      ? against(o.max_price_eur, 'dem Höchstpreis aus der genannten Miete', o.price_eur)
      : null;
  if (!o.eur_m2) return null;
  if (
    ['acker', 'gruen', 'wald', 'landforst'].includes(o.kind) &&
    NOT_FARM.test(`${o.title ?? ''} ${o.text ?? ''}`)
  )
    return null;
  // Title and text name different land: no yardstick fits for sure.
  if (['acker', 'gruen'].includes(o.kind) && /wald(?:grundstück|fläche|stück)/i.test(o.text ?? ''))
    return null;
  if (o.value_eur_m2)
    return against(
      o.value_eur_m2,
      `dem Richtwert ${num(o.value_eur_m2)} €/m² (${o.zone_kind ? ZONE_CATEGORY : o.value_source === PLACE_SOURCE ? 'niedrigster Wert, über den Ort zugeordnet' : o.value_source ? `${o.value_source}, nicht amtlich, Punkt der Anzeige` : o.parcel_doubt ? 'Flurstück unsicher' : 'Flurstück'})`,
    );
  const said = appraiserValue(o);
  if (said)
    return against(
      said.eur_m2,
      `dem Bodenrichtwert ${num(said.eur_m2)} €/m² ${said.of} (ungeprüft, Zone und Nutzung bestätigen)`,
    );
  const mixed = mixedUse(o);
  if (mixed) {
    // Without a value for a cheaper use nothing is said: the arable value would flatter.
    const local = /grün/i.test(o.local_value?.use ?? '') && o.local_value;
    const cheaper = [
      mixed.gruen &&
        (local
          ? { eur_m2: local.eur_m2, name: 'Grünlandwert im Ortsgebiet' }
          : (farmPlaceValue(o, 'gruen') ??
            named(landLevel(o.state, 'gruen', o.district), 'Grünlandwert'))),
      mixed.wald &&
        (farmPlaceValue(o, 'wald') ??
          named(landLevel(o.state, 'wald', o.district), 'Waldwert (grob, mit Bestand)')),
    ].filter(Boolean);
    // With the use unknown the arable value competes too, but never stands alone.
    const arable =
      mixed.acker &&
      cheaper.length &&
      (farmPlaceValue(o, 'acker') ?? named(landLevel(o.state, 'acker', o.district), 'Ackerwert'));
    const low = [...cheaper, arable].filter(Boolean).sort((a, b) => a.eur_m2 - b.eur_m2)[0];
    // Without a cheaper value the arable one can still say that there is no gap.
    if (!low) {
      const field =
        farmPlaceValue(o, 'acker') ?? named(landLevel(o.state, 'acker', o.district), 'Ackerwert');
      if (field && rate >= field.eur_m2)
        return against(
          field.eur_m2,
          `dem ${field.name} ${num(field.eur_m2)} €/m² (Nutzung gemischt oder unklar, auch gegen Acker kein Abstand)`,
        );
    }
    return low
      ? against(
          low.eur_m2,
          `dem ${low.name} ${num(low.eur_m2)} €/m² (gemischte oder unklare Nutzung, grobe Einordnung)`,
        )
      : null;
  }
  if (o.local_value && ['acker', 'gruen'].includes(o.kind))
    return against(
      o.local_value.eur_m2,
      `dem Ackerwert ${num(o.local_value.eur_m2)} €/m² im Ortsgebiet (grobe Einordnung)`,
    );
  // Municipality or district before the mean of the state.
  const near = farmPlaceValue(o, o.kind);
  if (near)
    return against(near.eur_m2, `dem ${near.name} ${num(near.eur_m2)} €/m² (grobe Einordnung)`);
  const level = landLevel(o.state, o.kind, o.district);
  if (!level) return null;
  const sales = level.sales ? `, ${level.sales} Verkäufe` : '';
  const name = level.ags
    ? `dem ${level.ags.length === 3 ? 'Bezirkswert' : 'Kreiswert'} ${num(level.eur_m2)} €/m² (${level.area}, ${level.basis} ${level.year}${sales}`
    : `dem Landesmittel ${num(level.eur_m2)} €/m² (${level.basis} ${level.year}`;
  const stand = o.kind === 'wald' ? 'grob, mit Bestand' : 'grobe Einordnung';
  return against(level.eur_m2, `${name}, ${stand})`);
}

// Words that end the interest before a visit.
const KNOCKOUT =
  /nachverkauf|versteiger|auktion|mindestgebot|höchstgebot|\bgebot|miteigentum|\banteil|erbbau|erbpacht|pachtgrund|nicht bebaubar|keine? (?:zufahrt|zuwegung|zugang)|gefangenes|altlast|deponie|überschwemmungsgebiet|abriss|unland|ab-preis|preis je|pro m²|je m²/i;
export const worthALook = (o) =>
  o.compare?.diff_pct <= -MARKET.clear_gap_pct &&
  // Against a garden zone the price has to be lower still, and allotments are not sold freely.
  (!o.zone_kind ||
    (o.zone_kind !== 'kleingarten' &&
      o.zone_kind !== 'sonstige' &&
      o.compare.diff_pct <= (ZONE_LIMITS.share - 1) * 100)) &&
  o.price_kind === 'fest' &&
  !o.area_unsure &&
  o.status !== 'abgelehnt' &&
  !o.parcel_doubt &&
  !o.place_conflict &&
  !o.faults?.length &&
  !shareOnly(o) &&
  o.point_facts?.flood !== 'rot' &&
  !steep(o.slope_coarse_pct) &&
  !KNOCKOUT.test(`${o.title} ${o.text} ${o.note ?? ''}`);

// What has to be cleared first and can be read from the advert.
export function hintsOf(o) {
  const said = `${o.title} ${o.text ?? ''}`;
  return [
    ...courtHints(o),
    o.facts?.burdens?.length && `Grundbuch laut Gutachtenauszug: ${o.facts.burdens.join(', ')}`,
    reviewLine(o),
    o.repeat,
    ...(o.point_notes ?? []),
    coarseNote(o.slope_coarse_pct),
    o.stale && `alter Stand (zuletzt gelesen ${o.seen_at})`,
    /verpachtet|pachtvertrag|\bpächter/i.test(said) && 'verpachtet: Laufzeit und Kündigung prüfen',
    /teilfläche|teilstück|noch (?:zu )?(?:vermess|abzutrenn|teil)/i.test(said) &&
      'Teilfläche: Teilung offen',
    !/zufahrt|zuwegung|erschlossen|(?:feld|wald|wirtschafts)weg|an (?:der|einer) [\p{L} -]*stra(?:ß|ss)e/iu.test(
      said,
    ) && 'Zufahrt nicht genannt',
    ...(o.kind === 'bauplatz' ? plotWarnings({ text: said }) : []),
  ].filter(Boolean);
}

export const firstLookList = (offers, limit = 15) =>
  offers
    .filter(worthALook)
    .sort((a, b) => a.compare.diff_pct - b.compare.diff_pct)
    .slice(0, limit);

export function firstLook(offers, limit = 15) {
  const list = firstLookList(offers, limit);
  return list.length
    ? list
        .map(
          (o, i) =>
            `${i + 1}. [${String(o.title)
              .replace(/[|[\]\n]/g, ' ')
              .slice(
                0,
                80,
              )}](${o.url}) (${o.location ?? '?'}): ${euro(o.price_eur)}${o.area_m2 ? ` für ${num(o.area_m2)} m²` : ''}, ${o.compare.text}.${hintsOf(
              o,
            )
              .map((h) => ` Hinweis: ${h.replace(/\.$/, '')}.`)
              .join('')}`,
        )
        .join('\n')
    : 'Keines.';
}
