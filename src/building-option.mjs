// Building right first, purchase second: cheap garden land on a serviced street between houses.
// Section 246e BauGB lets a municipality allow homes next to a settlement until the end of 2030.
// The money at risk is the application, not the land, as long as the purchase depends on the permit.
import {
  classifiedCards,
  classifiedOffer,
  distanceKm,
  quantile,
  readPages,
} from './live-offers.mjs';
import { fetchPublic } from './network.mjs';

export const OPTION = {
  // Assumptions, not evidence. Asking prices are cut because sold prices are lower.
  application_eur: 3500,
  contract_eur: 600,
  // Open sewer and water contributions and the survey, per plot; often forgotten.
  contributions_eur: 5000,
  hours_first_look: 15,
  hours_application: 40,
  own_wage_eur_hour: 25,
  sale_cost_share: 0.05,
  tax_share: 0.35,
  local_price_share: 0.7,
  plot_m2: 700,
  years: 2.5,
};

const SEARCHES = [
  'bauerwartungsland',
  'gartengrundstück',
  'gartenland',
  'freizeitgrundstück',
  'wiese',
  'grünland',
  'obstwiese',
  'baulücke',
  'innerorts',
  'ortsrand',
];
const STATES = [
  ['baden-wuerttemberg', 7970],
  ['bayern', 5510],
  ['brandenburg', 7711],
  ['hessen', 4279],
  ['niedersachsen', 2428],
  ['nordrhein-westfalen', 928],
  ['rheinland-pfalz', 4938],
  ['sachsen', 3799],
  ['schleswig-holstein', 408],
  ['thueringen', 3548],
];
const OTHER =
  /\bsuch(?:e|en)\b|gesuch|pacht|erbbau|erbpacht|miet|kleingarten|schrebergarten|gartenverein|parzelle in|ferienhaus|wochenendhaus|mobilheim|kroatien|ungarn|bulgarien|spanien|österreich|tschechien|polen/i;
const FOR = [
  [
    'Straße',
    /direkt an (?:der|einer) (?:\p{L}+ )?straße|straßenfront|an (?:einer )?befestigte[rn]? straße|anliegerstraße/iu,
  ],
  [
    'Anschlüsse in der Straße',
    /(?:wasser|strom|abwasser|kanal|versorgungsleitung)[^.]{0,90}(?:straße|anlieg|vorhanden|liegt an|liegen an)|voll ?erschlossen|teilerschlossen|ortsüblich erschlossen/iu,
  ],
  [
    'Häuser daneben',
    /ortslage|innerorts|ortsmitte|ortskern|wohngebiet|zwischen (?:zwei )?(?:wohn)?häusern|baulücke|bebaute[rn]? umgebung|nachbarbebauung/iu,
  ],
  [
    'Bauen angedeutet',
    /bauerwartungsland|bauvoranfrage|rohbauland|§ ?34|potenzial|perspektive|zukünftige bebauung|evtl\.? bebau/iu,
  ],
];
const AGAINST = [
  [
    'Schutzgebiet',
    /landschaftsschutz|naturschutzgebiet|\bffh\b|\blsg\b|\bnsg\b|biotop|überschwemmungsgebiet|wasserschutzzone ?[i1]\b/i,
  ],
  [
    'Bauen ausgeschlossen',
    /kein bauland|nicht bebaubar|keine bebauung|bebauung (?:ist )?(?:nicht|ausgeschlossen)|nicht zur bebauung|bauen (?:ist )?nicht/i,
  ],
  ['Bescheid abgelehnt', /(?:bauvoranfrage|bauantrag|vorbescheid)[^.]{0,60}(?:abgelehnt|negativ)/i],
];

export function buildingSigns(text) {
  const hits = (list) => list.filter(([, r]) => r.test(text)).map(([name]) => name);
  return { signs: hits(FOR), warnings: hits(AGAINST) };
}

// A monthly price or a letting phrase marks an offer to rent the land itself. A sale of let land
// ("verpachtet, 100 € im Jahr") and a loan instalment are not.
const TO_LET =
  /\bzu (?:vermieten|verpachten)\b|\bzur (?:(?:lang|kurz)fristigen )?(?:miete|pacht|vermietung|verpachtung)\b/i;
const PER_MONTH = /(?:€|\beuro\b|\beur\b)\s*(?:(?:\/|pro|je|im)\s*monat|monatlich|mtl\b)/i;
const MONTHLY_RENT = new RegExp(
  `(?:miete\\b|\\bpacht\\b|\\bmietpreis|\\bmietkonditionen)[^.!?]{0,100}?\\d[\\d.,]*\\s*${PER_MONTH.source}`,
  'i',
);
const INSTALMENT = /(?:finanzier|\brate\b|darlehen|kredit)[^.!?]{0,60}?monat\w*/gi;
const FOR_SALE = /\bverkaufen?\b|\bzum verkauf\b|\bkaufpreis/i;

