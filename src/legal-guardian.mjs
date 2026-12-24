// Professional legal guardian (rechtliche Betreuung): the court appoints, the law fixes the pay and
// for people without means the state pays. Month by month, because the pay arrives late.
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// Annex to section 8 VBVG since 1 January 2026, euro per case and month: first twelve months, later.
// Order: without means in a home, without means elsewhere, with means in a home, with means elsewhere.
export const PAY = {
  1: { first: [208, 247, 233, 325], later: [98, 144, 115, 192] },
  2: { first: [275, 324, 305, 427], later: [130, 190, 155, 250] },
};
// Average cases of the self-employed in the same order (ministry survey 2023/24, 6,576 answers).
const MIX = { first: [2.55, 3.63, 1.08, 0.72], later: [10.16, 15.24, 2.17, 1.45] };
const mean = (pay, mix) =>
  pay.reduce((sum, p, i) => sum + p * mix[i], 0) / mix.reduce((a, b) => a + b, 0);
export const casePay = (grade) => ({
  first: mean(PAY[grade].first, MIX.first),
  later: mean(PAY[grade].later, MIX.later),
});

export const SCENES = {
  base: {
    cases: [15, 24, 30], // at the end of each year; 29 is the median of those without staff
    taken_over: 0.25, // running cases of a colleague bring the lower pay at once
    hours: 4.1, // per case and month (ISG study for the ministry)
    course_eur: 6000,
    yearly_eur: 9000,
    paid_after_months: 2, // after the quarter has ended
  },
  stress: {
    cases: [8, 15, 20],
    taken_over: 0.5,
    hours: 4.92, // with the extra work since the 2023 reform (association survey)
    course_eur: 7000,
    yearly_eur: 11000,
    paid_after_months: 6, // courts have been this late, reported in Hesse in 2025
  },
};
// Registration comes first, then the authority proposes and the court appoints; assumed.
const MONTHS_TO_FIRST_CASE = 2;
const FIRST_YEAR_HOURS = 1.5; // new cases take longer; assumed
const ENDING_PER_YEAR = 4 / 35; // four of 35 cases end in a year (median of the survey)
const OTHER_START_EUR = 2000; // registration 200, certificates, computer, desk
const COURSE_HOURS = 270;

