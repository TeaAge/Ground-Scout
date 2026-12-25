import postal from './postal-regions.json' with { type: 'json' };
export const GEO_SOURCE = {
  name: 'GeoNames Postal Codes',
  url: 'https://www.geonames.org/',
  download: 'https://download.geonames.org/export/zip/DE.zip',
  retrieved_at: '2026-10-06',
  license: 'Creative Commons Attribution 4.0 according to dataset README',
  precision:
    'Ungefähre Mittelpunkte eindeutig einem Bundesland zugeordneter Siedlungs-PLZ; keine Grundstückskoordinaten.',
};
export function postalLocation(location) {
  for (const m of String(location ?? '').matchAll(/\b(\d{5})\b/g)) {
    const code = m[1],
      row = postal[code];
    if (row)
      return {
        postal_code: code,
        state: row[0],
        latitude: row[1],
        longitude: row[2],
        basis: 'geonames_postal_centroid',
        approximate: true,
      };
  }
  return null;
}
// The state of the nearest postcode centre; near a border it can be the neighbour's.
export function stateAt(latitude, longitude) {
  const k = Math.cos((latitude * Math.PI) / 180);
  let best = null;
  let near = 0.3 ** 2;
  for (const [state, lat, lon] of Object.values(postal)) {
    const d = (lat - latitude) ** 2 + ((lon - longitude) * k) ** 2;
    if (d < near) [best, near] = [state, d];
  }
  return best;
}
// A postcode the list lacks: the closest number of the same three-digit area.
// Whether a postcode of this state lies within about 15 km: at a border the table can be wrong.
export function stateNear(state, latitude, longitude, within = 0.14) {
  const k = Math.cos((latitude * Math.PI) / 180);
  return Object.values(postal).some(
    ([s, lat, lon]) =>
      s === state && (lat - latitude) ** 2 + ((lon - longitude) * k) ** 2 < within ** 2,
  );
}
export function neighbourPostcode(code) {
  const near = Object.keys(postal)
    .filter((c) => c.slice(0, 3) === String(code).slice(0, 3))
    .sort((a, b) => Math.abs(a - code) - Math.abs(b - code))[0];
  return near ? postalLocation(near) : null;
}
export function postalCenter(code) {
  return postalLocation(code);
}
export function distanceKm(a, b) {
  const rad = (x) => (x * Math.PI) / 180,
    dl = rad(b.latitude - a.latitude),
    dn = rad(b.longitude - a.longitude),
    h =
      Math.sin(dl / 2) ** 2 +
      Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dn / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}
