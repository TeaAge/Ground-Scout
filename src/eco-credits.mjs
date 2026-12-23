// Eco credits in Mecklenburg-Vorpommern: poor arable land becomes a permanent meadow, the state
// recognises credits (KFÄ, in m²), builders buy them, the land stays with the owner. How fast
// credits sell is not guessed but counted in the official public register.
import { parcelsURL, centre, readParcels, toUTM, zoneOf } from './cadastre.mjs';
import { validate } from './finance.mjs';
import { calculateIRR, DECISION_RULE } from './investment-models.mjs';
import { fetchPublic } from './network.mjs';
import { findTenders } from './state-tenders.mjs';

// Not the phone numbers and addresses. The name only serves to count how many accounts one operator
// has, and is dropped in readRegister.
const FIELDS = 'kontakt,oek_reg_nr,zielbereich,status,genehmigung,fae_gesamt,fae_verfuegbar';
export const REGISTER = `https://www.kompensationsflaechen-mv.de/geoserver/wfs?${new URLSearchParams(
  {
    service: 'WFS',
    version: '1.1.0',
    request: 'GetFeature',
    typeName: 'oekokonten:oekokonten_fv',
    outputFormat: 'application/json',
    propertyName: FIELDS,
  },
)}`;

const YEAR = 365.25 * 86400000;
// The register has one entry per piece of land; an account counts once.
export function readRegister(json, today = new Date()) {
  const accounts = new Map();
  for (const { properties: p } of JSON.parse(json).features ?? []) {
    const id = p.oek_reg_nr?.trim();
    if (!id || !(p.fae_gesamt > 0) || p.status !== 'anerkannt' || !p.genehmigung) continue;
    const left = Math.min(p.fae_gesamt, Math.max(0, p.fae_verfuegbar ?? 0));
    accounts.set(id, {
      id,
      operator: p.kontakt?.toLowerCase().replace(/\s+/g, '') || id,
      total: p.fae_gesamt,
      sold: p.fae_gesamt - left,
      years: (today - new Date(p.genehmigung)) / YEAR,
    });
  }
  const list = [...accounts.values()];
  const owned = Map.groupBy(list, (a) => a.operator);
  return list.map(({ operator, ...a }) => ({
    ...a,
    operator_accounts: owned.get(operator).length,
  }));
}

const quantile = (list, share) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(share * (sorted.length - 1))] : null;
};
// Credits sold per year by accounts of similar size. Accounts emptied long ago would look slow,
// accounts of the last two years had no chance to sell yet, so both are left out. Agencies with many
// accounts sell faster than a newcomer can, so they do not count either.
const SMALL_OPERATOR = 4;
export function saleSpeed(accounts, credits) {
  const alike = accounts.filter(
    (a) =>
      a.operator_accounts <= SMALL_OPERATOR &&
      a.total >= credits * 0.4 &&
      a.total <= credits * 2.5 &&
      a.years >= 2 &&
      a.years <= 10,
  );
  const speeds = alike.map((a) => a.sold / a.years);
  const recent = alike.filter((a) => a.years < 4);
  return {
    accounts: alike.length,
    weak: Math.round(quantile(speeds, 0.25) ?? 0),
    median: Math.round(quantile(speeds, 0.5) ?? 0),
    unsold_pct: alike.length
      ? Math.round((alike.filter((a) => !a.sold).length / alike.length) * 100)
      : null,
    recent: recent.length,
    recent_unsold_pct: recent.length
      ? Math.round((recent.filter((a) => !a.sold).length / recent.length) * 100)
      : null,
  };
}

// HzE 2018, measure 2.33: arable land to fallow with optional mowing. Factor 2 per m², from
// 2,000 m², only on poor soil, and the only one on open land without a prepaid care fund.
export const MEASURE = { factor: 2, min_m2: 2000, max_soil_points: 27 };

const inside = ([x, y], ring) => {
  let hit = false;
  for (let i = 1; i < ring.length; i++) {
    const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
};
const distance = ([x, y], ring) => {
  if (inside([x, y], ring)) return 0;
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = length
      ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length))
      : 0;
    best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
  }
  return best;
};
const LOUD = /Wohnbau|Gebäude- und Freifläche|Industrie|Gewerbe|Abfall|Sport|Freizeit|Bahnverkehr/;
// HzE 2018, 4.6 and annex 5: near roads and buildings a square metre counts less.
export function disturbance(own, around) {
  const rings = (pattern) =>
    around
      .filter((p) => !own.some((o) => o.number === p.number && o.section === p.section))
      .filter((p) => p.uses.some((u) => pattern.test(u.use)))
      .flatMap((p) => p.rings);
  const road = rings(/^Stra(?:ß|ss)enverkehr/);
  const loud = rings(LOUD);
  let points = 0;
  let sum = 0;
  for (const ring of own.flatMap((p) => p.rings)) {
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    const step = Math.max(3, (Math.max(...xs) - Math.min(...xs)) / 60);
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step)
      for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
        if (!inside([x, y], ring)) continue;
        const near = (list) => Math.min(Infinity, ...list.map((r) => distance([x, y], r)));
        const l = near(loud);
        points++;
        sum += l < 50 || near(road) < 50 ? 0.5 : l < 200 ? 0.85 : 1;
      }
  }
  return points ? Math.round((sum / points) * 100) / 100 : null;
}

