const NUMBER = '(?:\\d{1,3}(?:[. \\u00a0]\\d{3})+|\\d+)(?:[,.]\\d{1,2})?';
const DASH = '(?:[,\\.]\\s*[-–—])?';
const CURRENCY = '(?:Euro\\b|EUR\\b|€)';
const AREA_UNIT = '(?:m²|m2|qm|Quadratmeter)(?![\\p{L}\\p{N}])';
const PRICED_AREA_UNIT = '(?:' + AREA_UNIT + '|(?:ha|Hektar|Ar(?:e|i)?)(?![\\p{L}\\p{N}]))';
const PRICE_UNIT = '(\\s*(?:/|pro|je)\\s*' + PRICED_AREA_UNIT + ')?';
const TOTAL_LABEL = '(?:Gesamt(?:kauf)?preis|Kaufpreis|Preis)';
const PRICE_CONNECTOR =
  '\\s*(?:\\([^)]*\\))?\\s*[:\\-]?\\s*(?:(?:in\\s+Höhe\\s+)?von\\s*)?(?:VB\\s*|ca\\.?\\s*)?';
const negated = (text, start) =>
  /(?:\bkein(?:e[rns]?)?|\bnicht)\s*$/i.test(text.slice(Math.max(0, start - 35), start));
// Optional filler between a period word and the amount: "(netto)", ":", "in Höhe von", "ca.".
const AMOUNT_LEAD =
  '\\s*(?:\\([^)]*\\))?\\s*[:=]?\\s*(?:(?:in\\s+Höhe\\s+)?von\\s*)?(?:(?:ca\\.?|rund|etwa)\\s*)?$';