export function guardianCase(scene, grade = 1, rule = BUSINESS_RULE) {
  const s = SCENES[scene] ?? scene;
  const pay = casePay(grade);
  const months = s.cases.length * 12;
  const start = s.course_eur + OTHER_START_EUR;
  let fresh = []; // [cases, months held]
  let old = 0;
  let quarter = 0;
  const due = Array(months + 12).fill(0);
  const years = s.cases.map((cases, i) => ({ year: i + 1, cases, earned: 0, cash: 0, hours: 0 }));
  let money = -start;
  let lowest = money;
  let lowest_month = 0;
  for (let m = 0; m < months; m++) {
    const y = Math.floor(m / 12);
    const before = y ? s.cases[y - 1] : 0;
    const wait = y ? 0 : MONTHS_TO_FIRST_CASE;
    const goal = before + ((s.cases[y] - before) * Math.max(0, (m % 12) + 1 - wait)) / (12 - wait);
    const stay = 1 - ENDING_PER_YEAR / 12;
    fresh = fresh.map(([n, age]) => [n * stay, age + 1]);
    old = old * stay + fresh.filter(([, age]) => age >= 12).reduce((sum, [n]) => sum + n, 0);
    fresh = fresh.filter(([, age]) => age < 12);
    const added = Math.max(0, goal - old - fresh.reduce((sum, [n]) => sum + n, 0));
    old += added * s.taken_over;
    fresh.push([added * (1 - s.taken_over), 0]);
    const young = fresh.reduce((sum, [n]) => sum + n, 0);
    const earned = young * pay.first + old * pay.later;
    years[y].earned += earned;
    years[y].hours += s.hours * (young * FIRST_YEAR_HOURS + old);
    quarter += earned;
    if (m % 3 === 2) {
      due[m + 1 + s.paid_after_months] += quarter;
      quarter = 0;
    }
    const cash = due[m] - s.yearly_eur / 12;
    years[y].cash += cash;
    money += cash;
    if (money < lowest) [lowest, lowest_month] = [money, m + 1];
  }
  const open = due.slice(months).reduce((a, b) => a + b, 0) + quarter;
  const earned = years.reduce((sum, r) => sum + r.earned, 0);
  const work = years.reduce((sum, r) => sum + r.hours, 0);
  const hours = work + COURSE_HOURS;
  const profit = earned - s.yearly_eur * s.cases.length - start;
  const last = years.at(-1);
  const flows = [
    { t: 0, amount: -start - COURSE_HOURS * rule.hourly_rate_eur },
    ...years.map((r, i) => {
      const cash = r.cash + (i === years.length - 1 ? open : 0) - r.hours * rule.hourly_rate_eur;
      return { t: i + 1, amount: cash - Math.max(0, cash) * (rule.tax_pct / 100) };
    }),
  ];
  const irr = calculateIRR(flows);
  const euro = Math.round;
  return {
    start_eur: start,
    years: years.map((r) => ({
      year: r.year,
      cases: r.cases,
      earned_eur: euro(r.earned),
      before_tax_eur: euro(r.earned - s.yearly_eur),
      hours: euro(r.hours),
      hours_per_week: euro(r.hours / 46),
    })),
    // Without any money for living: that has to come from a job beside it at first.
    lowest_balance_eur: euro(lowest),
    lowest_month,
    profit_before_tax_eur: euro(profit),
    earned_per_hour_eur: euro((profit / hours) * 10) / 10,
    last_year_per_hour_eur: euro(((last.earned - s.yearly_eur) / last.hours) * 10) / 10,
    last_year_month_eur: euro((last.earned - s.yearly_eur) / 12),
    surplus_after_own_pay_eur: euro(flows.reduce((sum, f) => sum + f.amount, 0)),
    irr_after_own_pay_pct: irr == null ? null : euro(irr * 10) / 10,
  };
}

export function evaluateGuardian({ budget_eur = 20000, grade = 1 } = {}) {
  const base = guardianCase('base', grade);
  const stress = guardianCase('stress', grade);
  // Course paid, one year with half of the bad case, then stopped.
  const quit = guardianCase({ ...SCENES.stress, cases: [SCENES.stress.cases[0] / 2] }, grade);
  const problems = [];
  if ((base.irr_after_own_pay_pct ?? -1) < BUSINESS_RULE.base_irr_min_pct)
    problems.push('Im Plan bleibt nach bezahlter Eigenarbeit zu wenig.');
  if (stress.profit_before_tax_eur < BUSINESS_RULE.stress_profit_min_eur)
    problems.push('Im schlechten Fall geht Geld verloren.');
  if (-quit.profit_before_tax_eur > (budget_eur * BUSINESS_RULE.max_loss_share_of_budget_pct) / 100)
    problems.push(
      `Ein Abbruch nach dem ersten Jahr kostet mehr als ${BUSINESS_RULE.max_loss_share_of_budget_pct} % des Budgets.`,
    );
  if (-Math.min(base.lowest_balance_eur, stress.lowest_balance_eur) > budget_eur)
    problems.push('Das Geld reicht nicht bis zu den ersten Zahlungen.');
  return {
    title: 'Berufliche rechtliche Betreuung',
    grade,
    verdict: problems.length ? 'REJECT' : 'PASS',
    problems,
    base,
    stress,
    quit_after_first_year_eur: quit.profit_before_tax_eur,
  };
}

