// mr-finster VF recomp settings.ini / log.txt parsers.
// Pure functions — no I/O. Best-effort: these files are the recomp's own
// diagnostics, so unknown lines are kept as a short excerpt, never guessed at.
//
// settings.ini keys the app understands:
//   tutorial_lesson, tutorial_fighter, tutorial_done_<fighter>
//   (e.g. tutorial_done_akira=1). Any other key=value pairs are returned
//   verbatim under `other` so nothing is silently dropped.
// log.txt: counted + scanned for tutorial/renderer mentions; no frame data
// is invented from it.

export interface RecompSettings {
  tutorialLesson: string | null;
  tutorialFighter: string | null;
  tutorialDone: Record<string, string>;
  other: Record<string, string>;
}

export function parseSettingsIni(text: string): RecompSettings {
  const out: RecompSettings = {
    tutorialLesson: null,
    tutorialFighter: null,
    tutorialDone: {},
    other: {},
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#") || line.startsWith("[")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === "tutorial_lesson") out.tutorialLesson = value;
    else if (key === "tutorial_fighter") out.tutorialFighter = value;
    else if (key.startsWith("tutorial_done_")) {
      out.tutorialDone[key.slice("tutorial_done_".length)] = value;
    } else {
      out.other[key] = value;
    }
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
