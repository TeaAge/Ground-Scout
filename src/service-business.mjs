// Small service firms a person can start with own labour: what is left after the own hours are
// paid, how many jobs are needed and how much is lost when customers stay away.
import { calculateIRR } from './investment-models.mjs';
import { REVIEWS, TAKEOVER_REVIEWS } from './business-reviews.mjs';
import { IDEAS } from './service-ideas.mjs';

export const BUSINESS_RULE = {
  base_irr_min_pct: 9,
  // In the bad case the money comes back; the own hours are then paid badly, which is reported.
  stress_profit_min_eur: 0,
  max_loss_share_of_budget_pct: 20,
  hourly_rate_eur: 25,
  tax_pct: 35,
};

// Prices are what private customers pay. Assumed values are marked in `assumed`; everything else
// comes from the linked price pages, read in December 2026.
export const SERVICES = {
  stone: {
    title: 'Pflaster und Terrassen reinigen, Fugen neu füllen',
    season: 'März bis Oktober',
    // Loose sand (about 4 kg/m²) and a second trip once the surface is dry.
    base: { price: 480, site_h: 6.5, around_h: 4, cost: 130, jobs: [15, 25, 35] },
    stress: { price: 300, site_h: 7, around_h: 3.5, cost: 75, jobs: [10, 15, 20] },
    equipment_eur: 2500,
    resale_eur: 1000,
    test: 'Hochdruckreiniger und Flächenreiniger am Wochenende im Baumarkt leihen (rund 60 €).',
    basis:
      '60 m² je Auftrag; 8 €/m² im Plan (unteres Ende für Reinigung mit Fugen), 5 €/m² im schlechten Fall (unteres Ende nur Reinigung, darum ohne Sand).',
    assumed: ['Stunden je Auftrag', 'Material und Fahrt', 'Zahl der Aufträge', 'Wiederverkauf'],
    rules: [
      'Ohne Chemie arbeiten; Regeln für das Schmutzwasser bei der Stadtentwässerung erfragen.',
      'Einordnung als Gebäudereinigung (zulassungsfrei) und das Füllen der Fugen mit der Handwerkskammer klären.',
      'Haftpflicht muss Schäden an der bearbeiteten Fläche einschließen.',
    ],
    sources: [
      'https://www.fassadenpur.de/steinreinigung-kosten/',
      'https://www.pflasterlux.de/ratgeber/steinreinigung-kosten-pro-m2-was-kostet-eine-professionelle-steinreinigung-wirklich',
      'https://www.steinrein.com/preisliste/',
      'https://toom.de/service/mietgeraeteservice/hochdruckreiniger-mieten/',
    ],
  },
  gutter: {
    title: 'Dachrinnen vom Boden aus absaugen, mit Kamerabild',
    season: 'Oktober bis Dezember, etwas im Frühjahr',
    base: { price: 150, site_h: 1.25, around_h: 1.5, cost: 25, jobs: [30, 60, 90] },
    stress: { price: 110, site_h: 1.5, around_h: 1.75, cost: 25, jobs: [15, 25, 35] },
    equipment_eur: 3000,
    resale_eur: 1200,
    test: 'Erste Aufträge vor dem Kauf des Saugsystems sammeln.',
    basis: 'Einfamilienhaus, üblich 100 bis 350 €; gerechnet wird am unteren Rand.',
    assumed: ['Stunden je Auftrag', 'Zahl der Aufträge', 'Wiederverkauf'],
    rules: ['Nicht aufs Dach steigen. Reparaturen gehören dem Dachdecker.'],
    sources: [
      'https://meister-job.de/dachrinnenreinigung/',
      'https://jeikner.de/skyvac-tradesman-dachrinnensauger-set',
    ],
  },
  stumps: {
    title: 'Baumstümpfe fräsen',
    season: 'ganzjährig außer bei Frost',
    base: { price: 160, site_h: 1.25, around_h: 2, cost: 45, jobs: [25, 45, 60] },
    stress: { price: 110, site_h: 1.5, around_h: 2.25, cost: 45, jobs: [12, 20, 25] },
    equipment_eur: 8000,
    resale_eur: 5000,
    test: 'Fräse für rund 100 € am Tag leihen.',
    basis: '2 €/cm und Anfahrt; im Fachforum berichten Betreiber von vollem Markt und Preiskampf.',
    assumed: ['Preis der gebrauchten Fräse', 'Stunden', 'Zahl der Aufträge', 'Wiederverkauf'],
    rules: ['Vor jedem Einsatz Leitungen im Boden klären.'],
    sources: [
      'http://www.wurzelmeister.de/Unser-Portfolio-Preise/',
      'https://www.hoppebaumdienst.de/forum/phpBB3/viewtopic.php?f=9&t=221',
    ],
  },
  solar_cleaning: {
    title: 'Solarmodule reinigen',
    season: 'März bis September',
    base: { price: 200, site_h: 2, around_h: 2, cost: 25, jobs: [20, 35, 50] },
    stress: { price: 130, site_h: 2.5, around_h: 2.25, cost: 25, jobs: [8, 14, 20] },
    equipment_eur: 3500,
    resale_eur: 1300,
    test: 'Erst Höfe und Hausbesitzer anfragen, dann kaufen.',
    basis: 'Mindestpauschale 100 bis 150 €, andere nennen 200 bis 500 €.',
    assumed: ['Stunden', 'Zahl der Aufträge', 'Wiederverkauf'],
    rules: ['Absturzsicherung; viele flach geneigte Dächer reinigt der Regen nicht, steile schon.'],
    sources: ['https://www.bps-facilities.de/ratgeber/solaranlage-reinigen-kosten/'],
  },
  stairs: {
    title: 'Treppenhäuser wöchentlich reinigen (je Haus und Monat)',
    season: 'ganzjährig, feste Verträge',
    base: { price: 110, site_h: 3.25, around_h: 1.75, cost: 12, jobs: [60, 140, 220] },
    stress: { price: 90, site_h: 3.5, around_h: 2, cost: 12, jobs: [24, 60, 100] },
    equipment_eur: 500,
    resale_eur: 100,
    test: 'Mit zwei Häusern in der Nachbarschaft anfangen.',
    basis: '80 bis 140 € im Monat für drei Stockwerke, wöchentlich.',
    assumed: ['Stunden und Fahrt', 'Zahl der Häuser'],
    rules: ['Mit Angestellten gilt der Mindestlohn der Gebäudereinigung.'],
    sources: ['https://mxm-dienstleistungen.de/blog/hausmeisterservice-kosten-2026/'],
  },
  no_parking: {
    title: 'Halteverbotszonen für Umzüge aufstellen',
    season: 'ganzjährig, Schwerpunkt Monatswechsel',
    base: { price: 100, site_h: 1, around_h: 1.5, cost: 45, jobs: [40, 90, 140] },
    stress: { price: 80, site_h: 1, around_h: 1.75, cost: 45, jobs: [20, 40, 60] },
    equipment_eur: 2000,
    resale_eur: 700,
    test: 'Schilder zuerst beim Händler mieten.',
    basis: 'Aufstellservice 60 bis 140 €; die Behördengebühr von 20 bis 50 € ist eingerechnet.',
    assumed: ['Stunden', 'Zahl der Aufträge', 'Wiederverkauf'],
    rules: ['Anordnung der Straßenbehörde und Schulung zur Verkehrssicherung nötig.'],
    sources: [
      'https://www.kommunalforum.de/ratgeber/halteverbotszone-beantragen-kommunen.php',
      'https://www.bussgeldkatalog.org/halteverbotszone/',
    ],
  },
  smoke_alarms: {
    title: 'Rauchwarnmelder in kleinen Mehrfamilienhäusern erneuern',
    season: 'ganzjährig; Beschlüsse der Gemeinschaften vor allem im ersten Halbjahr',
    // One job is a house of 8 flats with 32 alarms. Without VAT (small business), so the alarm
    // counts at its gross price; 25,000 EUR turnover a year is the ceiling of that rule.
    // around_h holds travel, second visits, paperwork and the offers that were lost.
    base: { price: 1600, site_h: 6, around_h: 8, cost: 890, jobs: [8, 14, 15] },
    stress: { price: 1344, site_h: 8, around_h: 12, cost: 930, jobs: [3, 6, 8] },
    equipment_eur: 1000,
    resale_eur: 200,
    added_fixed_eur: 400,
    test: 'Vor Lehrgang und Anmeldung zehn Verwaltungen und Beiräte fragen, welches Datum auf den Meldern steht, ob gemietet wird und was das letzte Angebot gekostet hat.',
    basis:
      '50 € je Melder im Plan, 42 € im schlechten Fall, mit Gerät, Montage und Protokoll. Veröffentlichte Festpreise liegen bei 53,55 bis 65,45 € brutto (München) und ab rund 48 € brutto (Kauf über zehn Jahre verteilt). Das Gerät kostet 24 € brutto.',
    assumed: ['Zahl der gewonnenen Häuser', 'Stunden je Haus', 'Stunden je gewonnenem Auftrag'],
    rules: [
      'Nur batteriebetriebene Melder ohne Anschluss an Stromnetz oder Zentrale. Nach Merkblättern der Kammern kein zulassungspflichtiges Handwerk; vorher bei der eigenen Kammer bestätigen lassen.',
      'Unabhängige Prüfung: mit Steinreinigung zusammen ein schlechtes Investment, allein nicht schlecht, aber nur mit höchstens 1.000 € Einsatz, rund 600 € Fixkosten im Jahr und erst nach schriftlichen Zusagen für drei Häuser.',
      'Kompetenznachweis nach DIN 14676 (Tageslehrgang) und Betriebshaftpflicht, die diese Tätigkeit nennt.',
      'Einbau ist Sache des Eigentümers, Austausch nach rund zehn Jahren nach Datum auf dem Gerät.',
    ],
    sources: [
      'https://kurzundklein.gmbh/rauchwarnmelder/',
      'https://www.enschotec.de/rauchmelder/',
      'https://www.elektromax24.de/ei-electronics-rauchwarnmelder-ei650i-0l177-bulk-10er-pack',
      'https://rundum-rauchmelder.de/preise/',
      'https://www.hwk-flensburg.de/_Resources/Persistent/c/7/6/6/c76630fccfb5419a3908208ad79db2c8127b332b/202510_Sicherheitstechnik.pdf',
    ],
  },
  small_communities: {
    title: 'Hausverwaltung für kleine Eigentümergemeinschaften, nebenbei gestartet',
    season: 'ganzjährig; Abrechnungen und Versammlungen vor allem im ersten Halbjahr',
    // 8 flats per house. 33 h per house and 3 h per flat a year (IVD/CRES example) make 57 h; a
    // beginner is given 40 % more in the plan and 75 % more in the bad case. After an independent
    // review: nothing is earned before the second year because managers change on 1 January,
    // software grows with each house, and eight houses are the most that fit beside a job.
    base: { price: 3170, site_h: 80, around_h: 0, cost: 340, jobs: [0, 2, 4, 6, 8] },
    stress: { price: 2495, site_h: 100, around_h: 0, cost: 340, jobs: [0, 1, 2, 4, 5] },
    net_prices: true,
    onboarding_h: 40,
    start_eur: 2650,
    fixed_eur: 3200,
    equipment_eur: 700,
    resale_eur: 100,
    // Course, exam, permit, website, one year of insurance and paid enquiries; software is only
    // booked with the first house.
    quit_loss_eur: 3150,
    test: 'Vor dem Kurs bei fünf kleinen Gemeinschaften und einem Vermittlungsportal nach Bedarf im eigenen Ort fragen. Software erst mit dem ersten Vertrag buchen.',
    basis:
      '33 € je Wohnung und Monat im Plan (Verbandsmittel für kleine Gemeinschaften: 35,84 €), 26 € im schlechten Fall (Durchschnitt aller Größen auf einem Vermittlungsportal). Eine zum Verkauf stehende Verwaltung mit 39 kleinen Gemeinschaften nennt rund 2.800 € Jahresumsatz je Haus mit im Schnitt 5,7 Wohnungen.',
    assumed: [
      'Zahl der gewonnenen Häuser',
      'Aufschlag auf die Stunden der Studie',
      'Einarbeitung von 40 Stunden je neuem Haus',
    ],
    rules: [
      'Erlaubnis nach § 34c GewO, Haftpflicht über 500.000 € je Schaden und 20 Stunden Weiterbildung in drei Jahren.',
      'IHK-Prüfung zum zertifizierten Verwalter, sonst ist die Bestellung anfechtbar.',
      'Geld der Gemeinschaften liegt nur auf deren eigenen Konten.',
      'Als Vollzeitstart ungeeignet: Der Bestand trägt erfahrungsgemäß erst nach zwei bis drei Jahren einen Teil des Lebensunterhalts.',
    ],
    sources: [
      'https://ivd.net/wp-content/uploads/2023/08/2022-11-10_Kurzfassung_Verwalterentgeltstudie.pdf',
      'https://vdiv.de/presse/details/vdiv-branchenbarometer-2026-immobilienverwaltungen-zunehmend-ueberlastet-trennung-von-unrentablen-eigentuemergemeinschaften-unvermeidlich',
      'https://www.hausverwalter-angebote.de/blog/hausverwaltung-gruenden/',
      'https://www.nexxt-change.org/suche/verkaufsangebote/786036',
    ],
  },
  ...IDEAS,
};

