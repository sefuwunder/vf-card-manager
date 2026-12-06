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
  const label = sourceFile.replace(/\.lrtl$/i, "").split(/[\\/]/).pop() || "Unknown";
  return {
    record: {
      label,
      coreName: null,
      path: null,
      playtimeSeconds: seconds,
      lastPlayed: obj.last_played ? String(obj.last_played) : null,
      sourceFile,
      // A .lrtl carries no core info, so a Lindbergh runtime log cannot be told apart here.
      isLindbergh: false,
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
