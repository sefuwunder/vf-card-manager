// mr-finster VF recomp settings.ini / log.txt parsers.
// Pure functions — no I/O. Best-effort: these files are the recomp's own
// diagnostics, so unknown lines are kept as a short excerpt, never guessed at.
//
// The scan mirrors the recomp's own load (src/host/main.cpp):
//   sscanf(line, " %63[a-z0-9_] = %1023[^\r\n]", key, val) == 2
// so keys are lowercase [a-z0-9_] only, " = " separates key and value, and
// pad_mapping lines are collected one per pad instead of collapsed —
// every other key lands in a last-wins map, as the recomp's std::map does.
// settings.ini keys the app understands:
//   settings_version, online_name, online_fighter, roms_folder, language,
//   renderer_3d (0 CPU, 1 GPU, 2 Auto), fullscreen, volume, music_volume,
//   effects_volume, tutorial_lesson, tutorial_fighter,
//   tutorial_done_<fighter> (e.g. tutorial_done_akira=1) — plus the legacy
//   bare tutorial_done, which is Akira's mask from before the other
//   fighters. Any other key=value pairs are returned verbatim under
//   `other` (last wins) and in file order under `entries` (duplicates kept)
//   so nothing is silently dropped.
// log.txt: counted + scanned for tutorial/renderer mentions; no frame data
// is invented from it.

export interface RecompSettings {
  tutorialLesson: string | null;
  tutorialFighter: string | null;
  tutorialDone: Record<string, string>;
  /** Completed lesson numbers (1-12) per fighter, from the bitmasks. */
  tutorialProgress: Record<string, number[]>;
  other: Record<string, string>;
  /** Every parsed key=value pair, in file order — duplicates kept. */
  entries: Array<{ key: string; value: string }>;
  /** pad_mapping lines, one per pad, in file order. */
  padMappings: string[];
  settingsVersion: string | null;
  onlineName: string | null;
  onlineFighter: string | null;
  romsFolder: string | null;
  language: string | null;
  /** Raw renderer_3d value: 0 CPU, 1 GPU, 2 Auto. */
  renderer3d: string | null;
  renderer3dLabel: string | null;
  fullscreen: string | null;
  volume: string | null;
  musicVolume: string | null;
  effectsVolume: string | null;
}

/** 3D renderer names for renderer_3d 0/1/2 (main.cpp: R3D_CPU, R3D_GPU, R3D_AUTO). */
export function renderer3dLabel(v: string | null): string | null {
  if (v === null) return null;
  if (v === "0") return "CPU";
  if (v === "1") return "GPU";
  if (v === "2") return "Auto";
  return `Unknown (${v})`;
}

/**
 * Completed lesson numbers (1-12) for a tutorial_done bitmask (0-4095):
 * bit n set means lesson n+1 is done. Non-numeric masks give no lessons.
 */
export function tutorialProgressFromMask(mask: string): number[] {
  const n = Number.parseInt(mask, 10);
  if (!Number.isFinite(n) || n < 0) return [];
  const done: number[] = [];
  for (let i = 0; i < 12; i++) if (n & (1 << i)) done.push(i + 1);
  return done;
}

// The recomp's scan: optional leading space, a lowercase [a-z0-9_] key,
// " = ", then the rest of the line as the value. Anything else — a
// comment, a [section], an uppercase key — is not a setting.
const SETTINGS_LINE = /^\s*([a-z0-9_]{1,63})\s*=\s*([^\r\n]*)$/;

export function parseSettingsIni(text: string): RecompSettings {
  const out: RecompSettings = {
    tutorialLesson: null,
    tutorialFighter: null,
    tutorialDone: {},
    tutorialProgress: {},
    other: {},
    entries: [],
    padMappings: [],
    settingsVersion: null,
    onlineName: null,
    onlineFighter: null,
    romsFolder: null,
    language: null,
    renderer3d: null,
    renderer3dLabel: null,
    fullscreen: null,
    volume: null,
    musicVolume: null,
    effectsVolume: null,
  };
  // Last-wins map, like the recomp's std::map<string,string> kv.
  const kv = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const m = SETTINGS_LINE.exec(rawLine);
    if (!m) continue;
    const key = m[1];
    // sscanf's %[^\r\n] keeps trailing spaces; the recomp trims the
    // values it uses, so this parser trims too.
    const value = m[2].trim();
    out.entries.push({ key, value });
    if (key === "pad_mapping") {
      out.padMappings.push(value);
      continue;
    }
    kv.set(key, value);
  }
  const get = (key: string): string | null => kv.get(key) ?? null;
  out.settingsVersion = get("settings_version");
  out.onlineName = get("online_name");
  out.onlineFighter = get("online_fighter");
  out.romsFolder = get("roms_folder");
  out.language = get("language");
  out.renderer3d = get("renderer_3d");
  out.renderer3dLabel = renderer3dLabel(out.renderer3d);
  out.fullscreen = get("fullscreen");
  out.volume = get("volume");
  out.musicVolume = get("music_volume");
  out.effectsVolume = get("effects_volume");
  out.tutorialLesson = get("tutorial_lesson");
  out.tutorialFighter = get("tutorial_fighter");
  // The legacy bare tutorial_done is Akira's mask; a per-fighter key
  // for Akira overwrites it, as in the recomp's load order.
  const bareDone = get("tutorial_done");
  if (bareDone !== null) out.tutorialDone.akira = bareDone;
  for (const [key, value] of kv) {
    if (key.startsWith("tutorial_done_")) {
      out.tutorialDone[key.slice("tutorial_done_".length)] = value;
    } else if (
      key !== "tutorial_lesson" &&
      key !== "tutorial_fighter" &&
      key !== "tutorial_done" &&
      key !== "settings_version" &&
      key !== "online_name" &&
      key !== "online_fighter" &&
      key !== "roms_folder" &&
      key !== "language" &&
      key !== "renderer_3d" &&
      key !== "fullscreen" &&
      key !== "volume" &&
      key !== "music_volume" &&
      key !== "effects_volume"
    ) {
      out.other[key] = value;
    }
  }
  for (const [fighter, mask] of Object.entries(out.tutorialDone)) {
    out.tutorialProgress[fighter] = tutorialProgressFromMask(mask);
  }
  return out;
}

export interface RecompLogSummary {
  lines: number;
  datedLines: number;
  tutorialMentions: string[];
  rendererLines: string[];
  /** First few non-empty lines, so the user can see what the log is. */
  head: string[];
}

export function parseRecompLog(text: string): RecompLogSummary {
  const lines = text.split(/\r?\n/);
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const dated = nonEmpty.filter((l) => /^\d{4}-\d{2}-\d{2}/.test(l.trim()));
  const tutorialMentions = nonEmpty
    .filter((l) => /tutorial/i.test(l))
    .slice(0, 10);
  const rendererLines = nonEmpty
    .filter((l) => /renderer|opengl|vulkan|direct3d|fps/i.test(l))
    .slice(0, 10);
  return {
    lines: nonEmpty.length,
    datedLines: dated.length,
    tutorialMentions,
    rendererLines,
    head: nonEmpty.slice(0, 5),
  };
}
