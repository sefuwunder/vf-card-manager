// Remembered RetroArch file locations — pure path helpers, no I/O.
// The browser file picker cannot supply a full path, so a record's
// on-disk location comes from these server-side folders plus an optional
// manual path given at import. Existence is checked by the caller
// (server.ts); a path is only ever stored when the file is actually there.

/** Expand a leading "~" or "~/" to the server process home. */
export function expandHome(p: string, home: string): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return home + p.slice(1);
  return p;
}

export interface RetroarchDirs {
  playlistsDir: string;
  logsDir: string;
}

/** The RetroArch defaults, under the server process home. */
export function defaultRetroarchDirs(home: string): RetroarchDirs {
  return {
    playlistsDir: `${home}/.config/retroarch/playlists`,
    logsDir: `${home}/.config/retroarch/logs`,
  };
}

/**
 * Effective folders: the stored settings when set, otherwise the
 * defaults. Stored values may still carry "~" — expanded here. Accepts
 * both the camelCase shape and the DB row's snake_case shape, so a
 * caller passing a row straight from SQLite gets the same answer.
 */
export function effectiveRetroarchDirs(
  stored:
    | { playlistsDir?: string | null; logsDir?: string | null }
    | { playlists_dir?: string | null; logs_dir?: string | null }
    | undefined,
  home: string,
): RetroarchDirs {
  const d = defaultRetroarchDirs(home);
  const row = (stored ?? {}) as Record<string, string | null | undefined>;
  const playlists = row.playlistsDir ?? row.playlists_dir;
  const logs = row.logsDir ?? row.logs_dir;
  return {
    playlistsDir: playlists ? expandHome(playlists, home) : d.playlistsDir,
    logsDir: logs ? expandHome(logs, home) : d.logsDir,
  };
}

/** ".lrtl" logs live under logs_dir, ".lpl" playlists under playlists_dir. */
export function candidateSourcePath(
  fileName: string,
  dirs: RetroarchDirs,
): string {
  const base = /\.lrtl$/i.test(fileName) ? dirs.logsDir : dirs.playlistsDir;
  return `${base.replace(/\/$/, "")}/${fileName}`;
}

/**
 * Resolve an explicit sourcePath given at import. A value ending in "/"
 * or with no file extension is a directory — the file name is joined
 * onto it; anything else is taken as the full file path. (The server
 * also stats the value first, so a real directory without a trailing
 * slash is caught there; this is the no-stat fallback.)
 */
export function resolveExplicitSourcePath(sourcePath: string, fileName: string): string {
  const p = sourcePath.trim();
  const base = p.split(/[\\/]/).pop() ?? "";
  if (p.endsWith("/") || p.endsWith("\\") || !base.includes(".")) {
    return `${p.replace(/[/\\]$/, "")}/${fileName}`;
  }
  return p;
}

/** Short form for display: parent dir + file name ("logs/vf4tuned.lrtl"). */
export function shortSourcePath(p: string): string {
  const parts = p.split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(-2).join("/") : p;
}