const eur = (n) => `${n.toLocaleString('de-DE', { useGrouping: 'always' })} €`;
export const GUARDIAN_SOURCES = [
  'https://www.berufsbetreuung.de/fileadmin/BdB_Homepage/Berufsbetreuung/Recht/VBVG_2026_BdB.pdf',
  'https://www.lexikon-betreuungsrecht.de/Betreuervergütung_2026',
  'https://www.bmjv.de/SharedDocs/Downloads/DE/Gesetzgebung/Evaluierung/Evaluierung_Betreuerverguetung.html',
  'https://landkreistag.de/images/Betreuungsbehordenstatistik%202025.pdf',
  'https://dserver.bundestag.de/btd/21/042/2104289.pdf',
  'https://betreuung-one.de/ratgeber/berufsbetreuer-werden',
];

export function guardianMarkdown(options) {
  const row = (grade) => {
    const r = evaluateGuardian({ ...options, grade });
    const month = (c) => c.years.map((y) => eur(Math.round(y.before_tax_eur / 12))).join(' / ');
    return {
      r,
      line: `| ${grade === 1 ? 'ohne Studium' : 'mit Studium'} | ${r.verdict === 'PASS' ? 'besteht' : 'abgelehnt'} | ${month(r.base)} | ${r.base.last_year_per_hour_eur} € | ${month(r.stress)} | ${r.stress.last_year_per_hour_eur} € | ${eur(Math.min(r.base.lowest_balance_eur, r.stress.lowest_balance_eur))} | ${eur(r.quit_after_first_year_eur)} |`,
    };
  };
  const rows = [row(1), row(2)];
  return [
    '# Berufliche rechtliche Betreuung',
    '',
    'Das Gericht bestellt die Betreuung, das Gesetz legt die Bezahlung fest, bei Mittellosen zahlt die Staatskasse. Gleiche Regel wie bei den Firmen oben.',
    '',
    '| Abschluss | Urteil | Plan: vor Steuer je Monat, Jahr 1 / 2 / 3 | je Stunde im 3. Jahr | Schlechter Fall je Monat | je Stunde | Tiefster Kontostand | Abbruch nach Jahr 1 |',
    '| --- | --- | --- | ---: | --- | ---: | ---: | ---: |',
    ...rows.map((x) => x.line),
    '',
    ...rows.flatMap(({ r }) =>
      r.problems.map((p) => `- ${r.grade === 1 ? 'Ohne' : 'Mit'} Studium: ${p}`),
    ),
    `- Fälle am Jahresende: Plan ${SCENES.base.cases.join(' / ')}, schlechter Fall ${SCENES.stress.cases.join(' / ')}. Diese Zahlen sind angenommen; das Amt vor Ort kann sie einschätzen.`,
    '- Vor Steuer heißt auch: vor Kranken-, Pflege- und Altersvorsorge. Lebensunterhalt ist nicht eingerechnet, das erste Geld kommt nach rund einem halben Jahr.',
    '- Voraussetzungen: 270 Stunden Sachkundelehrgang, Führungszeugnis, keine Einträge im Schuldnerverzeichnis, Haftpflicht für Vermögensschäden, Registrierung (200 €).',
    '- Mit Studium der Sozialen Arbeit oder zweitem juristischen Staatsexamen entfällt der Lehrgang; hier ist er trotzdem eingerechnet.',
    '- Unabhängige Prüfung ohne Studium: direkt selbständig nicht schlecht (55 %), aber nur wenn das Amt den Bedarf vorher bestätigt; höchstens 7.000 € bis zur Registrierung, 15.000 € insgesamt, dazu sechs Monate Lebensunterhalt. Aufhören, wenn neun Monate nach der Registrierung weniger als acht Fälle da sind.',
    '- Mit weniger Risiko: zuerst bei einem Betreuungsverein anstellen lassen und den Lehrgang dort machen.',
    `- Quellen: ${GUARDIAN_SOURCES.join(' , ')}`,
    '',
  ].join('\n');
}
