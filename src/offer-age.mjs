// How long an advert has really been online. Sellers repost old adverts under a new date, but
// advert numbers only grow. Good offers go fast, so age is a warning sign.
const DIGITS = '23456789BCDFGHJKLMNPQRSTVWXYZ';
// New numbers a day, measured in December 2026 on adverts whose first day was known.
const PORTAL_PER_DAY = 40_000; // immobilo.de
const CLASSIFIED_PER_DAY = 890_000; // kleinanzeigen.de

export const portalNumber = (id) =>
  /^[2-9B-DF-HJ-NP-TV-Z]{6}$/.test(id ?? '')
    ? [...id].reduce((n, c) => n * DIGITS.length + DIGITS.indexOf(c), 0)
    : null;
const classifiedNumber = (id) => (/^\d{10}$/.test(id ?? '') ? Number(id) : null);

// The newest number in the run counts as today.
export function withAge(cards) {
  const numbers = cards.map((c) => (c.brief ? portalNumber(c.id) : classifiedNumber(c.id)));
  const newest = (brief) =>
    cards.reduce((top, c, i) => (Boolean(c.brief) === brief ? Math.max(top, numbers[i]) : top), 0);
  const [portal, classified] = [newest(true), newest(false)];
  return cards.map((c, i) => ({
    ...c,
    age_days:
      numbers[i] === null
        ? null
        : Math.round(
            c.brief
              ? (portal - numbers[i]) / PORTAL_PER_DAY
              : (classified - numbers[i]) / CLASSIFIED_PER_DAY,
          ),
  }));
}

// An unknown age stays in: better one advert too many than a good one missed.
export const youngerThan = (cards, days) =>
  days == null ? cards : cards.filter((c) => c.age_days == null || c.age_days <= days);
