// Rank ladder + derived match stats for the VF Card Manager.
// Pure functions only — no I/O, no DB. Covered by tests/ranks.test.ts.

export const KYU_DAN_LADDER = [
  "10th Kyu", "9th Kyu", "8th Kyu", "7th Kyu", "6th Kyu",
  "5th Kyu", "4th Kyu", "3rd Kyu", "2nd Kyu", "1st Kyu",
  "1st Dan", "2nd Dan", "3rd Dan", "4th Dan", "5th Dan",
  "6th Dan", "7th Dan", "8th Dan", "9th Dan", "10th Dan",
  "Master",
] as const;

export type RankName = (typeof KYU_DAN_LADDER)[number];

/** Title trees earned after Master, keyed by win-rate band. */
export const TITLE_TREES = {
  defender: ["Defender", "Enforcer", "Sentinel", "Protector", "Guardian", "Paladin", "Liberator"],
  hunter: ["Hunter", "Raider", "Barbarian", "Assassin", "Slayer", "Berserker", "Destroyer"],
  warrior: ["Warrior", "Veteran", "Gladiator", "Vindicator", "Avenger", "Vanquisher", "Conqueror"],
} as const;

export type TitleBand = keyof typeof TITLE_TREES;

/** Which title tree a win rate belongs to. Boundaries: <70 defender, 70–80 hunter, >80 warrior. */
export function titleBand(winRate: number | null): TitleBand {
  if (winRate === null) return "defender";
  if (winRate < 70) return "defender";
  if (winRate <= 80) return "hunter";
  return "warrior";
}

export function isValidRank(rank: string): rank is RankName {
  return (KYU_DAN_LADDER as readonly string[]).includes(rank);
}

export function rankIndex(rank: string): number {
  return (KYU_DAN_LADDER as readonly string[]).indexOf(rank);
}

/** Next rank up the ladder, or null at Master. */
export function nextRank(rank: string): RankName | null {
  const i = rankIndex(rank);
  if (i < 0 || i >= KYU_DAN_LADDER.length - 1) return null;
  return KYU_DAN_LADDER[i + 1];
}

export interface MatchRow {
  result: "win" | "loss";
  played_at?: string | null;
  id?: number;
}

export interface CardStats {
  wins: number;
  losses: number;
  total: number;
  /** Win percentage 0–100, or null when no matches logged. */
  winRate: number | null;
  /** Current streak: {type, count}. 0 matches → {type:"none", count:0}. */
  streak: { type: "win" | "loss" | "none"; count: number };
}

/**
 * Derive W/L record, win rate and current streak from a match log.
 * Matches are expected newest-first; if played_at is present they are
 * sorted by it (newest first) before the streak is counted.
 */
export function computeStats(matches: MatchRow[]): CardStats {
  const ordered = [...matches].sort((a, b) => {
    const ta = a.played_at ? Date.parse(a.played_at) : NaN;
    const tb = b.played_at ? Date.parse(b.played_at) : NaN;
    if (Number.isNaN(ta) && Number.isNaN(tb)) return (b.id ?? 0) - (a.id ?? 0);
    if (Number.isNaN(ta)) return 1;
    if (Number.isNaN(tb)) return -1;
    // Same timestamp (e.g. rapid logging within one second): newest id first.
    return tb - ta || (b.id ?? 0) - (a.id ?? 0);
  });
  let wins = 0;
  let losses = 0;
  for (const m of ordered) {
    if (m.result === "win") wins++;
    else if (m.result === "loss") losses++;
  }
  const total = wins + losses;
  const winRate = total > 0 ? (wins / total) * 100 : null;

  let streak: CardStats["streak"] = { type: "none", count: 0 };
  if (ordered.length > 0) {
    const first = ordered[0].result;
    let count = 0;
    for (const m of ordered) {
      if (m.result === first) count++;
      else break;
    }
    streak = { type: first, count };
  }
  return { wins, losses, total, winRate, streak };
}

/** "3–1 · 75.0% · W2" style summary line for a card. */
export function statsLine(s: CardStats): string {
  const rate = s.winRate === null ? "—" : `${s.winRate.toFixed(1)}%`;
  const streak =
    s.streak.type === "none"
      ? "no streak"
      : `${s.streak.type === "win" ? "W" : "L"}${s.streak.count}`;
  return `${s.wins}–${s.losses} · ${rate} · ${streak}`;
}
