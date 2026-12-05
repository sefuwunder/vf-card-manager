// VFMania (vfmania.com) public player-card parser.
// Pure function over fetched HTML — no network here. Covered by
// tests/vfmania.test.ts against saved samples of the salveX page
// (tests/fixtures/vfmania-{ko,en}.html, fetched 2026-12-05).
//
// Page shape (Next.js, no __NEXT_DATA__): label/value pairs
//   <span ...>LABEL</span><span ...>VALUE</span>
// with labels in English or Korean, plus a rank image
//   <img src="/images/ranks/en/1.png" alt="10th Kyu" title="Lv.1">
// and a meta description fallback. VFMania cards carry NO win/loss
// record — this parser never invents one.

export interface VfmaniaProfile {
  username: string;
  profileUrl: string;
  mainCharacter: string | null;
  subCharacter: string | null;
  inGameId: string | null;
  controller: string | null;
  playSchedule: string | null;
  region: string | null;
  /** Rank name, e.g. "10th Kyu" (EN) or "10급" (KO). */
  rank: string | null;
  rankLevel: number | null;
  tagline: string | null;
  happyWhen: string | null;
  angryWhen: string | null;
  youtube: string | null;
}

const LABELS: Record<string, keyof VfmaniaProfile> = {
  // English
  Main: "mainCharacter",
  Sub: "subCharacter",
  "In-game ID": "inGameId",
  Controller: "controller",
  "Play Schedule": "playSchedule",
  Region: "region",
  Tagline: "tagline",
  "Happy When": "happyWhen",
  "Angry When": "angryWhen",
  // Korean
  "주 캐릭터": "mainCharacter",
  "서브 캐릭터": "subCharacter",
  "인게임 ID": "inGameId",
  "조작 장치": "controller",
  "주요 플레이 시간대": "playSchedule",
  "활동 지역": "region",
  "한마디": "tagline",
  "기쁠 때": "happyWhen",
  "화날 때": "angryWhen",
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<!-- -->/g, "");
}

/**
 * Parse a VFMania player page. Returns null when the HTML is not a
 * player card (e.g. the site's 404 page) — the caller reports the HTTP
 * status as a plain message instead of inventing a profile.
 */
export function parseVfmaniaProfile(html: string, profileUrl: string): VfmaniaProfile | null {
  const out: VfmaniaProfile = {
    username: "",
    profileUrl,
    mainCharacter: null,
    subCharacter: null,
    inGameId: null,
    controller: null,
    playSchedule: null,
    region: null,
    rank: null,
    rankLevel: null,
    tagline: null,
    happyWhen: null,
    angryWhen: null,
    youtube: null,
  };

  // Username from <title>salveX | Player Cards | VFMania</title>
  const title = html.match(/<title>([^<|]+)\s*\|/);
  if (title) out.username = decodeEntities(title[1].trim());

  // Label-anchored values. Labels render as <span>/<p>/<h3> and the value
  // as the next <span>/<p> sibling (markup varies by section).
  for (const [label, field] of Object.entries(LABELS)) {
    const re = new RegExp(
      `>${escapeRegExp(label)}</[a-z0-9]+>\\s*<[a-z0-9]+[^>]*>([^<]*)</[a-z0-9]+>`,
    );
    const m = html.match(re);
    if (m) {
      const value = decodeEntities(m[1].trim());
      if (value) (out as Record<string, string | null>)[field] = value;
    }
  }

  // Rank: <img src="/images/ranks/en/1.png" alt="10th Kyu" title="Lv.1">
  // plus a sibling "Lv. 1" span. Take the FIRST rank image on the page
  // (the card header), not the "Main Character's Peak Rank" one below.
  const rankImg = html.match(
    /<img[^>]*src="\/images\/ranks\/[^"]*"[^>]*alt="([^"]*)"[^>]*title="Lv\.(\d+)"[^>]*>/,
  ) || html.match(
    /<img[^>]*alt="([^"]*)"[^>]*title="Lv\.(\d+)"[^>]*src="\/images\/ranks\/[^"]*"[^>]*>/,
  );
  if (rankImg) {
    out.rank = decodeEntities(rankImg[1].trim()) || null;
    out.rankLevel = Number.parseInt(rankImg[2], 10);
  }
  if (out.rankLevel === null) {
    const lv = html.match(/>Lv\.<!-- -->\s*(\d+)</);
    if (lv) out.rankLevel = Number.parseInt(lv[1], 10);
  }

  // YouTube link.
  const yt = html.match(/href="(https:\/\/(?:www\.)?youtube\.com\/[^"]+)"/);
  if (yt) out.youtube = yt[1];

  // Meta description fallback for rank + tagline:
  // "salveX: 10th Kyu, Vanessa Lewis · All-Rounder · VF5 R.E.V.O. Player Card. Deep study..."
  const meta = html.match(/<meta name="description" content="([^"]*)"/);
  if (meta) {
    const desc = decodeEntities(meta[1]);
    if (!out.rank) {
      const rm = desc.match(/:\s*([^,]+),\s*/);
      if (rm) out.rank = rm[1].trim();
    }
    if (!out.tagline) {
      const tm = desc.match(/Player Card\.\s*(.+)$/) || desc.match(/플레이어 카드\.\s*(.+)$/);
      if (tm) out.tagline = tm[1].trim();
    }
  }

  if (!out.username && !out.inGameId) return null;
  if (!out.username && out.inGameId) out.username = out.inGameId;
  return out;
}

/** Normalise a username or pasted profile URL to a canonical profile URL. */
export function vfmaniaProfileUrl(input: string): string {
  const trimmed = input.trim();
  const m = trimmed.match(/vfmania\.com\/([a-z]{2})\/players\/([A-Za-z0-9_-]+)/);
  if (m) return `https://vfmania.com/${m[1]}/players/${m[2]}`;
  const bare = trimmed.replace(/^@/, "").replace(/\/$/, "");
  if (/^[A-Za-z0-9_-]+$/.test(bare)) return `https://vfmania.com/en/players/${bare}`;
  return trimmed;
}
