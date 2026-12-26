// Land for a small budget that its owner can work with: fields near towns for a pick-your-own
// garden, and yards, parking areas or garage plots to let. Reads court sales and private adverts.
import { errorLines } from './run-report.mjs';
import regions from './classified-regions.json' with { type: 'json' };
import towns from './towns.json' with { type: 'json' };
import { bidOutlook, courtLots, parseCourtLot } from './court-flats.mjs';
import {
  YARD_RENT,
  evaluateYard,
  parseYardLot,
  requiredRent,
  yardRentYear,
} from './court-yards.mjs';
import { distanceKm, postalCenter, postalLocation, stateNear } from './geography.mjs';
import { HARVEST_EVIDENCE, evaluateHarvestGarden, harvestField } from './harvest-garden.mjs';
import { classifiedCards, classifiedOffer, readPages } from './live-offers.mjs';
import { settlePoints } from './market-sources.mjs';
import { fetchPublic } from './network.mjs';
import { withAge } from './offer-age.mjs';

const TERMS = ['ackerland', 'acker', 'wiese', 'grünland'];
const DETAIL_LIMIT = 40;

// [name, postcode of the centre, inhabitants in thousands (rounded)]
const TOWNS = towns.map(([name, code, people]) => ({ name, people, ...postalCenter(code) }));
// Providers advise at most seven to ten kilometres; big cities reach further from their centre.
const reach = (people) => (people >= 250 ? 15 : people >= 100 ? 11 : 9);

export function nearestTown(place) {
  if (!Number.isFinite(place?.latitude) || !Number.isFinite(place?.longitude)) return null;
  const near = TOWNS.map((t) => ({ name: t.name, people: t.people, km: distanceKm(place, t) }))
    .filter((t) => t.km <= reach(t.people))
    .sort((a, b) => b.people / (b.km + 2) - a.people / (a.km + 2));
  return near[0] || null;
}

