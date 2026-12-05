import { describe, test, expect } from "bun:test";
import { parseLpl, parseLrtl, formatPlaytime, isVfEntry } from "../src/retroarch";
import { parseSettingsIni, parseRecompLog } from "../src/recomp";

describe("RetroArch .lpl", () => {
  const lpl = JSON.stringify({
    version: "1.4.0",
    items: [
      {
        path: "/roms/Virtua Fighter 2 (USA).bin",
        label: "Virtua Fighter 2",
        core_path: "/cores/genesis_plus_gx_libretro.so",
        core_name: "Genesis Plus GX",
        db_name: "Sega - Mega Drive - Genesis.lpl",
        crc32: "DEADBEEF",
        runtime_hours: 2, runtime_minutes: 34, runtime_seconds: 5,
        last_played_year: 2026, last_played_month: 11, last_played_day: 30,
        last_played_hour: 21, last_played_minute: 15, last_played_second: 0,
      },
      {
        path: "/roms/Sonic.bin",
        label: "Sonic the Hedgehog",
        core_name: "Genesis Plus GX",
        runtime_hours: 10, runtime_minutes: 0, runtime_seconds: 0,
        last_played_year: 2026, last_played_month: 1, last_played_day: 1,
        last_played_hour: 0, last_played_minute: 0, last_played_second: 0,
      },
    ],
  });

  test("imports VF entries only, with playtime + last played", () => {
    const { records, skipped } = parseLpl(lpl, "Sega - Mega Drive - Genesis.lpl");
    expect(records).toHaveLength(1);
    expect(skipped).toBe(1);
    expect(records[0].label).toBe("Virtua Fighter 2");
    expect(records[0].coreName).toBe("Genesis Plus GX");
    expect(records[0].playtimeSeconds).toBe(2 * 3600 + 34 * 60 + 5);
    expect(records[0].lastPlayed).toBe("2026-11-30 21:15:00");
  });

  test("bad JSON and missing items throw plainly", () => {
    expect(() => parseLpl("nope", "x.lpl")).toThrow(/valid JSON/);
    expect(() => parseLpl("{}", "x.lpl")).toThrow(/items array/);
  });

  test("isVfEntry matches case-insensitively", () => {
    expect(isVfEntry("VIRTUA FIGHTER 3tb")).toBe(true);
    expect(isVfEntry("Virtua Fighter Kids")).toBe(true);
    expect(isVfEntry("Tekken 3")).toBe(false);
  });
});

describe("RetroArch .lrtl", () => {
  test("parses H:MM:SS runtime and last_played", () => {
    const { record } = parseLrtl(
      JSON.stringify({
        version: "1.0",
        runtime: "12:34:56",
        last_played: "2026-12-01 20:00:00",
        play_count: 7,
      }),
      "Virtua Fighter 2 (USA).lrtl",
    );
    expect(record.label).toBe("Virtua Fighter 2 (USA)");
    expect(record.playtimeSeconds).toBe(12 * 3600 + 34 * 60 + 56);
    expect(record.lastPlayed).toBe("2026-12-01 20:00:00");
  });
});

describe("formatPlaytime", () => {
  test("human durations", () => {
    expect(formatPlaytime(0)).toBe("0s");
    expect(formatPlaytime(45)).toBe("45s");
    expect(formatPlaytime(125)).toBe("2m 5s");
    expect(formatPlaytime(9245)).toBe("2h 34m");
  });
});

describe("recomp settings.ini", () => {
  test("tutorial keys + others kept verbatim", () => {
    const s = parseSettingsIni(
      [
        "; vf2-recomp settings",
        "tutorial_lesson=2",
        "tutorial_fighter=akira",
        "tutorial_done_akira=1",
        "tutorial_done_pai=0",
        "resolution=1920x1080",
        "",
      ].join("\n"),
    );
    expect(s.tutorialLesson).toBe("2");
    expect(s.tutorialFighter).toBe("akira");
    expect(s.tutorialDone).toEqual({ akira: "1", pai: "0" });
    expect(s.other).toEqual({ resolution: "1920x1080" });
  });
});

describe("recomp log.txt", () => {
  test("counts lines and surfaces tutorial/renderer mentions", () => {
    const s = parseRecompLog(
      [
        "2026-12-01 10:00:00 starting vf2-recomp",
        "renderer: OpenGL 4.6",
        "tutorial lesson 1 armed",
        "frame 1234",
        "",
      ].join("\n"),
    );
    expect(s.lines).toBe(4);
    expect(s.datedLines).toBe(1);
    expect(s.tutorialMentions).toHaveLength(1);
    expect(s.rendererLines).toHaveLength(1);
  });
});
