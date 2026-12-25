// The same court lot from a second source: what only the copy knows is kept. And lots of one
// court at one place are named beside each other; nothing is priced together.
import { placeOfLot, statedParcels } from './auction-parcels.mjs';

const day = (o) => o.deadline?.slice(0, 10);
const sameLot = (a, b) =>
  !(day(a) && day(b) && day(a) !== day(b)) &&
  !(a.area_m2 && b.area_m2 && Math.abs(a.area_m2 - b.area_m2) > a.area_m2 * 0.05);

// Called while merging: only notes what the copy says, the court's own words may be read later.
export function noteCopy(kept, copy) {
  if (!sameLot(kept, copy)) return;
  if (!kept.map_point && copy.map_point) kept.map_point = copy.map_point;
  for (const c of [copy, ...(copy.copies ?? [])]) {
    const { source, text } = c;
    if (text && !(kept.copies ?? []).some((x) => x.text === text))
      (kept.copies ??= []).push({ source, text });
  }
}

const parcelsOf = (o) => [...statedParcels(o), ...(o.court?.places ?? [])];
const agree = (a, b) =>
  a.number === b.number && (!a.section || !b.section || a.section === b.section);
const named = (list) =>
  [...new Set(list.map((x) => `${x.section ? `Flur ${x.section} ` : ''}Flurstück ${x.number}`))]
    .slice(0, 6)
    .join(', ');

// Puts the words of the copies onto the offer. Where both name parcels and none agrees, both
// are said and neither is taken.
export function settleCopies(o) {
  for (const copy of o.copies ?? []) {
    if (o.parcel_conflict || String(o.text ?? '').includes(copy.text)) continue;
    const own = parcelsOf(o);
    const theirs = statedParcels({ ...o, text: copy.text, title: '', court: null });
    if (own.length && theirs.length && !theirs.some((t) => own.some((x) => agree(x, t)))) {
      o.parcel_conflict = `Flurstück unsicher, die Quellen widersprechen sich: ${o.source} nennt ${named(own)}, ${copy.source} nennt ${named(theirs)}.`;
      continue;
    }
    const news = theirs.some((t) => !own.some((x) => agree(x, t) && (x.section || !t.section)));
    if (!o.text || news) o.text = [o.text, copy.text].filter(Boolean).join(' ');
  }
  return o;
}

export const NEIGHBOUR_DAYS = 60;
const COURT = /amtsgericht-([a-z0-9-]+)/;
const fileNumber = (o) => {
  const found = /zvg-pilot\.de\/objekt\/([0-9]*K[0-9]+)-(\d{4})/.exec(o.url);
  return found ? `${found[1]}/${found[2]}` : null;
};
const courtLot = (o) =>
  ['zvg-pilot', 'zvnow'].includes(o.source) && o.price_kind === 'verkehrswert' && day(o);
const districtOfLot = (o) => {
  const found =
    o.parcel_check?.parcels[0]?.district ??
    statedParcels(o)[0]?.district ??
    o.court?.places?.[0]?.district;
  return found && `${o.state} ${found.toLowerCase()}`;
};
// The Gemarkung where both name one, else the postcode and town of the address.
function together(a, b) {
  const [one, two] = [COURT.exec(a.url)?.[1], COURT.exec(b.url)?.[1]];
  if (one && two && one !== two) return false;
  if (Math.abs(Date.parse(day(a)) - Date.parse(day(b))) > NEIGHBOUR_DAYS * 86_400_000) return false;
  const [here, there] = [districtOfLot(a), districtOfLot(b)];
  if (here && there) return here === there;
  return Boolean(a.postcode && a.postcode === b.postcode && placeOfLot(a) === placeOfLot(b));
}

const num = (n) => n.toLocaleString('de-DE');
const line = (o) =>
  `${fileNumber(o) ?? 'ohne Aktenzeichen'} (${o.area_m2 ? `${num(o.area_m2)} m²` : 'Fläche offen'}, Verkehrswert ${o.price_eur > 0 ? `${num(Math.round(o.price_eur))} €` : 'offen'})`;

export function neighbourHints(lists, shown = 5) {
  const all = lists.flat();
  const lots = new Map();
  for (const o of all) {
    delete o.same_place;
    // One lot under two addresses counts once.
    if (courtLot(o))
      lots.set(o.price_eur ? `${o.postcode} ${o.price_eur} ${o.area_m2} ${day(o)}` : o.url, o);
  }
  for (const o of all.filter(courtLot)) {
    const same = [...lots.values()].filter(
      (x) =>
        x.url !== o.url &&
        !(x.price_eur === o.price_eur && x.area_m2 === o.area_m2 && day(x) === day(o)) &&
        together(o, x),
    );
    if (same.length)
      o.same_place = `Weitere Lose am selben Ort: ${same.slice(0, shown).map(line).join('; ')}${same.length > shown ? `; und ${same.length - shown} weitere` : ''}.`;
  }
}
