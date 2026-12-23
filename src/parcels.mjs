// Structured parcel citation extraction and read-only official German geoportal deeplinks.
// Extracted parcel citations remain unverified source claims; links never verify parcel identity or legal status.

const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const PARCEL_BLOCK_RE =
  /(?:(?:Gemarkung|Gmkg\.?)\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß0-9\-/ ]{1,45}?)(?=[,;.\n]|\s+(?:Flur|Fl\.|Flurstück|Flst\.|Fl\.-Nr\.|$)))?(?:[,;\s]*(?:Flur|Fl\.)\s*([0-9]{1,4}[A-Za-z]?))?[,;\s]*(?:Flurstück(?:e|s-?Nr\.?)?|Flst\.?(?:-?Nr\.?)?|Fl\.?-?Nr\.?)\s*([0-9]{1,6}(?:\s*\/\s*[0-9]{1,5})?(?:\s*(?:,|und|u\.|&)\s*[0-9]{1,6}(?:\s*\/\s*[0-9]{1,5})?){0,5})/giu;

const STANDALONE_GEMARKUNG_RE =
  /(?:Gemarkung|Gmkg\.?)\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]{2,35}(?:\s+[A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]{2,25})?)/gu;

function normalizeFlurstuecke(raw) {
  return clean(raw)
    .split(/\s*(?:,|und|u\.|&)\s*/i)
    .map((s) => s.replace(/\s*\/\s*/g, '/').trim())
    .filter((s) => /^\d{1,6}(?:\/\d{1,5})?$/.test(s));
}

