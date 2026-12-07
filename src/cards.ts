// Personal-card profile fields: country, favourite food, astrological
// sign, quote, hobby. Pure helpers — no I/O. The five fields travel in
// the Cloudflare save as part of the card rows; a save from before they
// existed restores them as blank (profileFields defaults every missing
// value to "").

export const ZODIAC_SIGNS = [
  "Aries",
  "Taurus",
  "Gemini",
  "Cancer",
  "Leo",
  "Virgo",
  "Libra",
  "Scorpio",
  "Sagittarius",
  "Capricorn",
  "Aquarius",
  "Pisces",
] as const;

export type ZodiacSign = (typeof ZODIAC_SIGNS)[number];

export interface CardProfile {
  country: string;
  favoriteFood: string;
  astroSign: string;
  quote: string;
  hobby: string;
}

/**
 * The five profile fields of a card row, defaulting every missing one to
 * "". Used on cloud pull so saves from before these fields existed
 * restore as blank instead of failing.
 */
export function profileFields(row: Record<string, unknown>): CardProfile {
  const s = (v: unknown): string => (typeof v === "string" ? v : "");
  return {
    country: s(row.country),
    favoriteFood: s(row.favorite_food),
    astroSign: s(row.astro_sign),
    quote: s(row.quote),
    hobby: s(row.hobby),
  };
}

/** Blank or one of the twelve signs. */
export function isValidSign(v: string): boolean {
  return v === "" || (ZODIAC_SIGNS as readonly string[]).includes(v);
}