// A period stated before the amount, e.g. "Erbbauzins jährlich 1.200 €" or "jährlicher Erbbauzins: 1.200 €".
const YEAR_PREFIX = new RegExp(
  '(?:(?<![\\p{L}])(?:jährlich(?:e[rns]?)?|jährl\\.?)(?:\\s+(?:Erbbauzins|Erbpacht(?:zins)?|Pacht(?:zins)?|Zahlung))?|(?:pro|je|im)\\s+Jahr|p\\.\\s*a\\.|Jahres(?:pacht|miete|zins)|Erbbauzins|Erbpachtzins)' +
    AMOUNT_LEAD,
  'iu',
);
const MONTH_PREFIX = new RegExp(
  '(?:(?<![\\p{L}])(?:monatlich(?:e[rns]?)?|mtl\\.?)(?:\\s+(?:Miete|Pacht|Zahlung|Rate))?|(?:pro|je|im)\\s+Monat|Monats(?:miete|pacht|rate))' +
    AMOUNT_LEAD,
  'iu',
);
export const areaUnitDivisor = (unit) => (unit === 'ha' ? 10000 : unit === 'ar' ? 100 : 1);
const unitOf = (s) => (/ha|Hektar/i.test(s) ? 'ha' : /\bAr(?:e|i)?\b/i.test(s) ? 'ar' : 'm2');
export function germanAmount(value) {
  let s = String(value)
    .trim()
    .replace(/\s/g, '')
    .replace(/[,.][-–—]$/, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function sumParcelAreas(text) {
  const src = String(text || '');
  if (!src) return { area_m2: null, area_observations: [] };
  const toM2 = (numStr, unitStr) => {
    const val = germanAmount(numStr);
    return val === null ? null : Math.round(val * areaUnitDivisor(unitOf(unitStr)) * 100) / 100;
  };
  const observations = [];
  const colonRe =
    /(m²|m2|qm|ha|Hektar|Ar(?:e|i)?)\s*:\s*((?:\d{1,3}(?:[.\u00a0]\d{3})+|\d+)(?:,\d{1,6})?)/giu;
  let masked = src;
  for (const m of src.matchAll(colonRe)) {
    const area_m2 = toM2(m[2], m[1]);
    if (area_m2 !== null) {
      observations.push({
        kind: 'parcel_area',
        area_m2,
        quote: m[0],
        start: m.index,
      });
    }
    masked =
      masked.slice(0, m.index) + ' '.repeat(m[0].length) + masked.slice(m.index + m[0].length);
  }
  const stdRe =
    /(?<![\p{L}\p{N}.,])((?:\d{1,3}(?:[.\u00a0]\d{3})+|\d+)(?:,\d{1,6})?)\s*(ha|Hektar|m²|m2|qm|Ar|Are|Ari)(?![\p{L}\p{N}])/giu;
  for (const m of masked.matchAll(stdRe)) {
    const area_m2 = toM2(m[1], m[2]);
    if (area_m2 !== null) {
      observations.push({
        kind: 'parcel_area',
        area_m2,
        quote: m[0],
        start: m.index,
      });
    }
  }
  observations.sort((a, b) => a.start - b.start);
  const uniqueValues = [...new Set(observations.map((o) => o.area_m2))];
  if (!uniqueValues.length) return { area_m2: null, area_observations: [] };
  if (uniqueValues.length === 1) {
    return { area_m2: uniqueValues[0], area_observations: observations };
  }
  const maxVal = Math.max(...uniqueValues);
  const restSum =
    Math.round(uniqueValues.filter((v) => v !== maxVal).reduce((a, b) => a + b, 0) * 100) / 100;
  if (uniqueValues.length >= 3 && Math.abs(maxVal - restSum) < 0.5) {
    return { area_m2: maxVal, area_observations: observations };
  }
  const sum = Math.round(uniqueValues.reduce((a, b) => a + b, 0) * 100) / 100;
  return { area_m2: sum, area_observations: observations };
}
export function areaEvidence(text, structuredArea = null) {
  const toM2 = (numStr, unitStr) => {
    const val = germanAmount(numStr);
    return val === null ? null : Math.round(val * areaUnitDivisor(unitOf(unitStr)) * 100) / 100;
  };
  const ambiguousNumericMatch = /\b\d{1,3},\d{3}\s*(?:m²|m2|qm)(?![\p{L}\p{N}])/iu.exec(
    String(text || ''),
  );
  const minimum = new RegExp(
    '(?:\\bab|mindestens|Mindest(?:fläche|größe)\\s*:?)\\s*(?:(?:ca\\.?|circa|etwa|ungefähr)\\s*)?(' +
      NUMBER +
      ')\\s*(' +
      PRICED_AREA_UNIT +
      ')',
    'iu',
  ).exec(text);
  const min = minimum ? toM2(minimum[1], minimum[2]) : null;
  const range = new RegExp(
    '(' +
      NUMBER +
      ')\\s*(?:(' +
      PRICED_AREA_UNIT +
      ')\\s*)?(?:bis|–|-)\\s*(' +
      NUMBER +
      ')\\s*(' +
      PRICED_AREA_UNIT +
      ')',
    'iu',
  ).exec(text);
  const lowRaw = range ? toM2(range[1], range[2] || range[4]) : null,
    highRaw = range ? toM2(range[3], range[4]) : null,
    low = lowRaw != null && highRaw != null ? Math.min(lowRaw, highRaw) : null,
    high = lowRaw != null && highRaw != null ? Math.max(lowRaw, highRaw) : null;
  const observations = minimum
    ? [{ kind: 'minimum', area_m2: min, quote: minimum[0], start: minimum.index }]
    : [];
  if (range)
    observations.push({
      kind: 'range',
      min_m2: low,
      max_m2: high,
      quote: range[0],
      start: range.index,
    });
  if (ambiguousNumericMatch)
    observations.push({
      kind: 'ambiguous_numeric_format',
      quote: ambiguousNumericMatch[0],
      start: ambiguousNumericMatch.index,
    });
  if (structuredArea != null)
    observations.push({ kind: 'structured_area_claim', area_m2: structuredArea });
  const conflict = min != null && structuredArea != null && structuredArea < min;
  const ambiguousNumeric = !!ambiguousNumericMatch && !conflict && !minimum && !range;
  return {
    area_kind: conflict
      ? 'conflicting'
      : minimum
        ? 'minimum'
        : range
          ? 'range'
          : ambiguousNumericMatch
            ? 'ambiguous_numeric_format'
            : structuredArea
              ? 'specific_claim'
              : 'unknown',
    ...(ambiguousNumeric || ambiguousNumericMatch
      ? { area_status: 'ambiguous_numeric_format' }
      : {}),
    area_conflict: conflict,
    area_min_m2: min ?? low,
    area_max_m2: high,
    area_observations: observations,
    area_m2: conflict || minimum || range || ambiguousNumericMatch ? null : structuredArea,
  };
}
export function monetaryObservations(text) {
  return [
    ...String(text).matchAll(
      new RegExp('(' + NUMBER + ')' + DASH + '\\s*' + CURRENCY + PRICE_UNIT, 'giu'),
    ),
  ]
    .map((m) => {
      const suffix = String(text).slice(m.index + m[0].length, m.index + m[0].length + 55),
        prefix = String(text).slice(Math.max(0, m.index - 45), m.index),
        period =
          /^\s*(?:p\.?\s*a(?:\.|\b)|(?:\/\s*|pro\s+|je\s+|im\s+)Jahr\b|\/\s*a\b|jährlich\b|jährl\.(?!\p{L})|jährl\b)/iu.test(
            suffix,
          ) || YEAR_PREFIX.test(prefix)
            ? 'year'
            : /^\s*(?:\/\s*Monat\b|\/\s*Mon\.?(?!\p{L})|pro\s+Monat\b|je\s+Monat\b|monatlich\b|mtl\.?(?!\p{L}))/iu.test(
                  suffix,
                ) || MONTH_PREFIX.test(prefix)
              ? 'month'
              : null;
      const before = new RegExp(
        '(?:pro|je)\\s*(' + PRICED_AREA_UNIT + ')\\s*(?:(?:kostet|beträgt|:|=)\\s*)?$',
        'iu',
      ).exec(prefix);
      return {
        amount: germanAmount(m[1]),
        currency: 'EUR',
        unit: m[2] ? unitOf(m[2]) : before ? unitOf(before[1]) : 'object',
        ...(period ? { period } : {}),
        quote: before ? before[0] + m[0] : m[0],
        start: before ? m.index - before[0].length : m.index,
        end: m.index + m[0].length,
      };
    })
    .filter((o) => o.amount !== null);
}
export function explicitTotalPrice(text, amount) {
  text = String(text);
  const label = new RegExp(
    '(?<![\\p{L}])' +
      TOTAL_LABEL +
      PRICE_CONNECTOR +
      '(' +
      NUMBER +
      ')' +
      DASH +
      '\\s*' +
      CURRENCY +
      PRICE_UNIT,
    'giu',
  );
  const claims = monetaryObservations(text);
  return [...text.matchAll(label)].some(
    (m) =>
      germanAmount(m[1]) === amount &&
      !m[2] &&
      !negated(text, m.index) &&
      !claims.some((o) => o.end === m.index + m[0].length && o.period),
  );
}
export function unitPriceIndicated(display, amount, description = '') {
  const direct = new RegExp(CURRENCY + '\\s*(?:/|pro|je)\\s*' + AREA_UNIT, 'iu');
  if (direct.test(display)) return true;
  const observations = monetaryObservations(description),
    matching = observations.some((o) => o.unit === 'm2' && o.amount === amount);
  if (explicitTotalPrice(description, amount)) return false;
  if (matching) return true;
  if (observations.some((o) => o.unit === 'm2')) return false;
  return new RegExp(
    '(?:angezeigte[rn]?\\s+Preis|Festpreis)\\s+(?:bezieht\\s+sich|gilt|ist)\\s*(?:auf|pro|je|für)\\s*' +
      AREA_UNIT +
      '|(?:Preis|Kaufpreis)\\s+(?:pro|je)\\s*' +
      AREA_UNIT,
    'iu',
  ).test(description);
}
export function priceAreaSelection(text, areaM2) {
  const multiple =
      /(?:\b(?:[2-9]|[1-9]\d+|zwei|drei|vier|mehrere)\s+(?:Flurstück|Grundstück|Bauparzell)|aufgeteilt\s+in)/i.test(
        text,
      ),
    partial = [
      ...text.matchAll(
        /Teilkauf|Teilverkauf|einzelne[rsn]?\s+(?:Flurstück|Grundstück|Parzelle)|einzeln\s*(?:verkauf|kauf|möglich)/gi,
      ),
    ].some(
      (m) =>
        !/(?:kein(?:e[rns]?)?|nicht|ohne)\s*$/i.test(
          text.slice(Math.max(0, m.index - 20), m.index),
        ) &&
        !/^\s*(?:ist\s+)?(?:ausgeschlossen|nicht\s+möglich|unmöglich)/i.test(
          text.slice(m.index + m[0].length, m.index + m[0].length + 35),
        ),
    ),
    claims = monetaryObservations(text),
    totals = new Set(claims.filter((o) => o.unit === 'object').map((o) => o.amount));
  const required = multiple && partial && (totals.size > 1 || areaM2 != null);
  return {
    object_selection_required: required,
    ...(required
      ? {
          object_selection_reason:
            'Mehrere Teilobjekte mit möglichem Einzelkauf: Preis und Fläche müssen einem konkreten Kaufgegenstand zugeordnet werden.',
          monetary_claims: claims.slice(0, 20),
          area_kind: 'selection_required',
        }
      : {}),
  };
}
// Words that make an amount something other than the price of the plot.
const OTHER_AMOUNT_BEFORE =
  /(?:(?<!ohne\s)(?:Provision(?!sfrei)|Courtage(?!frei)|Makler(?!frei)\p{L}*)|Erschließung\p{L}*|Nebenkosten|Notar\p{L}*|Grunderwerb\p{L}*|Grundsteuer|Gebühr\p{L}*|Kaution|Aufgeld|Sicherheit\p{L}*|Miete|Pacht\p{L}*|Erbbauzins|Hausgeld|Kosten|Abschlag|Anzahlung|Raten?(?![\p{L}])|Zuschuss|Förder\p{L}*|Verkehrswert|Gutachten\p{L}*|Wert(?![\p{L}])|Gebot\p{L}*|Mindest\p{L}*|Startpreis|Rabatt|Ersparnis|Rendite|Gewinn|Ertrag|Einnahme\p{L}*|Vergütung|Strafe|Bußgeld|Abstand\p{L}*|zuzüglich|inklusive|Budget\p{L}*|(?<![\p{L}])(?:zzgl|inkl|plus|bis\s+zu|max(?:imal)?|unter|ab)(?![\p{L}])|(?<![\p{L}])kein(?:e[rns]?)?\s+(?:Kauf|Fest)?preis)(?:[^.,;!?\n]|(?<=(?:ca|zzgl|inkl|max|bzw|evtl|rd))\.){0,30}$/iu;
const OTHER_AMOUNT_AFTER =
  /^\s*(?:\)?\s*)(?:Provision|Courtage|Makler\p{L}*|Kaution|Miete|Pacht|Erschließung\p{L}*|Nebenkosten|Gebühr\p{L}*|Aufgeld|Sicherheit\p{L}*|Abschlag|Anzahlung|Zuschuss|Förder\p{L}*|Rabatt|Ersparnis|Rendite|Gewinn|Umsatz|Ertrag|Einnahme\p{L}*|Grundsteuer|Wert\b|Verkehrswert)/iu;
const HINT_LIMIT = 5;
// Up to 40 characters of context before the amount, starting at a word boundary.
const hintQuote = (text, o) => {
  const from = Math.max(0, o.start - 40),
    skip = from > 0 ? text.slice(from, o.start).search(/\s/) + 1 : 0;
  return text.slice(from + skip, o.end).trim();
};

// Amounts in euros without a price label ("1.200 qm für 18.500,- €"). They are not purchase
// prices and never enter budget screening, but they remain visible so cheap offers are not lost.
export function unlabeledPriceHints(text) {
  text = String(text);
  const hints = monetaryObservations(text)
    .filter(
      (o) =>
        o.unit === 'object' &&
        !o.period &&
        o.amount >= 100 &&
        !negated(text, o.start) &&
        !OTHER_AMOUNT_BEFORE.test(text.slice(Math.max(0, o.start - 45), o.start)) &&
        !OTHER_AMOUNT_AFTER.test(text.slice(o.end, o.end + 40)),
    )
    .slice(0, HINT_LIMIT)
    .map((o) => ({
      kind: 'unlabeled_amount',
      amount: o.amount,
      currency: 'EUR',
      unit: 'object',
      quote: hintQuote(text, o),
      start: o.start,
      end: o.end,
      purchase_price_verified: false,
    }));
  if (!hints.length) return {};
  const distinct = new Set(hints.map((h) => h.amount));
  return {
    price_hints: hints,
    // A single distinct amount is shown as the hint; several amounts stay a list to be checked.
    price_hint_eur: distinct.size === 1 ? hints[0].amount : null,
  };
}
export function priceEvidence(text, areaM2) {
  const regex = new RegExp(
    '(?<![\\p{L}])(?:Mindest(?:gebot|angebot|kaufpreis)|Verkehrswert|Orientierungs(?:wert|preis)|Kaufpreisvorstellung|Auktionslimit|Startpreis|Gesamtkaufpreis|Gesamtpreis|Kaufpreis|Preis|Kaufangebot)' +
      PRICE_CONNECTOR +
      '(' +
      NUMBER +
      ')' +
      DASH +
      '\\s*' +
      CURRENCY +
      PRICE_UNIT,
    'giu',
  );
  const monetary = monetaryObservations(text);
  const periodOf = (m) =>
    monetary.find((o) => o.start >= m.index && o.end <= m.index + m[0].length)?.period;
  const observations = [...text.matchAll(regex)]
    .filter((m) => !negated(text, m.index))
    .map((m) => {
      const kind = /^(?:Mindest|Auktionslimit|Startpreis)/i.test(m[0])
          ? 'minimum_offer'
          : /^Verkehrswert/i.test(m[0])
            ? 'valuation_reference'
            : /^(?:Orientierungs|Kaufpreisvorstellung)/i.test(m[0])
              ? 'guide_value'
              : 'asking_price',
        unit = m[2] ? unitOf(m[2]) : 'object',
        amount = germanAmount(m[1]),
        period = periodOf(m);
      return {
        kind,
        amount,
        currency: 'EUR',
        unit,
        ...(period ? { period } : {}),
        quote: m[0],
        start: m.index,
        end: m.index + m[0].length,
      };
    })
    .filter((o) => o.amount !== null);
  const floor = new RegExp(
    'Gebote?(?:\\s*,)?(?:\\s+die)?\\s+unter(?:\\s+einem)?(?:\\s+Betrag)?(?:\\s+von)?\\s*(' +
      NUMBER +
      ')' +
      DASH +
      '\\s*' +
      CURRENCY +
      '[^.!?]{0,180}\\bsind\\s+(?:grundsätzlich\\s+)?nicht\\s+zuschlagsfähig',
    'giu',
  );
  for (const m of text.matchAll(floor)) {
    const amount = germanAmount(m[1]);
    if (amount !== null)
      observations.push({
        kind: 'minimum_offer',
        amount,
        currency: 'EUR',
        unit: 'object',
        quote: m[0],
        start: m.index,
        end: m.index + m[0].length,
      });
  }
  const base = {
    price_eur: null,
    price_kind: 'unknown',
    price_excerpt: null,
    price_observations: observations,
  };
  const unitFirst = new RegExp(
    '(?<![\\p{L}])(?:Kaufpreis|Preis)\\s+(?:pro|je)\\s*(' +
      PRICED_AREA_UNIT +
      ')\\s*(?:beträgt\\s*|:)?\\s*(' +
      NUMBER +
      ')' +
      DASH +
      '\\s*' +
      CURRENCY,
    'giu',
  );

  const reversed = new RegExp(
    '(?<![\\p{L}])(?:pro|je)\\s*(' +
      PRICED_AREA_UNIT +
      ')\\s*(?:(?:kostet|beträgt|:|=)\\s*)?(' +
      NUMBER +
      ')' +
      DASH +
      '\\s*' +
      CURRENCY,
    'giu',
  );
  for (const expression of [unitFirst, reversed])
    for (const m of text.matchAll(expression)) {
      const amount = germanAmount(m[2]),
        period = periodOf(m);
      const prefix = text.slice(Math.max(0, m.index - 55), m.index);
      if (
        amount === null ||
        negated(text, m.index) ||
        /(?:\bkein(?:e[rns]?)?|\bnicht)\s+(?:Kaufpreis|Preis)\s*$/i.test(prefix) ||
        /(?:Erschließungskosten|Maklerprovision|Provision|Aufgeld|Nebenkosten)\s*$/i.test(prefix) ||
        observations.some((o) => o.start <= m.index && o.end >= m.index + m[0].length)
      )
        continue;
      observations.push({
        kind: 'asking_price',
        amount,
        currency: 'EUR',
        unit: unitOf(m[1]),
        ...(period ? { period } : {}),
        quote: m[0],
        start: m.index,
        end: m.index + m[0].length,
      });
    }
  if (!observations.length) {
    const required = /nach gebot|bieterverfahren|gegen gebot/i.test(text);
    return {
      ...base,
      price_kind: required ? 'offer_required' : 'unknown',
      ...(required ? {} : unlabeledPriceHints(text)),
    };
  }
  if (observations.every((o) => o.period)) return { ...base, price_kind: 'periodic_payment' };
  const purchaseObservations = observations.filter((o) => !o.period);
  const total = (o) =>
    o.unit === 'object'
      ? o.amount
      : areaM2
        ? Math.round(((o.amount * areaM2) / areaUnitDivisor(o.unit)) * 100) / 100
        : null;
  const rank = { minimum_offer: 3, guide_value: 2, valuation_reference: 1, asking_price: 0 },
    o = [...purchaseObservations].sort((a, b) => rank[b.kind] - rank[a.kind])[0],
    sameKind = purchaseObservations.filter((x) => x.kind === o.kind);
  // Asking prices, guide values, minimum bids and valuations are separate quantities.
  // Only disagreement within the selected semantic kind is a numerical contradiction.
  const different = new Set(sameKind.map((o) => total(o) ?? o.amount));
  if (different.size > 1)
    return {
      ...base,
      price_kind: 'ambiguous',
      conflicting_price_kind: o.kind,
      price_excerpt: sameKind
        .map((o) => o.quote)
        .join(' | ')
        .slice(0, 500),
    };
  if (o.kind !== 'asking_price')
    return {
      ...base,
      price_kind: o.kind,
      [o.kind === 'minimum_offer' ? 'minimum_offer_eur' : 'reference_value_eur']:
        o.unit === 'object' ? o.amount : total(o),
      price_excerpt: o.quote,
    };
  if (/bieterverfahren|gegen gebot|nach gebot/i.test(text))
    return { ...base, price_kind: 'offer_required', price_excerpt: o.quote };
  return {
    ...base,
    price_eur: total(o),
    price_kind:
      o.unit === 'ha'
        ? 'asking_price_per_ha'
        : o.unit === 'ar'
          ? 'asking_price_per_ar'
          : o.unit === 'm2'
            ? 'asking_price_per_m2'
            : 'asking_price',
    price_excerpt: o.quote,
    ...(o.unit === 'm2'
      ? { price_per_m2: o.amount }
      : o.unit === 'ha'
        ? { price_per_ha_eur: o.amount }
        : o.unit === 'ar'
          ? { price_per_ar_eur: o.amount }
          : {}),
  };
}