const range = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
});
export const CREDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['price_eur', 'credits', 'median_year', 'weak_year'],
  properties: {
    price_eur: range(0, 1000000),
    credits: range(100, 5000000),
    // Counted in the register, see saleSpeed.
    median_year: range(0, 1000000),
    weak_year: range(0, 1000000),
    // Offers ask 2.25 to 4.50 € gross; closed sales of small private sellers are not published.
    base_eur_credit: range(0.1, 10, 1.6),
    stress_eur_credit: range(0.1, 10, 1),
    // Plan, application, notary, easement, fees.
    approval_eur: range(0, 100000, 6700),
    months_to_approval: range(6, 120, 21),
    // Share of the income that stays with the buyer of the land, or with a developer who works on
    // someone else's land and owes the owner the rest.
    income_share_pct: range(5, 100, 100),
    setup_eur: range(0, 50000, 0),
    hours: range(0, 1000, 60),
    hours_year: range(0, 500, 0),
    hourly_rate_eur: range(0, 100, 25),
    yearly_eur: range(0, 5000, 100),
    // The meadow stays burdened for good.
    rest_value_eur_m2: range(0, 10, 0.13),
    area_m2: range(1000, 1000000, 10000),
    selling_years: range(1, 30, 12),
    income_tax_percent: range(0, 50, 35),
    budget_eur: range(1000, 500000, 30000),
  },
};

function creditCase(o, { speed, eur }) {
  // Tax on the purchase, notary, permit.
  const buy =
    (o.price_eur ? o.price_eur * 1.06 + Math.max(500, o.price_eur * 0.02) : 0) + o.setup_eur;
  const labour = o.hours * o.hourly_rate_eur;
  const tax = o.income_tax_percent / 100;
  const start = o.months_to_approval / 12;
  const flows = [
    { t: 0, amount: -buy },
    { t: start / 2, amount: -o.approval_eur - labour },
  ];
  // Taxed every year, once the costs of the application are used up.
  let loss = o.approval_eur + o.setup_eur;
  let left = o.credits;
  let year = 0;
  while (left > 0 && year < o.selling_years) {
    const sold = Math.min(left, speed);
    left -= sold;
    year++;
    const cash = (sold * eur * o.income_share_pct) / 100 - o.yearly_eur;
    const taxed = Math.max(0, cash - loss);
    loss = Math.max(0, loss - cash);
    const amount = cash - taxed * tax - o.hours_year * o.hourly_rate_eur;
    flows.push({ t: start + year, amount });
  }
  if (o.price_eur) flows.push({ t: start + year, amount: o.rest_value_eur_m2 * o.area_m2 });
  return {
    capital_eur: Math.round(buy + o.approval_eur),
    sold_pct: Math.round((1 - left / o.credits) * 100),
    years: Math.round((start + year) * 10) / 10,
    profit_after_labour_eur: Math.round(flows.reduce((sum, f) => sum + f.amount, 0)),
    irr_after_labour_pct: calculateIRR(flows),
  };
}

export function evaluateCredits(input) {
  const o = validate(CREDIT_SCHEMA, input);
  const at = (price_eur) => ({
    base: creditCase({ ...o, price_eur }, { speed: o.median_year, eur: o.base_eur_credit }),
    stress: creditCase({ ...o, price_eur }, { speed: o.weak_year, eur: o.stress_eur_credit }),
  });
  const passes = ({ base, stress }) =>
    (base.irr_after_labour_pct ?? -100) >= DECISION_RULE.base_irr_min_pct &&
    (stress.irr_after_labour_pct ?? -100) >= DECISION_RULE.stress_irr_min_pct &&
    base.capital_eur <= o.budget_eur;
  const now = at(o.price_eur);
  // Nothing sells: the account may be deleted before the first booking, the field is sold again
  // for a quarter less, and plan and labour are lost.
  const spent = now.base.capital_eur + o.hours * o.hourly_rate_eur;
  let max = null;
  for (let p = o.price_eur ? Math.floor(o.budget_eur / 100) * 100 : 0; p >= 500; p -= 100)
    if (passes(at(p))) {
      max = p;
      break;
    }
  return {
    model: 'eco_credits',
    verdict: passes(now) ? 'PASS' : 'REJECT',
    ...now,
    severe: { profit_after_labour_eur: Math.round(o.price_eur * 0.75 - spent) },
    max_purchase_price_eur: max,
    assumptions: o,
  };
}