export function offersForRent(title, text = '') {
  const [head, body] = [title, text].map((s) => s.replace(INSTALMENT, ' '));
  if (TO_LET.test(head) || PER_MONTH.test(head)) return true;
  // A seller may mention letting as an alternative.
  return !FOR_SALE.test(`${head} ${body}`) && (TO_LET.test(body) || MONTHLY_RENT.test(body));
}

// What the permit is worth, and how likely it must be before the application pays for itself.
export function optionCase({
  price_eur,
  commission_eur = 0,
  purchase_tax_pct = 5,
  plots = 1,
  plot_value_eur,
  rest_eur = 0,
}) {
  const o = OPTION;
  const purchase = Math.round(price_eur * (1 + purchase_tax_pct / 100 + 0.02) + commission_eur);
  const at_risk = o.application_eur + o.contract_eur;
  const sale = (plots * plot_value_eur + rest_eur) * (1 - o.sale_cost_share);
  const before_tax = sale - purchase - at_risk - plots * o.contributions_eur;
  const gain = before_tax - Math.max(0, before_tax) * o.tax_share;
  const work = o.hours_application * o.own_wage_eur_hour;
  const net = gain - work;
  return {
    purchase_eur: purchase,
    capital_eur: purchase + at_risk,
    at_risk_eur: at_risk,
    gain_after_tax_eur: Math.round(gain),
    yearly_return_pct:
      gain > -(purchase + at_risk)
        ? Math.round(
            (((purchase + at_risk + gain) / (purchase + at_risk)) ** (1 / o.years) - 1) * 1000,
          ) / 10
        : -100,
    // Losing means paying the application and the hours without a permit.
    needed_chance_pct:
      net > 0 ? Math.ceil((100 * (at_risk + work)) / (net + at_risk + work)) : null,
  };
}

export const optionVerdict = (c, warnings = []) =>
  c.needed_chance_pct == null || c.needed_chance_pct > 50 || warnings.includes('Bescheid abgelehnt')
    ? 'REJECT'
    : c.needed_chance_pct <= 30 && !warnings.length
      ? 'ASK'
      : 'MARGINAL';

const perM2 = (x) => x.price_eur / x.area_m2;
export async function findBuildingOptions({
  budget_eur = 30000,
  pages = 3,
  details = 220,
  fetcher = fetchPublic,
  pauseMs = 700,
  states = STATES,
} = {}) {
  let refused = null;
  const polite = async (...args) => {
    if (refused) throw new Error(`nicht abgerufen, weil die Quelle ablehnte: ${refused}`);
    try {
      return await fetcher(...args);
    } catch (e) {
      if (/\b(?:403|429)\b/.test(e.message)) refused = e.message;
      throw e;
    }
  };
  const list = (terms, count) =>
    states.flatMap(([path, code]) =>
      terms.flatMap((term) =>
        Array.from(
          { length: count },
          (_, i) =>
            `https://www.kleinanzeigen.de/s-grundstuecke-garten/${path}/${i ? `seite:${i + 1}/` : ''}${encodeURIComponent(term)}/k0c207l${code}`,
        ),
      ),
    );
  const read = (urls, parse) => readPages(urls, parse, { fetcher: polite, pauseMs });
  const [land, plots] = [
    await read(list(SEARCHES, pages), classifiedCards),
    await read(list(['bauplatz', 'baugrundstück'], 5), classifiedCards),
  ];
  const unique = (r) => [
    ...new Map(r.pages.flatMap((p) => p.value).map((c) => [c.id, c])).values(),
  ];
  const local = unique(plots).filter(
    (c) =>
      c.latitude != null &&
      c.area_m2 >= 250 &&
      c.area_m2 <= 2500 &&
      c.price_eur >= 5000 &&
      !OTHER.test(c.title) &&
      perM2(c) >= 8 &&
      perM2(c) <= 1500,
  );
  const cheap = unique(land)
    .filter(
      (c) =>
        c.latitude != null &&
        c.price_eur >= 500 &&
        c.area_m2 >= 350 &&
        c.area_m2 <= 9000 &&
        !OTHER.test(`${c.title} ${c.text}`),
    )
    .map((c) => {
      const near = local.filter((x) => x.id !== c.id && distanceKm(c, x) <= 12);
      return {
        ...c,
        comparisons: near.length,
        local_eur_m2: near.length >= 3 ? quantile(near.map(perM2), 0.25) : null,
      };
    })
    .filter(
      (c) =>
        c.price_eur * 1.07 + OPTION.application_eur + OPTION.contract_eur <= budget_eur &&
        c.local_eur_m2 &&
        perM2(c) <= 0.35 * c.local_eur_m2,
    )
    .sort(
      (a, b) =>
        b.local_eur_m2 * OPTION.plot_m2 -
        b.price_eur -
        (a.local_eur_m2 * OPTION.plot_m2 - a.price_eur),
    );
  const text = await read(
    cheap.slice(0, details).map((c) => c.url),
    classifiedOffer,
  );
  const byUrl = new Map(cheap.map((c) => [c.url, c]));
  const candidates = text.pages.flatMap(({ url, value }) => {
    if (!value || value.unavailable || offersForRent(value.title, value.text)) return [];
    const c = byUrl.get(url);
    const { signs, warnings } = buildingSigns(`${value.title} ${value.text}`);
    if (/kleingarten|kleingärt|gartenverein|bundeskleingarten|pachtgarten/i.test(value.text))
      return [];
    const model = optionCase({
      price_eur: c.price_eur,
      commission_eur:
        /provision/i.test(value.text) && !/provisionsfrei/i.test(value.text)
          ? Math.max(2000, c.price_eur * 0.0714)
          : 0,
      plot_value_eur: Math.round(
        c.local_eur_m2 * OPTION.local_price_share * Math.min(OPTION.plot_m2, c.area_m2),
      ),
    });
    return [
      {
        ...c,
        text: value.text,
        published: value.published,
        signs,
        warnings,
        model,
        verdict: signs.length ? optionVerdict(model, warnings) : 'UNCLEAR',
      },
    ];
  });
  const rank = { ASK: 0, MARGINAL: 1, UNCLEAR: 2, REJECT: 3 };
  candidates.sort(
    (a, b) =>
      rank[a.verdict] - rank[b.verdict] ||
      b.signs.length - a.signs.length ||
      (a.model.needed_chance_pct ?? 999) - (b.model.needed_chance_pct ?? 999),
  );
  return {
    found: unique(land).length,
    plots: local.length,
    cheap: cheap.length,
    candidates,
    errors: [...land.errors, ...plots.errors, ...text.errors],
  };
}

