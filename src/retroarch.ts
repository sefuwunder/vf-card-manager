// RetroArch .lpl playlist and .lrtl runtime-log parsers.
// Pure functions — no I/O. Covered by tests/retroarch.test.ts.
//
// .lpl (JSON): { version, items: [{ path, label, core_path, core_name,
//   db_name, crc32, runtime_hours, runtime_minutes, runtime_seconds,
//   last_played_year, last_played_month, last_played_day,
//   last_played_hour, last_played_minute, last_played_second }] }
// .lrtl (JSON, from RetroArch runtime_file.c):
//   { version: "1.0", runtime: "H:MM:SS", last_played: "YYYY-MM-DD HH:MM:SS",
//     play_count?, state_slot? }
// Only Virtua Fighter entries are imported; everything else is reported
// as skipped, never stored.
//
// A .lrtl carries no core info and no game label — the label comes from
// the file name, and linuxloader content is named by short game id
// (e.g. vf5), not "Virtua Fighter 5". Short ids are recognised by
// resolveVfShortId and mapped to display labels; the vf5 family
// (vf5/vf5r/vf5fs) is tagged isLindbergh, as it runs on the linuxloader
// core.

import { identifyLindberghGame } from "./lindbergh";

export interface RetroArchRecord {
  label: string;
  coreName: string | null;
  path: string | null;
  playtimeSeconds: number;
  lastPlayed: string | null;
  sourceFile: string;
  /** True when the entry came from the linuxloader core (Sega Lindbergh). */
  isLindbergh: boolean;
}

export function isVfEntry(label: string, extra = ""): boolean {
  return /virtua\s*fighter/i.test(`${label} ${extra}`);
}

/** Short game ids (as in a .lrtl file name) -> display label. */
const VF_SHORT_LABELS: Record<string, string> = {
  vf: "Virtua Fighter",
  vf1: "Virtua Fighter",
  vf2: "Virtua Fighter 2",
  vf3: "Virtua Fighter 3",
  vf3tb: "Virtua Fighter 3tb",
  vf4: "Virtua Fighter 4",
  // "Virtua Fighter 4 Tuned" is the user's own name for the file — the
  // Naomi final revision of VF4 (the Flycast .card game version 2 is
  // "VF4 Final Tuned"). Not Lindbergh: it runs on Naomi, not the
  // linuxloader core.
  vf4tuned: "Virtua Fighter 4 Tuned",
};

/** The vf5 family's short ids — their labels come from lindbergh.ts. */
const VF5_SHORT_IDS = ["vf5", "vf5r", "vf5fs"];

/**
 * Resolve a .lrtl file basename (no directory, no extension) to a VF
 * display label, or null when it is not a known VF short id. The id is
 * matched case-insensitively on the leading token, so region suffixes
 * ("VF5 (USA)") and revision suffixes ("vf5fs-rev-a") are accepted.
 */
export function resolveVfShortId(
  basename: string,
): { label: string; isLindbergh: boolean } | null {
  const token = basename
    .toLowerCase()
    .replace(/\.lrtl$/i, "")
    .split(/[\s(_\-.]+/)[0];
  if (!token) return null;
  if (VF5_SHORT_IDS.includes(token)) {
    const label = identifyLindberghGame(token);
    if (label) return { label, isLindbergh: true };
    return null;
  }
  const label = VF_SHORT_LABELS[token];
  if (label) return { label, isLindbergh: false };
  return null;
}

/** A playlist entry belongs to the linuxloader core when its core path or db name says Lindbergh. */
export function isLindberghEntry(corePath: string, dbName: string): boolean {
  return /linuxloader/i.test(corePath) || /lindbergh/i.test(dbName);
}

function runtimePartsToSeconds(h: unknown, m: unknown, s: unknown): number {
  const hours = Number(h) || 0;
  const minutes = Number(m) || 0;
  const seconds = Number(s) || 0;
  return hours * 3600 + minutes * 60 + seconds;
}

function lastPlayedFromParts(item: Record<string, unknown>): string | null {
  const y = Number(item.last_played_year);
  const mo = Number(item.last_played_month);
  const d = Number(item.last_played_day);
  if (!y || !mo || !d) return null;
  const hh = String(Number(item.last_played_hour) || 0).padStart(2, "0");
  const mm = String(Number(item.last_played_minute) || 0).padStart(2, "0");
  const ss = String(Number(item.last_played_second) || 0).padStart(2, "0");
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")} ${hh}:${mm}:${ss}`;
}

export interface LplResult {
  records: RetroArchRecord[];
  skipped: number;
}

/** Parse a .lpl playlist, keeping VF entries only. */
export function parseLpl(text: string, sourceFile: string): LplResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error(`Not valid JSON: ${sourceFile}`);
  }
  const items = (doc as { items?: unknown[] })?.items;
  if (!Array.isArray(items)) throw new Error(`No items array in ${sourceFile}`);
  const records: RetroArchRecord[] = [];
  let skipped = 0;
  for (const raw of items) {
    const item = raw as Record<string, unknown>;
    const label = String(item.label ?? "");
    const dbName = String(item.db_name ?? "");
    const path = String(item.path ?? "");
    if (!isVfEntry(label, `${dbName} ${path}`)) {
      skipped++;
      continue;
    }
    records.push({
      label: label || path.split(/[\\/]/).pop() || "Unknown",
      coreName: item.core_name ? String(item.core_name) : null,
      path: path || null,
      playtimeSeconds: runtimePartsToSeconds(
        item.runtime_hours,
        item.runtime_minutes,
        item.runtime_seconds,
      ),
      lastPlayed: lastPlayedFromParts(item),
      sourceFile,
      isLindbergh: isLindberghEntry(String(item.core_path ?? ""), dbName),
    });
  }
  return { records, skipped };
}

export interface LrtlResult {
  record: RetroArchRecord;
}

/** Parse a .lrtl runtime log. The game label comes from the file name. */
export function parseLrtl(text: string, sourceFile: string): LrtlResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error(`Not valid JSON: ${sourceFile}`);
  }
  const obj = doc as Record<string, unknown>;
  const runtime = String(obj.runtime ?? "0:00:00");
  const parts = runtime.split(":").map((p) => Number(p) || 0);
  let seconds = 0;
  if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  else if (parts.length === 2) seconds = parts[0] * 60 + parts[1];
  else if (parts.length === 1) seconds = parts[0];
  const rawLabel = sourceFile.replace(/\.lrtl$/i, "").split(/[\\/]/).pop() || "Unknown";
  // Short ids resolve to display labels ("vf5" -> "Virtua Fighter 5");
  // anything else keeps its file-name label and the server's VF filter
  // decides whether it is imported.
  const resolved = resolveVfShortId(rawLabel);
  return {
    record: {
      label: resolved?.label ?? rawLabel,
      coreName: null,
      path: null,
      playtimeSeconds: seconds,
      lastPlayed: obj.last_played ? String(obj.last_played) : null,
      sourceFile,
      isLindbergh: resolved?.isLindbergh ?? false,
    },
  };
}

/** "2h 34m" / "45m" style playtime for display. */
export function formatPlaytime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
