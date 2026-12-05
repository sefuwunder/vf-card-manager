// flyinghead/vfnet player-page parser.
// Pure function over the server-rendered HTML from
// https://vfnet.flyca.st/ui/player?id=<id> — the server has no JSON API
// and sends no CORS headers, so the app fetches it server-side.
// Anchors verified against WebContent/WEB-INF/templates/player.html
// (flyinghead/vfnet master, 2026-12-05). Covered by tests/vfnet.test.ts.
//
// Rendered fields: <span id="cardId">, <span id="character">,
// "Level: <span>", "XP Points: <span>", "Wins: <span>", "Losses: <span>",
// ringName/clanName as text inputs, presentation textarea, emblem1/2,
// equip inputs, alt-move checkboxes, Match List table
// (Date | Winner | Looser | Chain of Win).
// NOT rendered on the page (DB-only): rankingPoints, stageProgress, quest —
// never claimed from this parse. gameId comes from the user's registration.

export interface VfnetMatch {
  date: string;
  winner: string;
  looser: string;
  chainOfWin: string;
}

export interface VfnetPlayer {
  cardId: string;
  character: string | null;
  ringName: string | null;
  clanName: string | null;
  level: number | null;
  expPoints: number | null;
  wins: number | null;
  losses: number | null;
  presentation: string | null;
  emblem1: string | null;
  emblem2: string | null;
  equip: string | null;
  altMove1: boolean;
  altMove2: boolean;
  matches: VfnetMatch[];
}

/** The server's real not-found page says "Player not found". */
export function isVfnetNotFound(html: string): boolean {
  return /Player not found/i.test(html);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function spanById(html: string, id: string): string | null {
  const m = html.match(new RegExp(`<span id="${id}"[^>]*>([^<]*)</span>`));
  return m ? decodeEntities(m[1].trim()) : null;
}

function labeledNumber(html: string, label: string): number | null {
  const m = html.match(new RegExp(`${label}:\\s*<span[^>]*>(\\d+)</span>`));
  return m ? Number.parseInt(m[1], 10) : null;
}

/** Value of an <input ... id="name" ... value="..."> regardless of attribute order. */
function inputValue(html: string, id: string): string | null {
  const tag = html.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`));
  if (!tag) return null;
  const v = tag[0].match(/value="([^"]*)"/);
  return v ? decodeEntities(v[1]) : null;
}

function inputChecked(html: string, id: string): boolean {
  const tag = html.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`));
  return tag ? /\bchecked\b/.test(tag[0]) : false;
}

function textareaValue(html: string, name: string): string | null {
  const m = html.match(
    new RegExp(`<textarea[^>]*\\bname="${name}"[^>]*>([\\s\\S]*?)</textarea>`),
  );
  return m ? decodeEntities(m[1].trim()) : null;
}

/**
 * Parse a vfnet player page. Returns null when the page is not a player
 * profile (not-found page, login page, or unexpected markup) — the caller
 * says so plainly instead of showing zeroes.
 */
export function parseVfnetPlayer(html: string): VfnetPlayer | null {
  if (isVfnetNotFound(html)) return null;
  const cardId = spanById(html, "cardId");
  if (!cardId) return null;
  const character = spanById(html, "character");

  const matches: VfnetMatch[] = [];
  const table = html.match(/Match List[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/);
  if (table) {
    const rowRe =
      /<tr[^>]*>\s*<td[^>]*>([^<]*)<\/td>\s*<td[^>]*>\s*<span[^>]*>([^<]*)<\/span>\s*<\/td>\s*<td[^>]*>\s*<span[^>]*>([^<]*)<\/span>\s*<\/td>\s*<td[^>]*>([^<]*)<\/td>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(table[1])) !== null) {
      matches.push({
        date: decodeEntities(rm[1].trim()),
        winner: decodeEntities(rm[2].trim()),
        looser: decodeEntities(rm[3].trim()),
        chainOfWin: decodeEntities(rm[4].trim()),
      });
    }
  }

  return {
    cardId,
    character,
    ringName: inputValue(html, "ringName"),
    clanName: inputValue(html, "clanName"),
    level: labeledNumber(html, "Level"),
    expPoints: labeledNumber(html, "XP Points"),
    wins: labeledNumber(html, "Wins"),
    losses: labeledNumber(html, "Losses"),
    presentation: textareaValue(html, "presentation"),
    emblem1: inputValue(html, "emblem1"),
    emblem2: inputValue(html, "emblem2"),
    equip: inputValue(html, "equip"),
    altMove1: inputChecked(html, "altMove1"),
    altMove2: inputChecked(html, "altMove2"),
    matches,
  };
}

export const VFNET_BASE = "https://vfnet.flyca.st";
export const VFNET_GAME_NAMES: Record<number, string> = {
  0: "VF4 (vanilla)",
  1: "VF4 Evolution",
  2: "VF4 Final Tuned",
};

export function vfnetPlayerUrl(playerId: string | number): string {
  return `${VFNET_BASE}/ui/player?id=${encodeURIComponent(String(playerId))}`;
}