export const fieldPages = (pages = 2) =>
  regions
    .filter((r) => /^\/s-grundstuecke-garten\//.test(r.path))
    .flatMap((r) => {
      const [, base, code] = r.path.match(/^(\/s-grundstuecke-garten\/[^/]+\/)c207(l\d+)$/) || [];
      if (!base) return [];
      return TERMS.flatMap((term) =>
        Array.from(
          { length: pages },
          (_, i) =>
            `https://www.kleinanzeigen.de${base}${i ? `seite:${i + 1}/` : ''}${encodeURIComponent(term)}/k0c207${code}`,
        ),
      );
    });

// The list often shows the size only inside the text.
export function cardArea(card) {
  if (card.area_m2) return card.area_m2;
  const m = String(card.text || '').match(/(\d[\d.]*(?:,\d+)?)\s*(m²|qm\b|ha\b|hektar)/i);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return Math.round(/ha|hektar/i.test(m[2]) ? n * 10000 : n) || null;
}

export function judgeField(field, { budget_eur = 25000 } = {}) {
  const model = evaluateHarvestGarden({
    price_eur: field.price_eur,
    area_m2: field.area_m2,
    ...(field.state ? { state: field.state } : {}),
    budget_eur,
  });
  const { base, stress } = model;
  const verdict = field.faults.length
    ? 'erst klären'
    : base.capital_eur > budget_eur || base.surplus_eur_year <= 0
      ? 'abgelehnt'
      : base.eur_per_hour >= 15 && stress.surplus_eur_year > 0
        ? 'Nebenverdienst möglich'
        : 'abgelehnt';
  return { ...field, verdict, model };
}

export function judgeYard(lot, { budget_eur = 25000 } = {}) {
  const common = {
    title: lot.title,
    location: lot.location,
    url: lot.url,
    kind: lot.kind,
    price_eur: lot.valuation_eur,
    area_m2: lot.land_m2,
    auction_date: lot.auction_date,
    faults: lot.faults,
  };
  if (!lot.land_m2 || lot.valuation_eur < 500) return { ...common, verdict: 'nicht prüfbar' };
  const input = {
    price_eur: lot.valuation_eur,
    // A garage plot earns by the garage; the expert's own rent is the only sound figure for it.
    rent_eur_year:
      lot.kind === 'garage' ? lot.expert_rent_eur_year || 720 : yardRentYear(lot.land_m2),
    // Never sold for more than the court value, and less where nobody bid half of it.
    resale_eur: Math.round(lot.valuation_eur * (lot.limits_lapsed ? 0.6 : 0.85)),
    ...(lot.state ? { state: lot.state } : {}),
    setup_eur: (lot.kind === 'garage' ? 500 : 3000) + (lot.ruin ? 4000 : 0),
    ...(lot.kind === 'garage' ? { setup_hours: 15, costs_eur_year: 200, hours_year: 5 } : {}),
    budget_eur,
  };
  const model = evaluateYard(input);
  const outlook = bidOutlook(lot, model.max_purchase_price_eur);
  return {
    ...common,
    verdict: lot.faults.length
      ? 'abgelehnt'
      : model.verdict === 'PASS'
        ? 'besteht'
        : outlook.realistic
          ? 'nur bis Höchstgebot'
          : 'abgelehnt',
    model,
    outlook: outlook.note,
    needed_rent_eur_year: requiredRent(input),
  };
}

// A village of the same name elsewhere is near another town: such a lot keeps no point.
function placed(lots) {
  for (const lot of lots) {
    const at = lot.postcode && postalLocation(lot.postcode);
    if (
      at &&
      lot.state !== 'unknown' &&
      at.state !== lot.state &&
      !stateNear(lot.state, at.latitude, at.longitude)
    )
      Object.assign(lot, { postcode: null, latitude: null, longitude: null });
  }
  return settlePoints(lots, lots);
}

export async function findLandUse({
  budget_eur = 25000,
  pages = 2,
  fetcher = fetchPublic,
  reader = readPages,
  pauseMs = 250,
} = {}) {
  const [feed, lists] = await Promise.all([
    courtLots({ fetcher, pauseMs }),
    reader(fieldPages(pages), classifiedCards, { fetcher, pauseMs: pauseMs && 350 }),
  ]);
  const lots = placed(feed.items.map(parseCourtLot));
  const courtFields = lots.flatMap((lot) => {
    const field = harvestField({
      title: lot.title,
      text: lot.text,
      area_m2: lot.land_m2,
      price_eur: lot.valuation_eur,
    });
    const town = field && nearestTown(lot);
    if (!town || lot.valuation_eur > budget_eur) return [];
    return [
      {
        source: 'Zwangsversteigerung',
        title: lot.title,
        location: lot.location,
        url: lot.url,
        state: lot.state,
        price_eur: lot.valuation_eur,
        area_m2: lot.land_m2,
        auction_date: lot.auction_date,
        town,
        faults: [
          ...field.faults,
          ...(lot.blocked ? ['Bruchteil oder Rechte Dritter.'] : []),
          // Many villages share a name, and the feed then guesses the wrong one.
          ...(/^\d{5}\b/.test(lot.location || '')
            ? []
            : ['Ort ohne Postleitzahl: Stadt und Entfernung können falsch sein.']),
        ],
      },
    ];
  });
  const cards = withAge([
    ...new Map(lists.pages.flatMap((p) => p.value).map((c) => [c.id, c])).values(),
  ]).flatMap((c) => {
    const area_m2 = cardArea(c);
    if (!c.price_eur || c.price_eur < 800 || c.price_eur > budget_eur) return [];
    if (!harvestField({ ...c, area_m2 })) return [];
    const town = nearestTown(c);
    return town ? [{ ...c, area_m2, town }] : [];
  });
  // The full text shows what the list hides: shares of an inheritance, scattered parcels, tenants.
  const details = await reader(
    cards.slice(0, DETAIL_LIMIT).map((c) => c.url),
    classifiedOffer,
    { fetcher, pauseMs: pauseMs && 350 },
  );
  const texts = new Map(details.pages.map((p) => [p.url, p.value]));
  const adverts = cards.flatMap((c) => {
    const text = texts.get(c.url)?.text || c.text;
    const field = harvestField({
      title: c.title,
      text,
      area_m2: c.area_m2,
      price_eur: c.price_eur,
    });
    if (!field) return [];
    return [
      {
        source: 'Anzeige',
        title: c.title,
        location: c.location,
        url: c.url,
        state: c.state,
        price_eur: c.price_eur,
        area_m2: c.area_m2,
        age_days: c.age_days ?? null,
        town: c.town,
        faults: field.faults,
      },
    ];
  });
  const order = ['Nebenverdienst möglich', 'erst klären', 'abgelehnt'];
  const fields = [...courtFields, ...adverts]
    .map((f) => judgeField(f, { budget_eur }))
    .sort(
      (a, b) =>
        order.indexOf(a.verdict) - order.indexOf(b.verdict) ||
        b.model.base.eur_per_hour - a.model.base.eur_per_hour,
    );
  const yards = lots
    .map((lot) => parseYardLot(lot))
    .filter((l) => l.kind && l.valuation_eur && l.valuation_eur <= budget_eur * 1.6)
    .map((l) => judgeYard(l, { budget_eur }));
  return {
    read: { court: lots.length, adverts: lists.pages.reduce((n, p) => n + p.value.length, 0) },
    fields,
    yards,
    errors: [...feed.errors, ...lists.errors, ...details.errors],
  };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const num = (n, digits = 0) =>
  n == null
    ? '–'
    : n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const name = (o) =>
  `[${String(o.title)
    .replace(/[|[\]]/g, ' ')
    .slice(0, 60)}](${o.url})`;

export function landUseMarkdown({ read, fields, yards, errors }) {
  const p = HARVEST_EVIDENCE.price_m2;
  return [
    '# Land kaufen und selbst nutzen',
    '',
    `${num(read.court)} Gerichtstermine und ${num(read.adverts)} Anzeigen gelesen.`,
    '',
    '## Äcker nahe einer Stadt für einen Selbsterntegarten',
    '',
    `Der Käufer bestellt im Frühjahr das Feld und vermietet es in Parzellen zu 45 m² für eine Saison. Gerechnet mit 3,75 € je m² Parzelle (üblich in Deutschland: ${num(p.low, 2)} bis ${num(p.high, 2)} €, [FiBL 2026](${HARVEST_EVIDENCE.guide})), 55 % vermietet ab dem dritten Jahr, 4.500 € Einrichtung, 1.700 € Fixkosten im Jahr, 140 Stunden plus 3 je Parzelle ([BZL-Leitfaden](${HARVEST_EVIDENCE.handbook})). Das ist ein Nebenverdienst mit eigenem Land, keine passive Geldanlage.`,
    '',
    ...(fields.length
      ? [
          '| Einschätzung | Fläche | Ort | Stadt | Preis | m² | €/m² | Kapital | Überschuss im Jahr | Stunden | € je Stunde | schlechter Fall | wenn niemand kommt | Hinweise |',
          '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
          ...fields.map(
            ({ model: m, ...f }) =>
              `| ${[
                f.verdict,
                name(f),
                f.location || '–',
                `${f.town.name}, ${num(f.town.km)} km`,
                eur(f.price_eur),
                num(f.area_m2),
                num(f.price_eur / f.area_m2, 2),
                eur(m.base.capital_eur),
                eur(m.base.surplus_eur_year),
                num(m.base.hours_year),
                num(m.base.eur_per_hour, 0),
                eur(m.stress.surplus_eur_year),
                eur(-m.worst_loss_eur),
                [
                  f.auction_date ? `Termin ${f.auction_date}` : null,
                  f.age_days > 60 ? `seit ${f.age_days} Tagen im Netz` : null,
                  ...f.faults,
                ]
                  .filter(Boolean)
                  .join('; '),
              ].join(' | ')} |`,
          ),
        ]
      : ['Keine passende Fläche gefunden.']),
    '',
    'Vor dem Kauf: Wasser am Feld, Stellplätze, Zufahrt, Anbieter in der Nähe, Pachtvertrag, Wiese oder Acker (Wiese darf man oft nicht umpflügen), Bauamt wegen Hütte, Tank und Zaun. Erst Zusagen für 20 Parzellen sammeln, dann kaufen.',
    '',
    'Für einen Test ist Pachten besser als Kaufen. Bei Teilungsversteigerungen („Aufhebung der Gemeinschaft“) fehlt das Sonderkündigungsrecht gegenüber Pächtern (§ 183 ZVG).',
    '',
    '## Lagerplätze, Stellflächen und Garagengrundstücke aus Zwangsversteigerungen',
    '',
    `Gerechnet mit ${num(YARD_RENT.low, 2)} € je m² und Monat, dem billigsten Zehntel aus ${YARD_RENT.adverts} Mietanzeigen (Mitte ${num(YARD_RENT.middle, 2)} €).`,
    '',
    ...(yards.length
      ? [
          '| Urteil | Objekt | Ort | Termin | Verkehrswert | m² | Plan im Jahr | schlechter Fall | Höchstgebot | nötige Jahresmiete | Hinweise |',
          '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
          ...yards.map(
            (y) =>
              `| ${[
                y.verdict,
                name(y),
                y.location || '–',
                y.auction_date || '–',
                eur(y.price_eur),
                num(y.area_m2),
                y.model ? `${num(y.model.base.irr_after_labour_pct, 1)} %` : '–',
                y.model ? `${num(y.model.stress.irr_after_labour_pct, 1)} %` : '–',
                eur(y.model?.max_purchase_price_eur),
                eur(y.needed_rent_eur_year),
                y.faults.join('; '),
              ].join(' | ')} |`,
          ),
        ]
      : ['Keine passende Fläche gefunden.']),
    '',
    ...(errors.length ? [`${errors.length} Seiten waren nicht lesbar:`] : []),
    ...errorLines(errors, { shown: 10, bullet: '  - ' }),
    '',
  ].join('\n');
}