// Costs any of these firms has: first website, flyers and registration, then insurance, adverts,
// bookkeeping and repairs every year.
export const START_EUR = 1500;
export const FIXED_EUR = 1900;
// Section 19 UStG: VAT is due once the year before brought more than this. Private customers pay the
// same price, so it comes out of the margin; the tax in purchases is refunded.
export const VAT_FREE_TURNOVER_EUR = 25000;
// Lost quotes, adverts, bookkeeping and care of the gear. An independent review found these hours
// missing; they are an estimate.
export const OFFICE_HOURS = 125;

const fixedCost = (parts) => SERVICES[parts[0].service].fixed_eur ?? FIXED_EUR;
const startCost = (parts) => SERVICES[parts[0].service].start_eur ?? START_EUR;

export function businessCase(parts, scene, rule = BUSINESS_RULE) {
  const years = SERVICES[parts[0].service][scene].jobs.length;
  const flows = [{ t: 0, amount: 0 }];
  const cashflows = [{ t: 0, amount: 0 }];
  let hours = 0;
  let revenue = 0;
  let depreciation = 0;
  let last_income = 0;
  const rows = [];
  for (let y = 0; y < years; y++) {
    const vat = last_income > VAT_FREE_TURNOVER_EUR ? 1.19 : 1;
    let cash = -fixedCost(parts);
    let h = OFFICE_HOURS;
    let income = 0;
    let bought = y === 0 ? startCost(parts) : 0;
    for (const { service, from = 0, share = 1 } of parts) {
      const s = SERVICES[service][scene];
      if (y < from) continue;
      const jobs = Math.round(s.jobs[y - from] * share);
      if (y === from) bought += SERVICES[service].equipment_eur;
      const wages = s.wages ?? 0;
      const taxed = (s.price - s.cost + wages) / (SERVICES[service].net_prices ? 1 : vat);
      cash += jobs * (taxed - wages);
      // Insurance and adverts for a service that is added to another one.
      if (service !== parts[0].service) cash -= SERVICES[service].added_fixed_eur ?? 0;
      income += jobs * s.price;
      h += jobs * (s.site_h + s.around_h);
      const before = y > from ? Math.round(s.jobs[y - from - 1] * share) : 0;
      h += Math.max(0, jobs - before) * (SERVICES[service].onboarding_h ?? 0);
    }
    flows[y].amount -= bought;
    cashflows[y].amount -= bought;
    const resale =
      y === years - 1 ? parts.reduce((sum, p) => sum + SERVICES[p.service].resale_eur, 0) : 0;
    depreciation += bought - resale;
    last_income = income;
    const labour = h * rule.hourly_rate_eur;
    rows.push({
      year: y + 1,
      revenue_eur: Math.round(income),
      hours: Math.round(h),
      cash_eur: Math.round(cash),
    });
    const tax = Math.max(0, cash - bought + resale) * (rule.tax_pct / 100);
    // The owner's pay is taxed with the wage, so only the surplus above it carries tax here.
    const surplus = cash - bought + resale - labour;
    const surplus_tax = Math.max(0, surplus) * (rule.tax_pct / 100);
    flows.push({ t: y + 1, amount: cash + resale - labour - surplus_tax });
    cashflows.push({ t: y + 1, amount: cash + resale - tax });
    hours += h;
    revenue += income;
  }
  const profit = rows.reduce((sum, r) => sum + r.cash_eur, 0) - depreciation;
  const after_pay = flows.reduce((sum, f) => sum + f.amount, 0);
  const irr = calculateIRR(flows);
  return {
    years: rows,
    revenue_eur: Math.round(revenue),
    hours: Math.round(hours),
    profit_before_tax_eur: Math.round(profit),
    profit_after_tax_eur: Math.round(cashflows.reduce((sum, f) => sum + f.amount, 0)),
    earned_per_hour_eur: Math.round((profit / hours) * 10) / 10,
    surplus_after_own_pay_eur: Math.round(after_pay),
    irr_after_own_pay_pct: irr == null ? null : Math.round(irr * 10) / 10,
  };
}

