import { describe, test, expect } from "bun:test";
import {
  parseSettingsIni,
  renderer3dLabel,
  tutorialProgressFromMask,
} from "../src/recomp";

const SAMPLE = `# Virtua Fighter 2 settings (the in-game menu writes these)
settings_version = 5
online_name = salveX
online_fighter = Akira
roms_folder = /games/vf2
language = en
renderer_3d = 2
fullscreen = 1
volume = 80
music_volume = 50
effects_volume = 70
tutorial_lesson = 3
tutorial_fighter = akira
tutorial_done_akira = 7
tutorial_done_pai = 5
pad_mapping = 03000000,First Pad,a:b0,b:b1
pad_mapping = 03000001,Second Pad,a:b0,b:b1
[Controls]
volume = 90
UPPER_KEY = ignored
; a comment
`;

describe("parseSettingsIni", () => {
  test("named fields, tutorial keys, renderer label", () => {
    const s = parseSettingsIni(SAMPLE);
    expect(s.settingsVersion).toBe("5");
    expect(s.onlineName).toBe("salveX");
    expect(s.onlineFighter).toBe("Akira");
    expect(s.romsFolder).toBe("/games/vf2");
    expect(s.language).toBe("en");
    expect(s.renderer3d).toBe("2");
    expect(s.renderer3dLabel).toBe("Auto");
    expect(s.fullscreen).toBe("1");
    expect(s.volume).toBe("90"); // last wins, as the recomp's map does
    expect(s.musicVolume).toBe("50");
    expect(s.effectsVolume).toBe("70");
    expect(s.tutorialLesson).toBe("3");
    expect(s.tutorialFighter).toBe("akira");
    expect(s.tutorialDone).toEqual({ akira: "7", pai: "5" });
    expect(s.tutorialProgress).toEqual({ akira: [1, 2, 3], pai: [1, 3] });
  });

  test("pad_mapping lines are preserved in order, not collapsed", () => {
    const s = parseSettingsIni(SAMPLE);
    expect(s.padMappings).toHaveLength(2);
    expect(s.padMappings[0]).toContain("First Pad");
    expect(s.padMappings[1]).toContain("Second Pad");
    expect(s.other.pad_mapping).toBeUndefined();
    expect(s.entries.filter((e) => e.key === "pad_mapping")).toHaveLength(2);
  });

  test("entries keep every pair in file order, duplicates included", () => {
    const s = parseSettingsIni(SAMPLE);
    expect(s.entries[0]).toEqual({ key: "settings_version", value: "5" });
    expect(s.entries.filter((e) => e.key === "volume")).toEqual([
      { key: "volume", value: "80" },
      { key: "volume", value: "90" },
    ]);
    // Comments, [sections] and uppercase keys are not settings.
    expect(s.entries.some((e) => e.key === "UPPER_KEY")).toBe(false);
    expect(s.entries.some((e) => e.key === "Controls")).toBe(false);
  });

  test("the recomp's scan: spaces around =, values keep their spaces", () => {
    const s = parseSettingsIni("roms_folder=/games/vf2\nonline_name =  salveX  \nkey = a = b\n");
    expect(s.romsFolder).toBe("/games/vf2");
    expect(s.onlineName).toBe("salveX");
    expect(s.other.key).toBe("a = b");
  });

  test("legacy bare tutorial_done is Akira's mask; per-fighter key wins", () => {
    const legacy = parseSettingsIni("tutorial_done = 3\n");
    expect(legacy.tutorialDone).toEqual({ akira: "3" });
    expect(legacy.tutorialProgress).toEqual({ akira: [1, 2] });
    const both = parseSettingsIni("tutorial_done = 3\ntutorial_done_akira = 5\n");
    expect(both.tutorialDone).toEqual({ akira: "5" });
    expect(both.tutorialProgress).toEqual({ akira: [1, 3] });
  });

  test("empty file parses to nulls", () => {
    const s = parseSettingsIni("");
    expect(s.settingsVersion).toBeNull();
    expect(s.tutorialLesson).toBeNull();
    expect(s.entries).toEqual([]);
    expect(s.padMappings).toEqual([]);
    expect(s.other).toEqual({});
  });
});

describe("renderer3dLabel", () => {
  test("0 CPU, 1 GPU, 2 Auto", () => {
    expect(renderer3dLabel("0")).toBe("CPU");
    expect(renderer3dLabel("1")).toBe("GPU");
    expect(renderer3dLabel("2")).toBe("Auto");
    expect(renderer3dLabel(null)).toBeNull();
    expect(renderer3dLabel("9")).toBe("Unknown (9)");
  });
});

describe("tutorialProgressFromMask", () => {
  test("bits map to lesson numbers 1-12", () => {
    expect(tutorialProgressFromMask("0")).toEqual([]);
    expect(tutorialProgressFromMask("1")).toEqual([1]);
    expect(tutorialProgressFromMask("4095")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(tutorialProgressFromMask("abc")).toEqual([]);
    expect(tutorialProgressFromMask("-1")).toEqual([]);
  });
});
