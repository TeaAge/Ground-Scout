// Account of a market run: what each source brought and at which stage entries were left out,
// so that nothing is lost in silence.
import { noPhone } from './town-pages.mjs';

export const STAGES = ['art', 'haus', 'termin', 'doppel', 'preis'];
export const EXAMPLES = 20;

export function account() {
  const rows = [];
  const drop = (source, stage, o, reason) => rows.push({ source, stage, o, reason: reason ?? '' });

  // `merged` is what remains after removing doubles; `beside` has a section of its own.
  const close = (stats, { all, merged, offers, beside }) => {
    const one = new Set(merged);
    const listed = new Set(offers.map((o) => o.url));
    const aside = new Set(beside.map((o) => o.url));
    for (const s of Object.values(stats)) s.beside = 0;
    for (const o of all) {
      if (!one.has(o)) drop(o.source, 'doppel', o, 'Gleiches Angebot aus anderer Anzeige.');
      else if (!listed.has(o.url) && aside.has(o.url)) stats[o.source].beside++;
      else if (!listed.has(o.url))
        drop(o.source, 'preis', o, o.price_eur ? 'Über dem Budget.' : 'Ohne Preis.');
    }
    for (const [name, s] of Object.entries(stats)) {
      s.dropped = Object.fromEntries(
        STAGES.map((stage) => [
          stage,
          rows.filter((r) => r.source === name && r.stage === stage).length,
        ]),
      );
      s.no_area = offers.filter((o) => o.source === name && !o.area_m2).length;
    }
    for (const o of offers.filter((x) => !x.area_m2))
      drop(o.source, 'flaeche', o, 'Behalten, ohne Fläche aber nicht geprüft.');
  };

  // At most `EXAMPLES` per stage, taken from the sources in turn.
  const examples = () =>
    Object.fromEntries(
      [...STAGES, 'flaeche'].map((stage) => {
        const queues = [
          ...Map.groupBy(
            rows.filter((r) => r.stage === stage),
            (r) => r.source,
          ).values(),
        ];
        const picked = [];
        for (let i = 0; picked.length < EXAMPLES && queues.some((q) => q[i]); i++)
          for (const q of queues) if (q[i] && picked.length < EXAMPLES) picked.push(q[i]);
        return [
          stage,
          picked.map(({ source, o, reason }) => ({
            source,
            title: noPhone(String(o.title ?? '')).slice(0, 120),
            location: o.location ?? null,
            value_eur: o.price_eur ?? null,
            url: o.url,
            reason,
          })),
        ];
      }),
    );
  return { drop, close, examples };
}

export function accountTable(stats) {
  const cell = (n) => n ?? '–';
  const rows = Object.entries(stats).map(([name, s]) => {
    const d = s.dropped ?? {};
    return `| ${name} | ${s.read} | ${cell(d.art)} | ${cell(d.haus)} | ${cell(d.termin)} | ${cell(d.doppel)} | ${cell(d.preis)} | ${cell(s.beside)} | ${s.unique} | ${cell(s.no_area)} | ${s.errors} |`;
  });
  return [
    'Verworfen je Stufe; Beispiele in verworfen.json. „Ohne Fläche“ bleibt stehen, wird aber nicht geprüft. Einzelausgebote zählen je Grundstück.',
    [
      '| Quelle | gelesen | Art | Haus | Termin | Doppel | Preis | anderer Abschnitt | Angebote | ohne Fläche | Fehler |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows,
    ].join('\n'),
  ].join('\n\n');
}