const LABEL = {
  ASK: 'bei der Gemeinde anfragen',
  MARGINAL: 'knapp',
  UNCLEAR: 'Lage unklar',
  REJECT: 'abgelehnt',
};
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;
export function optionMarkdown({ found, plots, cheap, candidates, errors }) {
  const lines = [
    '# Erst Baurecht, dann Kauf',
    '',
    `${found} Inserate für Gärten und Wiesen, ${plots} Bauplätze zum Vergleich, ${cheap} Flächen mit höchstens 35 % des örtlichen Bauplatzpreises. Kein Treffer ist eine Kaufempfehlung: Der Kauf lohnt nur mit positivem Bauvorbescheid, und bezahlt wird erst danach.`,
    '',
    '| Ort | Fläche | Preis | Bauplätze im Umkreis | Urteil | Einsatz bei Ablehnung | Gewinn mit Baurecht | Nötige Chance | Dafür | Dagegen |',
    '| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- | --- |',
    ...candidates
      .slice(0, 40)
      .map(
        (c) =>
          `| [${c.location}](${c.url}) | ${c.area_m2} m² | ${eur(c.price_eur)} | ${Math.round(c.local_eur_m2)} €/m² (${c.comparisons}) | ${LABEL[c.verdict]} | ${eur(c.model.at_risk_eur)} | ${eur(c.model.gain_after_tax_eur)} | ${c.model.needed_chance_pct == null ? 'lohnt nie' : `${c.model.needed_chance_pct} %`} | ${c.signs.join(', ') || '–'} | ${c.warnings.join(', ') || '–'} |`,
      ),
    '',
    'Angenommen, nicht belegt: Verkauf zu 70 % des unteren Viertels der Angebotspreise, 700 m² je Bauplatz, 5.000 € Beiträge und Vermessung, 30 Monate. Die nötige Chance ist kein Schätzwert für die Aussicht auf Baurecht; die ist meist gering.',
    '',
    '- [ ] Kataster: Grenzt die Fläche an eine Straße, stehen auf beiden Seiten Häuser?',
    '- [ ] Flächennutzungsplan zeigt Wohn- oder Mischfläche? Kein FFH, Biotop, Hochwasser, Wald unter 30 m?',
    '- [ ] Gemeinde formlos fragen: § 34 oder § 246e BauGB, eigene Leitlinien, Baupflicht, offene Beiträge?',
    '- [ ] Kaufvertrag nur unter der aufschiebenden Bedingung eines positiven Vorbescheids, mit Auflassungsvormerkung. Provision erst dann fällig.',
  ];
  if (errors.length)
    lines.push('', '## Fehler', '', ...errors.map((e) => `- ${e.source ?? e.url}: ${e.error}`));
  return `${lines.join('\n')}\n`;
}