export function evaluateBusiness(parts, { budget_eur = 20000 } = {}) {
  const base = businessCase(parts, 'base');
  const stress = businessCase(parts, 'stress');
  const first = SERVICES[parts[0].service];
  // Stopped after a first season with half of the bad case: gear is sold, the rest is gone.
  const few = Math.round(first.stress.jobs[0] / 2);
  const start = startCost(parts);
  const fixed = fixedCost(parts);
  const capital = start + first.equipment_eur;
  const all = start + parts.reduce((sum, p) => sum + SERVICES[p.service].equipment_eur, 0);
  const quit =
    first.quit_loss_eur != null
      ? -first.quit_loss_eur
      : Math.round(
          few * (first.stress.price - first.stress.cost) + first.resale_eur - capital - fixed,
        );
  const margin = first.base.price - first.base.cost;
  const pay = (first.base.site_h + first.base.around_h) * BUSINESS_RULE.hourly_rate_eur;
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? 0) >= BUSINESS_RULE.base_irr_min_pct &&
    -quit <= (budget_eur * BUSINESS_RULE.max_loss_share_of_budget_pct) / 100 &&
    all <= budget_eur;
  return {
    title: parts.map((p) => SERVICES[p.service].title).join(' + '),
    verdict: !ok
      ? 'REJECT'
      : stress.profit_before_tax_eur >= BUSINESS_RULE.stress_profit_min_eur
        ? 'PASS'
        : 'MARGINAL',
    capital_eur: all,
    first_step_eur: capital,
    base,
    stress,
    quit_after_first_season_eur: quit,
    quit_jobs: few,
    jobs_to_cover_costs: Math.ceil(fixed / margin),
    jobs_to_cover_own_pay:
      margin > pay
        ? Math.ceil((fixed + OFFICE_HOURS * BUSINESS_RULE.hourly_rate_eur) / (margin - pay))
        : null,
  };
}

