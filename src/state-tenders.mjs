// Land that the federal land agency BVVG sells in eastern Germany by sealed bid: no premium, no
// commission, and a bid costs nothing. The question is only how high a bid may be.
import { errorLines } from './run-report.mjs';
import { brandenburgValue, evaluateLand, farmlandValue, saxonyValue } from './auction-land.mjs';
import {
  cadastreLot,
  centre,
  fromUTM,
  lotPoint,
  parcelURL,
  pictureURL,
  readParcels,
  zoneOf,
} from './cadastre.mjs';
import { deNumber as number } from './core.mjs';
import { evaluatePlot } from './court-plots.mjs';
import { fetchPublic } from './network.mjs';

export const TENDERS = 'https://www.bvvg.de/objekte/';
const STATES = {
  'Mecklenburg-Vorpommern': 'mv',
  Brandenburg: 'br',
  Sachsen: 'sn',
  'Sachsen-Anhalt': 'st',
  Thüringen: 'th',
};
// Share of the official value that a village plot is planned to fetch.
const RESALE_SHARE = 0.75;

const text = (html) =>
  String(html ?? '')
    .replace(/&shy;|\u00ad/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;|&#822[012];/g, '"')
    .replace(/&amp;|&#0?38;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
const size = (s) => {
  const m = /([\d.,]+)\s*(m²|ha)/.exec(s ?? '');
  return m
    ? Math.round(Number(m[1].replace(/\./g, '').replace(',', '.')) * (m[2] === 'ha' ? 10000 : 1))
    : null;
};

export function parseTenderList(html) {
  const links = [
    ...String(html ?? '').matchAll(/href="(https:\/\/www\.bvvg\.de\/objekte\/([\w-]+)\/)"/g),
  ]
    // Mining rights are no land.
    .filter((m) => !/^(?:feed|merkliste|page)$|bergwerkseigentum|eigenjagd|^ejb-/.test(m[2]))
    .map((m) => m[1]);
  const pages = [...String(html ?? '').matchAll(/objekte\/page\/(\d+)\//g)].map((m) => +m[1]);
  return { links: [...new Set(links)], pages: Math.max(1, ...pages) };
}

export function parseTender(html, url) {
  const fields = {};
  for (const m of String(html ?? '').matchAll(
    /class="dt[^"]*">([\s\S]*?)<\/div>\s*<div class="dd[^"]*">([\s\S]*?)<\/div>/g,
  ))
    fields[text(m[1])] ??= text(m[2]);
  const body = text(
    String(html ?? '')
      .split(/<h2>Objektdaten<\/h2>/)[1]
      ?.split('immomakler-contact')[0]
      .replace(/<script[\s\S]*?<\/script>/g, ' '),
  );
  const plot =
    /([\d.]+(?:,\d+)?) (m²|ha) (?:\S+ ){0,3}(?:Wohnbaufläche|Mischbaufläche|gemischte Baufläche|Bauland)/.exec(
      body,
    );
  const building =
    /(?:im|als|zum) (?:unbeplanten )?Innenbereich|§ ?34 BauGB|als (?:Wohn|Misch)baufläche|Baulücke|Bauplatz|Baugrundstück/i.test(
      body,
    ) && !/nicht (?:im|dem) Innenbereich/i.test(body);
  return {
    id: fields['Objekt-Nr.'] ?? null,
    url,
    title: text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1]) || url.split('/').at(-2),
    state: STATES[fields.Bundesland] ?? null,
    location: [fields.Gemeinde, fields.Bundesland].filter(Boolean).join(', '),
    district: fields.Gemarkung ?? null,
    section: fields.Flur ?? null,
    parcels: (fields['Flurstück'] ?? '').match(/\d+(?:\/\d+)?/g) ?? [],
    area_m2: size(fields['Größe']),
    guide_eur:
      number(/([\d.]+) EUR/.exec(fields['Orientierungswert (Kauf)'] ?? '')?.[1] ?? '') || null,
    ends: /endet\s*am (\d\d\.\d\d\.\d{4})/.exec(body)?.[1] ?? null,
    building,
    building_m2: building && plot ? size(`${plot[1]} ${plot[2]}`) : null,
    kind: building
      ? 'building'
      : /Grünland/.test(body) && !/Acker(?:land|fläche|stück)|Acker:/.test(body)
        ? 'grass'
        : 'arable',
    // Written as "Ø AZ 17", "AZ: Ø 29", "Ø 47 BP" or "ca. 46 Bodenpunkten".
    soil_points:
      Number(
        /(?:\bAZ|Ackerzahl)[:\s]*(?:Ø|ca\.)?\s*(\d{1,2})\b|\b(\d{1,2}) (?:BP\b|Bodenpunkte)/
          .exec(body)
          ?.slice(1)
          .find(Boolean) ?? 0,
      ) || null,
    arable_m2: size(
      /([\d.,]+ (?:ha|m²)) Acker/.exec(body)?.[1] ??
        /Acker(?:land|fläche)?: ([\d.,]+ (?:ha|m²))/.exec(body)?.[1],
    ),
    leased_until:
      /(?:[Bb]is zum|[Bb]is|am) (\d\d\.\d\d\.\d{2,4})[^.]{0,40}(?:verpachtet|Pachtvertrag)|Pachtvertrag[^.]{0,60}(\d\d\.\d\d\.\d{4})/
        .exec(body)
        ?.slice(1)
        .find(Boolean) ?? null,
    warnings: [
      /altlast/i.test(body) && 'Altlasten',
      /kampfmittel/i.test(body) && 'Kampfmittel',
      /\bFFH|Naturschutzgebiet/.test(body) && 'Naturschutz',
      /nicht (?:an das öffentliche Wegenetz|gesichert)/.test(body) && 'Zufahrt nicht gesichert',
      /Anschlüsse[^.]{0,60}nicht vorhanden/.test(body) && 'keine Anschlüsse',
    ].filter(Boolean),
  };
}

// The seller's word "building land" counts only inside an official building zone. In one case the
// zone covered both neighbours and left out the lot on sale.
async function officialValue(point, tender, fetcher) {
  const { state } = tender;
  const farm = () => {
    if (state === 'br') return brandenburgValue(point, fetcher, 'farmland');
    if (state === 'sn') return saxonyValue(point, fetcher, 'farmland');
    return farmlandValue(point, fetcher, tender.kind === 'grass' ? 'gruenland' : 'ackerland');
  };
  if (!tender.building) return farm();
  let value = null;
  if (state === 'br') value = await brandenburgValue(point, fetcher, 'building');
  else if (state === 'sn') value = await saxonyValue(point, fetcher, 'building');
  else
    for (const layer of ['wohnbauflaeche', 'gemischte_bauflaeche'])
      value ??= await farmlandValue(point, fetcher, layer);
  if (value) return { ...value, zone: 'building' };
  const land = await farm();
  return land && { ...land, zone: 'none' };
}

// The highest bid that still satisfies the decision rule; there is no price to compare it with.
export function highestBid(tender, value, budget_eur) {
  const common = { price_eur: 1000, state: tender.state, budget_eur };
  if (value.zone !== 'building') {
    const model = evaluateLand({
      ...common,
      area_m2: tender.area_m2,
      value_eur_m2: value.eur_m2,
      premium_pct: 0,
    });
    const max = model.max_purchase_price_eur;
    return max ? { max_eur: max, ...evaluateLand({ ...model.assumptions, price_eur: max }) } : null;
  }
  const resale =
    value.eur_m2 * (tender.building_m2 ?? Math.min(tender.area_m2, 1500)) * RESALE_SHARE;
  if (resale < 1000) return null;
  const plan = {
    ...common,
    resale_eur: Math.round(resale),
    preparation_eur: 5500,
    purchase_fee_pct: 3,
  };
  const max = evaluatePlot(plan).max_purchase_price_eur;
  return max ? { max_eur: max, ...evaluatePlot({ ...plan, price_eur: max }) } : null;
}

export async function findTenders({
  budget_eur = 30000,
  fetcher = fetchPublic,
  pauseMs = 900,
  earlier = null,
  today = new Date().toISOString().slice(0, 10),
} = {}) {
  const errors = [];
  const wait = () => new Promise((done) => setTimeout(done, pauseMs));
  let refused = false;
  const load = async (url) => {
    if (refused) return null;
    try {
      const { text: page } = await fetcher(url);
      await wait();
      return page;
    } catch (e) {
      refused = /\b(?:403|429)\b/.test(e.message);
      errors.push({ url, error: String(e.message || e) });
      return null;
    }
  };
  const links = new Set();
  const tenders = [];
  let pages = 1;
  // Each list page is followed by its offers, so a refusal later keeps what was read.
  for (let page = 1; page <= pages; page++) {
    const list = parseTenderList(await load(page > 1 ? `${TENDERS}page/${page}/` : TENDERS));
    if (page === 1) pages = list.pages;
    const fresh = list.links.filter((link) => !links.has(link));
    fresh.forEach((link) => links.add(link));
    for (const url of fresh) await read(url);
  }
  async function read(url) {
    const html = await load(url);
    if (!html) return;
    const t = parseTender(html, url);
    if (!t.state || !t.area_m2) return;
    const evidence = {};
    const number_ = t.parcels.length === 1 && t.district;
    if (number_ && ['mv', 'br', 'sn'].includes(t.state))
      try {
        const answer = await fetcher(
          parcelURL(t.state, {
            district: t.district.split(/[,(]/)[0].trim(),
            number: t.parcels[0],
          }),
          { timeout_ms: 45000 },
        );
        const own = readParcels(answer.text).filter(
          (p) => Math.abs(p.area_m2 - t.area_m2) <= Math.max(5, t.area_m2 * 0.01),
        );
        if (own.length === 1) {
          const spot = fromUTM(centre(own), zoneOf(t.state));
          const land = await cadastreLot(
            { ...spot, area_m2: t.area_m2, description: `Flurstück ${t.parcels[0]}` },
            t.state,
            fetcher,
          );
          evidence.road_access = land?.road_access ?? null;
          evidence.picture = pictureURL(t.state, own).url;
          evidence.point = land ? lotPoint(land.parcels, t.state) : spot;
          evidence.land_value = await officialValue(evidence.point, t, fetcher);
        }
      } catch (e) {
        errors.push({ url, error: `Kataster oder Richtwert: ${String(e.message || e)}` });
      }
    const bid = evidence.land_value ? highestBid(t, evidence.land_value, budget_eur) : null;
    tenders.push({ ...t, ...evidence, bid });
  }
  // A failed run is no empty list: the offers of the last one stay, marked with their date.
  let stale = 0;
  if (errors.some((e) => e.url.startsWith(TENDERS))) {
    const have = new Set(tenders.map((t) => t.url));
    const iso = (day) => day?.split('.').reverse().join('-');
    for (const old of earlier?.tenders ?? []) {
      if (have.has(old.url) || (old.ends && iso(old.ends) < today)) continue;
      tenders.push({ ...old, stale_since: old.stale_since ?? earlier.at ?? null });
      stale++;
    }
  }
  tenders.sort(
    (a, b) =>
      Number(b.building) - Number(a.building) ||
      Number(!!b.bid) - Number(!!a.bid) ||
      a.area_m2 - b.area_m2,
  );
  return { at: today, found: links.size, stale, refused, tenders, errors };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const worth = (t) =>
  t.bid
    ? `${Math.round((100 * t.bid.max_eur) / (t.land_value.eur_m2 * ((t.land_value.zone === 'building' && t.building_m2) || t.area_m2)))} %`
    : '–';
export function tendersMarkdown({ found, tenders, errors, stale = 0, refused = false }) {
  const failed = errors.some((e) => e.url.startsWith(TENDERS));
  const lines = [
    '# Ausschreibungen der BVVG',
    '',
    ...(failed
      ? [
          `**Ausfall:** bvvg.de ${refused ? 'hat den Abruf verweigert' : 'war nicht vollständig lesbar'}. Die Liste ist unvollständig; ${stale} Ausschreibungen sind alter Stand.`,
          '',
        ]
      : []),
    `${failed ? `In diesem Lauf ${found} Ausschreibungen in der Liste gesehen.` : `${found} offene Ausschreibungen für Flächen.`} Verkauft wird nach Gebot, ohne Provision und Aufgeld; ein Gebot kostet nichts. Das Höchstgebot ist die Grenze nach der Entscheidungsregel, keine Schätzung, ob es für den Zuschlag reicht. Die BVVG verkauft zum Verkehrswert: Liegt das Höchstgebot unter der Hälfte des Richtwerts, gewinnt meist ein Landwirt aus dem Ort.`,
    '',
    '| Fläche | Ort | Größe | Bauland? | Richtwert | Orientierungswert | Höchstgebot | Anteil am Richtwert | Plan: Gewinn | Schlecht | Hart | Hinweise | Frist |',
    '| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
    ...tenders.map(
      (t) =>
        `| [${t.title.replace(/[|[\]]/g, '')}](${t.url})${t.stale_since ? ` (alter Stand ${t.stale_since})` : ''} | ${t.location} | ${t.area_m2.toLocaleString('de-DE')} m² | ${t.building ? `ja${t.building_m2 ? `, ${t.building_m2.toLocaleString('de-DE')} m²` : ''}` : '–'} | ${t.land_value ? `${String(t.land_value.eur_m2).replace('.', ',')} €/m²` : 'von Hand'} | ${eur(t.guide_eur)} | ${eur(t.bid?.max_eur)} | ${worth(t)} | ${eur(t.bid?.base.profit_after_tax_eur)} | ${eur(t.bid?.stress.profit_after_tax_eur)} | ${eur(t.bid?.severe.profit_after_tax_eur)} | ${[...t.warnings, t.land_value?.zone === 'none' && 'liegt in keiner Baulandzone, Höchstgebot nur nach Ackerwert', t.road_access === false && 'kein Weg am Flurstück', t.leased_until && `verpachtet bis ${t.leased_until}`].filter(Boolean).join(', ') || '–'} | ${t.ends ?? '–'} |`,
    ),
    '',
    'Baulandangaben stammen vom Verkäufer. Vor einem Gebot:',
    '',
    '- [ ] Bauamt schriftlich fragen: bebaubar nach § 34 BauGB, Satzung, offene Beiträge, Trinkwasser, Abwasser?',
    '- [ ] Exposé, Flurstücksliste und Ausschreibungsbedingungen lesen, Vertragsentwurf anfordern.',
    '- [ ] Vor Ort ansehen; bei Pacht den Vertrag lesen.',
    '- [ ] Agrarland über der Freigrenze braucht eine Genehmigung.',
  ];
  if (errors.length) lines.push('', '## Fehler', '', ...errorLines(errors));
  return `${lines.join('\n')}\n`;
}