export function extractParcelClaims(text) {
  const src = String(text ?? '');
  const items = [];
  const seen = new Set();

  let defaultGemarkung = null;
  for (const m of src.matchAll(STANDALONE_GEMARKUNG_RE)) {
    const candidate = clean(m[1]).replace(/\s+(?:Flur|Flurstück|Flst|in|im|mit|und|der|des)$/i, '');
    if (candidate.length >= 2 && !/^(?:und|oder|sowie|nach|laut|gemäß)$/i.test(candidate)) {
      defaultGemarkung = candidate;
      break;
    }
  }

  for (const m of src.matchAll(PARCEL_BLOCK_RE)) {
    const quote = clean(m[0]);
    const gemarkung = m[1]
      ? clean(m[1]).replace(/\s+(?:Flur|Flurstück|Flst|in|im|mit|und|der|des)$/i, '')
      : defaultGemarkung;
    const flur = m[2] ? clean(m[2]) : null;
    const flurstuecke = normalizeFlurstuecke(m[3]);
    for (const flurstueck of flurstuecke) {
      const key = `${(gemarkung || '').toLowerCase()}|${(flur || '').toLowerCase()}|${flurstueck}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        gemarkung: gemarkung || null,
        flur,
        flurstueck,
        quote,
        status: 'source_claim',
        parcel_identity_verified: false,
      });
    }
  }

  if (!items.length && defaultGemarkung) {
    items.push({
      gemarkung: defaultGemarkung,
      flur: null,
      flurstueck: null,
      quote: 'Gemarkung ' + defaultGemarkung,
      status: 'source_claim',
      parcel_identity_verified: false,
    });
  }

  return {
    status: items.length ? 'source_claim' : 'not_observed',
    parcel_identity_verified: false,
    count: items.length,
    items,
  };
}

const STATE_PORTALS = {
  bw: [
    {
      id: 'geoportal_bw',
      label: 'Geoportal Baden-Württemberg (Flurkarte / Fachdaten)',
      url: 'https://www.geoportal-bw.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_bw',
      label: 'BORIS-BW (Bodenrichtwerte Baden-Württemberg)',
      url: 'https://www.gutachterausschuesse-bw.de/borisbw/',
      category: 'boris',
    },
  ],
  by: [
    {
      id: 'bayernatlas',
      label: 'BayernAtlas (Flurkarte / Schutzgebiete / Hochwasser)',
      url: 'https://atlas.bayern.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_by',
      label: 'BORIS-Bayern (Bodenrichtwerte Bayern)',
      url: 'https://www.bodenrichtwerte.bayern.de/',
      category: 'boris',
    },
  ],
  be: [
    {
      id: 'geoportal_be',
      label: 'Geoportal Berlin / FIS-Broker',
      url: 'https://gdi.berlin.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_be',
      label: 'BORIS Berlin (Bodenrichtwerte)',
      url: 'https://fbinter.stadt-berlin.de/boris/',
      category: 'boris',
    },
  ],
  br: [
    {
      id: 'brandenburgviewer',
      label: 'Brandenburgviewer (ALKIS / Geobasisdaten)',
      url: 'https://bb-viewer.geobasis-bb.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_bb',
      label: 'BORIS Land Brandenburg',
      url: 'https://www.boris-brandenburg.de/',
      category: 'boris',
    },
  ],
  hb: [
    {
      id: 'geoportal_hb',
      label: 'Geoportal Bremen',
      url: 'https://geoportal.bremen.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_hb',
      label: 'BORIS Bremen',
      url: 'https://www.gutachterausschuss.bremen.de/',
      category: 'boris',
    },
  ],
  hh: [
    {
      id: 'geoportal_hh',
      label: 'Geo-Online Hamburg',
      url: 'https://geoportal-hamburg.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_hh',
      label: 'BORIS.HH (Bodenrichtwerte Hamburg)',
      url: 'https://www.hamburg.de/boris/',
      category: 'boris',
    },
  ],
  he: [
    {
      id: 'geoportal_he',
      label: 'Geoportal Hessen',
      url: 'https://www.geoportal.hessen.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_he',
      label: 'BORIS Hessen (Bodenrichtwerte)',
      url: 'https://boris.hessen.de/',
      category: 'boris',
    },
  ],
  mv: [
    {
      id: 'gaia_mv',
      label: 'GAIA-MV (Geoportal Mecklenburg-Vorpommern)',
      url: 'https://www.geoportal-mv.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_mv',
      label: 'BORIS.MV (Bodenrichtwerte)',
      url: 'https://www.geoportal-mv.de/portal/Geodatenviewer/GAIA-MVprofessional',
      category: 'boris',
    },
  ],
  ni: [
    {
      id: 'geobasis_ni',
      label: 'Geobasis.NI / Niedersachsen-Viewer',
      url: 'https://geobasis.niedersachsen.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_ni',
      label: 'BORIS.NI (Bodenrichtwerte Niedersachsen)',
      url: 'https://www.gag.niedersachsen.de/',
      category: 'boris',
    },
  ],
  nw: [
    {
      id: 'tim_online_nrw',
      label: 'TIM-online NRW (Amtliche Flurkarte & Fachdaten)',
      url: 'https://www.tim-online.nrw.de/tim-online2/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_nrw',
      label: 'BORIS.NRW (Bodenrichtwerte Nordrhein-Westfalen)',
      url: 'https://www.boris.nrw.de/',
      category: 'boris',
    },
  ],
  rp: [
    {
      id: 'geoportal_rp',
      label: 'GeoPortal.rlp (Flurkarte / Bebauungspläne / Fachdaten)',
      url: 'https://www.geoportal.rlp.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_rp',
      label: 'BORIS.RLP (Bodenrichtwerte Rheinland-Pfalz)',
      url: 'https://www.boris.rlp.de/',
      category: 'boris',
    },
  ],
  sl: [
    {
      id: 'geoportal_sl',
      label: 'Geoportal Saarland',
      url: 'https://geoportal.saarland.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_sl',
      label: 'BORIS Saarland',
      url: 'https://www.saarland.de/lvgl/DE/themen/bodenrichtwerte/bodenrichtwerte_node.html',
      category: 'boris',
    },
  ],
  sn: [
    {
      id: 'sachsen_atlas',
      label: 'SachsenAtlas / Geoportal Sachsen',
      url: 'https://geoportal.sachsen.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_sn',
      label: 'BORIS Sachsen (Bodenrichtwerte)',
      url: 'https://www.boris.sachsen.de/',
      category: 'boris',
    },
  ],
  st: [
    {
      id: 'geoportal_st',
      label: 'Sachsen-Anhalt-Viewer / Geoportal',
      url: 'https://www.lvermgeo.sachsen-anhalt.de/de/geoportal.html',
      category: 'cadastre_map',
    },
    {
      id: 'boris_st',
      label: 'BORIS Sachsen-Anhalt',
      url: 'https://www.grundstuecksmarktbericht.sachsen-anhalt.de/',
      category: 'boris',
    },
  ],
  sh: [
    {
      id: 'digitaler_atlas_nord',
      label: 'DigitalerAtlasNord (Geoportal Schleswig-Holstein)',
      url: 'https://danord.gdi-sh.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_sh',
      label: 'BORIS.SH (Bodenrichtwerte Schleswig-Holstein)',
      url: 'https://www.schleswig-holstein.de/DE/fachinhalte/B/bodenrichtwerte/bodenrichtwerte_node.html',
      category: 'boris',
    },
  ],
  th: [
    {
      id: 'geoportal_th',
      label: 'Geoportal Thüringen',
      url: 'https://geoportal.thueringen.de/',
      category: 'cadastre_map',
    },
    {
      id: 'boris_th',
      label: 'BORIS-TH (Bodenrichtwerte Thüringen)',
      url: 'https://www.boris.thueringen.de/',
      category: 'boris',
    },
  ],
};

const FEDERAL_PORTALS = [
  {
    id: 'boris_d',
    label: 'BORIS-D (Länderübergreifendes Bodenrichtwertinformationssystem)',
    url: 'https://www.bodenrichtwerte-boris.de/',
    category: 'boris',
  },
  {
    id: 'bfn_schutzgebiete',
    label: 'BfN Schutzgebiete in Deutschland (NSG, FFH, LSG, Biotope)',
    url: 'https://geodienste.bfn.de/schutzgebiete',
    category: 'nature_protection',
  },
  {
    id: 'bfg_hochwasser',
    label: 'BfG Hochwassergefahren- und Hochwasserrisikokarten (HWRM)',
    url: 'https://geoportal.bafg.de/karten/HWRM/',
    category: 'flood_risk',
  },
];

export function officialGeoportalLinks({ state = null, postal_code = null, location = null } = {}) {
  const rawCode = typeof state === 'string' ? state.trim().toLowerCase() : null;
  const code = rawCode === 'bb' ? 'br' : rawCode;
  const specific = code && STATE_PORTALS[code] ? STATE_PORTALS[code] : [];
  const links = [...specific, ...FEDERAL_PORTALS].map((p) => ({
    ...p,
    state: specific.includes(p) ? code : 'de',
    query_hint:
      postal_code || location ? clean([postal_code, location].filter(Boolean).join(' ')) : null,
    read_only: true,
    property_applicability_verified: false,
  }));
  return links;
}

export function buildParcelReferences(record = {}) {
  const combined = [record.title, record.location, record.description, record.source_text]
    .filter(Boolean)
    .join('\n');
  const extracted = extractParcelClaims(combined);
  const postal = record.geo?.postal_code || record.postal_code || null;
  return {
    status: extracted.status,
    parcel_identity_verified: false,
    extracted_parcels: extracted.items,
    geoportal_links: officialGeoportalLinks({
      state: record.state || null,
      postal_code: postal,
      location: record.location || null,
    }),
  };
}