export const COMBINATIONS = [
  ...Object.keys(SERVICES).map((service) => [{ service }]),
  // The second service is offered to the first customers, so gear is bought a year later.
  [{ service: 'stone' }, { service: 'gutter', from: 1, share: 0.5 }],
  // Same customers (owners and managers of small houses), but work for the winter.
  [{ service: 'stone' }, { service: 'smoke_alarms', from: 1, share: 0.5 }],
];

export function rankBusinesses(options) {
  const order = { PASS: 0, MARGINAL: 1, REJECT: 2 };
  return COMBINATIONS.map((parts) => ({ parts, ...evaluateBusiness(parts, options) })).sort(
    (a, b) =>
      order[a.verdict] - order[b.verdict] ||
      b.stress.profit_before_tax_eur - a.stress.profit_before_tax_eur,
  );
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

export function businessMarkdown(list) {
  const lines = [
    '# Kleine Firmen mit Eigenarbeit',
    '',
    `Regel: Im Plan bleibt nach ${BUSINESS_RULE.hourly_rate_eur} € Lohn je eigener Stunde eine Rendite von mindestens ${BUSINESS_RULE.base_irr_min_pct} % im Jahr, im schlechten Fall geht über den Zeitraum kein Geld verloren, und ein Abbruch nach der ersten Saison kostet höchstens ${BUSINESS_RULE.max_loss_share_of_budget_pct} % des Budgets. Zeitraum drei Jahre, bei der Hausverwaltung fünf; alle Beträge vor der eigenen Kranken- und Rentenversicherung; Gerät danach verkauft.`,
    '',
    '| Urteil | Firma | Startgeld (gesamt) | Plan: Gewinn vor Steuer | Verdienst je Stunde | Schlechter Fall | je Stunde | Abbruch nach Saison 1 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...list.map(
      (x) =>
        `| ${LABEL[x.verdict]} | ${x.title} | ${eur(x.first_step_eur)} (${eur(x.capital_eur)}) | ${eur(x.base.profit_before_tax_eur)} | ${x.base.earned_per_hour_eur} € | ${eur(x.stress.profit_before_tax_eur)} | ${x.stress.earned_per_hour_eur} € | ${eur(x.quit_after_first_season_eur)} |`,
    ),
  ];
  const reviewed = list
    .filter((x) => x.parts.length === 1 && REVIEWS[x.parts[0].service])
    .map((x) => ({ ...x, review: REVIEWS[x.parts[0].service] }))
    .sort(
      (a, b) =>
        b.review.ok - a.review.ok ||
        (a.review.ok ? 1 : -1) * (b.review.confidence_pct - a.review.confidence_pct),
    );
  lines.push(
    '',
    '## Urteile unabhängiger Prüfer (Dezember 2026)',
    '',
    'Die Prüfer sollten jede Idee widerlegen. „Nicht schlecht“ heißt: vertretbar, wenn die Bedingung vor der ersten größeren Ausgabe erfüllt ist. Es ist milder als die Regel oben, denn die verlangt 25 € je Stunde und Rendite.',
    '',
    '| Urteil | Firma | Sicherheit | Verdienst je Stunde laut Prüfer | Höchstens einsetzen | Hauptrisiko |',
    '| --- | --- | ---: | --- | ---: | --- |',
    ...reviewed.map(
      ({ title, review: v }) =>
        `| ${v.ok ? 'nicht schlecht' : 'schlecht'} | ${title} | ${v.confidence_pct} % | ${v.per_hour} | ${eur(v.max_eur)} | ${v.risk} |`,
    ),
  );
  lines.push(
    '',
    'Geprüfte Übernahmen:',
    ...TAKEOVER_REVIEWS.map(
      (v) =>
        `- ${v.title}: ${v.verdict} (${v.confidence}); Verdienst je Stunde ${v.per_hour}; ${v.max}.`,
    ),
  );
  const passed = list.filter((r) => r.verdict !== 'REJECT');
  if (!passed.length)
    lines.push(
      '',
      'Keine Idee erfüllt die Regel. Einzelheiten zu denen, die die Prüfer überstanden:',
    );
  const shown = passed.length ? passed : reviewed.filter((x) => x.review.ok);
  for (const x of shown) {
    lines.push('', `## ${x.title}`, '');
    lines.push(
      `- Aufträge im Plan: ${x.parts.map((p) => `${SERVICES[p.service].title}: ${SERVICES[p.service].base.jobs.map((n) => Math.round(n * (p.share ?? 1))).join(' / ')} je Jahr${p.from ? ` ab Jahr ${p.from + 1}` : ''}`).join('; ')}.`,
      `- Umsatz und Stunden: ${x.base.years.map((y) => `Jahr ${y.year} ${eur(y.revenue_eur)} bei ${y.hours} h`).join(', ')}.`,
      `- Ab ${x.jobs_to_cover_costs} Aufträgen im Jahr sind die festen Kosten gedeckt${x.jobs_to_cover_own_pay ? `, ab ${x.jobs_to_cover_own_pay} auch die eigene Arbeitszeit` : ''}.`,
      `- Nach bezahlter Eigenarbeit bleiben im Plan ${eur(x.base.surplus_after_own_pay_eur)} nach Steuern, im schlechten Fall ${eur(x.stress.surplus_after_own_pay_eur)}.`,
    );
    const when = x.parts.length === 1 && REVIEWS[x.parts[0].service]?.when;
    if (when) lines.push(`- Bedingung der Prüfer: ${when}.`);
    for (const p of x.parts) {
      const s = SERVICES[p.service];
      lines.push(
        `- ${s.title}: ${s.basis} Saison: ${s.season}. Test: ${s.test} Angenommen, nicht belegt: ${s.assumed.join(', ')}.`,
        ...s.rules.map((r) => `  - ${r}`),
        `  - Quellen: ${s.sources.join(' , ')}`,
      );
    }
  }
  lines.push(
    '',
    '## Bevor Geld ausgegeben wird',
    '',
    '- [ ] Fünf Anbieter in der Umgebung nach Preis und Wartezeit und fünf mögliche Kunden nach Bedarf fragen.',
    '- [ ] Erst fünf bezahlte Aufträge oder feste Zusagen zu mindestens dem Preis im schlechten Fall, Gerät so lange leihen, Stunden mitschreiben.',
    '- [ ] Zusage der Haftpflicht und Auskunft der zuständigen Kammer und Behörde schriftlich.',
    '- [ ] Kommen sie in der vorher gesetzten Frist nicht zusammen: nicht kaufen.',
    '',
    '- Szenariorechnung mit Annahmen, keine Anlage- oder Steuerberatung. Der Gewinn entsteht vor allem durch eigene Arbeit.',
  );
  return `${lines.join('\n')}\n`;
}
