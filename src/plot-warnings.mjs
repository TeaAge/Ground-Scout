// Risks of a building plot that neither price nor official value show.
const ANIMALS =
  /reiterhof|reitanlage|reitplatz|pferde(?:koppel|hof|pension|haltung|weide)|\b(?:pferde|kuh|rinder|schweine|schaf|hühner)?stall(?:ung(?:en)?)?\b|\bställe\b/i;
const NO_SEWER =
  /(?:kein|nicht|ohne)\w*[^.!?]{0,30}(?:kanal|abwasser)|kleinkläranlage|abflusslos|(?:nicht|un)\s?erschlossen/i;
const NO_WAY =
  /wegerecht|(?:private|eigene) erschließung|erschließung[^.!?]{0,25}(?:erforderlich|offen|fehlt|nicht vorhanden)|hinterlieger/i;
const SEWER = /kanal|abwasser|erschlossen/i;

export function plotWarnings({ text = '', neighbours = [] }) {
  const mixed = neighbours.some((p) =>
    p.uses?.some((u) => /gemischter Nutzung/i.test(u.use ?? '')),
  );
  return [
    ANIMALS.test(text) && 'Tierhaltung im Text genannt: Geruch, Lärm und Abstandsflächen klären.',
    mixed &&
      'Nachbarflurstück ist im Kataster Fläche gemischter Nutzung: Hof oder Tierhaltung möglich, ansehen.',
    NO_WAY.test(text) &&
      'Erschließung oder Wegerecht laut Text offen: Zufahrt und Leitungen klären.',
    NO_SEWER.test(text)
      ? 'Kanal fehlt laut Text: Anschlusskosten oder eigene Anlage.'
      : !SEWER.test(text) && 'Kanal nicht genannt: beim Abwasserverband fragen.',
  ].filter(Boolean);
}

// An official value that has doubled lately lies far above what was actually paid so far.
export const valueJump = (now, before) =>
  before && now >= 2 * before.eur_m2
    ? `Richtwertsprung: ${before.eur_m2} €/m² (Stand ${before.date ?? 'früher'}), jetzt ${now} €/m². Frühere Verkäufe lagen weit darunter.`
    : null;