// A small firm without land: it finds owners of poor fields, plans and applies at its own cost and
// gets a share of what the credits bring. One project per size, all with the counted sale speeds.
export const DEVELOPER = {
  price_eur: 0,
  income_share_pct: 40,
  // Contract drafted by a lawyer, letters, travel; spent before an owner signs.
  setup_eur: 2600,
  approval_eur: 6500,
  months_to_approval: 24,
  // Finding the owner takes about as long as the application itself.
  hours: 140,
  hours_year: 12,
};
export function developerProjects(
  accounts,
  { budget_eur = 30000, hectares = [3, 5, 8, 12, 20] } = {},
) {
  return hectares.map((ha) => {
    const credits = Math.round(ha * 10000 * MEASURE.factor * 0.9);
    const speed = saleSpeed(accounts, credits);
    const model = evaluateCredits({
      ...DEVELOPER,
      credits,
      area_m2: ha * 10000,
      median_year: speed.median,
      weak_year: speed.weak,
      budget_eur,
    });
    return { hectares: ha, credits, speed, model };
  });
}

export async function findCredits({
  budget_eur = 30000,
  fetcher = fetchPublic,
  pauseMs = 900,
  tenders = null,
} = {}) {
  const errors = [];
  const accounts = readRegister((await fetcher(REGISTER, { timeout_ms: 90000 })).text);
  if (accounts.length < 50) throw new Error('Das Ökokontoverzeichnis war nicht lesbar.');
  const offers = tenders ?? (await findTenders({ budget_eur, fetcher, pauseMs }));
  const arable = offers.tenders.filter((t) => t.state === 'mv' && t.kind === 'arable');
  const fields = [];
  for (const t of arable) {
    const area = t.arable_m2 ?? t.area_m2;
    const usable =
      area >= MEASURE.min_m2 && (t.soil_points == null || t.soil_points <= MEASURE.max_soil_points);
    if (!usable) continue;
    let factor = null;
    if (t.point)
      try {
        const spot = toUTM(t.point, zoneOf('mv'));
        const half = Math.ceil(Math.sqrt(t.area_m2)) + 300;
        const around = readParcels(
          (await fetcher(parcelsURL('mv', spot, half), { timeout_ms: 45000 })).text,
        );
        const own = around.filter(
          (p) =>
            t.parcels.includes(p.number) &&
            Math.abs(p.area_m2 - t.area_m2) <= Math.max(5, t.area_m2 * 0.01),
        );
        if (own.length === 1 && centre(own)) factor = disturbance(own, around);
      } catch (e) {
        errors.push({ url: t.url, error: `Umgebung: ${String(e.message || e)}` });
      }
    const credits = Math.round(area * MEASURE.factor * (factor ?? 0.85));
    const speed = saleSpeed(accounts, credits);
    const plan = {
      price_eur: 1000,
      credits,
      area_m2: area,
      median_year: speed.median,
      weak_year: speed.weak,
      budget_eur,
    };
    const max = evaluateCredits(plan).max_purchase_price_eur;
    fields.push({
      ...t,
      disturbance: factor,
      credits,
      speed,
      model: max ? evaluateCredits({ ...plan, price_eur: max }) : null,
    });
  }
  fields.sort(
    (a, b) => (b.model?.max_purchase_price_eur ?? 0) - (a.model?.max_purchase_price_eur ?? 0),
  );
  return {
    accounts: accounts.length,
    checked: arable.length,
    fields,
    projects: developerProjects(accounts, { budget_eur }),
    errors,
  };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const pct = (n) => (n == null ? '–' : `${String(Math.round(n * 10) / 10).replace('.', ',')} %`);
export function creditsMarkdown({ accounts, checked, fields, projects = [], errors }) {
  const lines = [
    '# Ökokonten auf magerem Acker (Mecklenburg-Vorpommern)',
    '',
    `${accounts} anerkannte Konten im amtlichen Verzeichnis ausgewertet, ${checked} Äcker aus offenen BVVG-Ausschreibungen geprüft. Geeignet für Maßnahme 2.33 (Acker wird Brache mit freiwilliger Mahd, Wert 2, ohne Pflegefonds) sind Flächen ab 2.000 m² mit höchstens ${MEASURE.max_soil_points} Bodenpunkten. Das Höchstgebot hält die Entscheidungsregel ein; es sagt nicht, ob es für den Zuschlag reicht.`,
    '',
  ];
  if (!fields.length) lines.push('Derzeit keine passende Fläche.', '');
  else
    lines.push(
      '| Fläche | Größe | Bodenpunkte | Lagefaktor | Punkte | Verkauf je Jahr: Mitte / schwach | Junge Konten ohne Verkauf | Richtwert | Höchstgebot | Plan | Schlecht | Hart | Frist |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
      ...fields.map((f) =>
        [
          '',
          `[${f.title.replace(/[|[\]]/g, '')}](${f.url})`,
          `${f.area_m2.toLocaleString('de-DE')} m²`,
          f.soil_points ?? 'nachfragen',
          f.disturbance == null ? 'ungeprüft' : String(f.disturbance).replace('.', ','),
          f.credits.toLocaleString('de-DE'),
          `${f.speed.median.toLocaleString('de-DE')} / ${f.speed.weak.toLocaleString('de-DE')}`,
          `${pct(f.speed.recent_unsold_pct)} von ${f.speed.recent}`,
          f.land_value ? `${String(f.land_value.eur_m2).replace('.', ',')} €/m²` : 'von Hand',
          eur(f.model?.max_purchase_price_eur),
          `${eur(f.model?.base.profit_after_labour_eur)}, ${pct(f.model?.base.irr_after_labour_pct)}`,
          `${eur(f.model?.stress.profit_after_labour_eur)}, ${pct(f.model?.stress.irr_after_labour_pct)}`,
          eur(f.model?.severe.profit_after_labour_eur),
          f.ends ?? '–',
          '',
        ]
          .join(' | ')
          .trim(),
      ),
      '',
    );
  lines.push(
    'Vor einem Kaufvertrag:',
    '',
    '- [ ] Untere Naturschutzbehörde schriftlich fragen, ob sie diese Fläche für 2.33 anerkennt und mit welchem Lagefaktor.',
    '- [ ] Zwei Käufer oder Vermittler nach echten Preisen und Mengen für so kleine Konten fragen.',
    '- [ ] Bodenschätzung, Schutzgebiete, Altlasten, Pachtende und Zufahrt prüfen.',
    '- [ ] Ab 2 ha Genehmigung nach Grundstückverkehrsgesetz; Landwirte können vorgehen.',
  );
  if (projects.length)
    lines.push(
      '',
      '## Als Firma: Ökokonten auf fremdem Land',
      '',
      `Die Firma kauft nichts. Sie plant und beantragt auf eigene Kosten und behält ${DEVELOPER.income_share_pct} % des Erlöses, der Rest geht an den Eigentümer. Jede Stunde ist mit ${CREDIT_SCHEMA.properties.hourly_rate_eur.default} € bezahlt. Verkaufstempo gezählt bei Betreibern mit höchstens ${SMALL_OPERATOR} Konten; Preis je Punkt ${String(CREDIT_SCHEMA.properties.base_eur_credit.default).replace('.', ',')} € im Plan und 1 € im schlechten Fall sind Annahmen unter den Angebotspreisen.`,
      '',
      '| Fläche | Punkte | Verkauf je Jahr: Mitte / schwach | Vergleichskonten | Einsatz | Plan | Schlecht | Nichts verkauft | Urteil |',
      '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
      ...projects.map(
        ({ hectares, credits, speed, model }) =>
          `| ${hectares} ha | ${credits.toLocaleString('de-DE')} | ${speed.median.toLocaleString('de-DE')} / ${speed.weak.toLocaleString('de-DE')} | ${speed.accounts}, davon ${speed.unsold_pct} % ohne Verkauf | ${eur(model.base.capital_eur)} | ${eur(model.base.profit_after_labour_eur)}, ${pct(model.base.irr_after_labour_pct)} | ${eur(model.stress.profit_after_labour_eur)}, ${pct(model.stress.irr_after_labour_pct)} | ${eur(model.severe.profit_after_labour_eur)} | ${model.verdict === 'PASS' ? 'besteht rechnerisch' : 'abgelehnt'} |`,
      ),
      '',
      'Nicht enthalten ist die Chance, dass gar kein Eigentümer unterschreibt; ein Prüfer schätzte ein Zustandekommen auf 15 %. Preise netto, dazu kommen bis zur Kleinunternehmergrenze keine und danach 19 % Umsatzsteuer.',
      '',
      '- [ ] Stufe 1, nur Zeit: Naturschutzbehörde bestätigt Maßnahme, Lagefaktor und dass kein Pflegefonds nötig ist; zwei Käufer nennen Menge und Nettopreis im selben Naturraum.',
      '- [ ] Stufe 2, vor der Unterschrift höchstens 1.000 €: Eigentümer mit mindestens 8 ha, Pächter stimmt zu, Vertrag regelt Exklusivität, Kostenersatz, Umsatzsteuer und Haftung.',
      '- [ ] Stufe 3, höchstens 6.500 €: erst mit schriftlicher Zusage eines Käufers.',
    );
  if (errors.length)
    lines.push('', '## Fehler', '', ...errors.map((e) => `- ${e.url}: ${e.error}`));
  return `${lines.join('\n')}\n`;
}
