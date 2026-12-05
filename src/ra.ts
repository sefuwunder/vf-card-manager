// RetroAchievements web-API client (server-side fetch only).
// Auth is RA's only transport: z=<username>&y=<api key> query params.
// The key is never logged and never returned by any GET endpoint —
// presence-only booleans in /api/state. 15s timeouts, honest errors.
//
// Verified game IDs (retroachievements.org, 2026-12-05):
//   VF 32X           14304   | VF2 Genesis         92
//   VF3tb Dreamcast   4539   | VF Remix (Saturn) 22577
//   VF Kids (Saturn) 10723   | VF2 (Saturn)      14565
// VF2 Saturn's ID (14565) was confirmed 2026-12-05 from the RA game page
// title and the RANews wiki embed. Never invent an ID.

export const RA_API_BASE = "https://retroachievements.org/API";

export interface RaGame {
  id: number;
  label: string;
  system: string;
}

/** Defaults shipped with the app. The user can add/edit/remove games in the UI. */
export const DEFAULT_RA_GAMES: RaGame[] = [
  { id: 14304, label: "Virtua Fighter (32X)", system: "32X" },
  { id: 92, label: "Virtua Fighter 2 (Genesis)", system: "Genesis" },
  { id: 4539, label: "Virtua Fighter 3tb (Dreamcast)", system: "Dreamcast" },
  { id: 22577, label: "Virtua Fighter Remix (Saturn)", system: "Saturn" },
  { id: 10723, label: "Virtua Fighter Kids (Saturn)", system: "Saturn" },
  { id: 14565, label: "Virtua Fighter 2 (Saturn)", system: "Saturn" },
];

/** RA console ids used by the "discover games" helper (API_GetGameList.php). */
export const RA_CONSOLES: Record<string, number> = {
  Genesis: 1,
  "32X": 10,
  Dreamcast: 23,
  Saturn: 39,
};

export function raUrl(
  endpoint: string,
  username: string,
  apiKey: string,
  extra: Record<string, string | number> = {},
): string {
  const params = new URLSearchParams({
    z: username,
    y: apiKey,
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])),
  });
  return `${RA_API_BASE}/${endpoint}?${params.toString()}`;
}

export class RaError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

async function raFetchJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "vf-card-manager/1.0" },
    });
  } catch (e) {
    throw new RaError(
      `Could not reach retroachievements.org: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new RaError(
        "RetroAchievements rejected the credentials (HTTP " + res.status + "). Check the username and web API key in RA Settings → Keys.",
        res.status,
      );
    }
    throw new RaError(`RetroAchievements returned HTTP ${res.status}.`, res.status);
  }
  try {
    return await res.json();
  } catch {
    throw new RaError("RetroAchievements returned a response that was not JSON.");
  }
}

export interface RaUserSummary {
  username: string;
  totalPoints: number;
  totalSoftcorePoints: number;
  rank: number | null;
  totalRanked: number | null;
  recentAchievements: Array<{
    gameId: number;
    gameTitle: string;
    achievementId: number;
    title: string;
    points: number;
    hardcore: boolean;
    date: string | null;
  }>;
  raw: unknown;
}

/** API_GetUserSummary.php — points, rank, recent unlocks (all games). */
export async function raGetUserSummary(
  username: string,
  apiKey: string,
): Promise<RaUserSummary> {
  const data = (await raFetchJson(
    raUrl("API_GetUserSummary.php", username, apiKey, { u: username, a: 10 }),
  )) as Record<string, unknown>;
  const recentAchievements: RaUserSummary["recentAchievements"] = [];
  const awarded = data.Awarded as Record<string, unknown> | undefined;
  if (awarded) {
    for (const ach of Object.values(awarded)) {
      const a = ach as Record<string, unknown>;
      recentAchievements.push({
        gameId: Number(a.GameID) || 0,
        gameTitle: String(a.GameTitle ?? ""),
        achievementId: Number(a.ID) || 0,
        title: String(a.Title ?? ""),
        points: Number(a.Points) || 0,
        hardcore: a.HardcoreMode === 1 || a.HardcoreMode === "1",
        date: a.DateAwarded ? String(a.DateAwarded) : null,
      });
    }
  }
  return {
    username: String(data.Username ?? username),
    totalPoints: Number(data.TotalPoints) || 0,
    totalSoftcorePoints: Number(data.TotalSoftcorePoints) || 0,
    rank: data.Rank ? Number(data.Rank) : null,
    totalRanked: data.TotalRanked ? Number(data.TotalRanked) : null,
    recentAchievements,
    raw: data,
  };
}

export interface RaGameProgress {
  gameId: number;
  title: string;
  numPossibleAchievements: number;
  numAchieved: number;
  numAchievedHardcore: number;
  scoreAchieved: number;
  possibleScore: number;
  userCompletion: string | null;
  userCompletionHardcore: string | null;
}

/** API_GetGameInfoAndUserProgress.php — per-game progress + achievement list. */
export async function raGetGameProgress(
  username: string,
  apiKey: string,
  gameId: number,
): Promise<RaGameProgress> {
  const data = (await raFetchJson(
    raUrl("API_GetGameInfoAndUserProgress.php", username, apiKey, { u: username, g: gameId }),
  )) as Record<string, unknown>;
  return {
    gameId,
    title: String(data.Title ?? ""),
    numPossibleAchievements: Number(data.NumPossibleAchievements) || 0,
    numAchieved: Number(data.NumAchieved) || 0,
    numAchievedHardcore: Number(data.NumAchievedHardcore) || 0,
    scoreAchieved: Number(data.ScoreAchieved) || 0,
    possibleScore: Number(data.PossibleScore) || 0,
    userCompletion: data.UserCompletion ? String(data.UserCompletion) : null,
    userCompletionHardcore: data.UserCompletionHardcore
      ? String(data.UserCompletionHardcore)
      : null,
  };
}

/** API_GetGameList.php — discover games on a console (find an ID not in the defaults). */
export async function raDiscoverGames(
  username: string,
  apiKey: string,
  consoleId: number,
): Promise<Array<{ id: number; title: string }>> {
  const data = (await raFetchJson(
    raUrl("API_GetGameList.php", username, apiKey, { i: consoleId }),
  )) as unknown;
  if (!Array.isArray(data)) {
    throw new RaError("RetroAchievements returned an unexpected game list.");
  }
  return data
    .map((g) => {
      const game = g as Record<string, unknown>;
      return { id: Number(game.ID), title: String(game.Title ?? "") };
    })
    .filter((g) => Number.isFinite(g.id) && g.id > 0 && g.title);
}
