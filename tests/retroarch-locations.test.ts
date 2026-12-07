import { describe, test, expect } from "bun:test";
import {
  expandHome,
  defaultRetroarchDirs,
  effectiveRetroarchDirs,
  candidateSourcePath,
  resolveExplicitSourcePath,
  shortSourcePath,
} from "../src/retroarch-locations";

const HOME = "/home/salve";

describe("expandHome", () => {
  test("expands ~ and ~/ to the server home, leaves the rest alone", () => {
    expect(expandHome("~", HOME)).toBe("/home/salve");
    expect(expandHome("~/.config/retroarch/logs", HOME)).toBe("/home/salve/.config/retroarch/logs");
    expect(expandHome("/etc/retroarch", HOME)).toBe("/etc/retroarch");
    expect(expandHome("", HOME)).toBe("");
  });
});

describe("retroarch dirs", () => {
  test("defaults live under ~/.config/retroarch", () => {
    expect(defaultRetroarchDirs(HOME)).toEqual({
      playlistsDir: "/home/salve/.config/retroarch/playlists",
      logsDir: "/home/salve/.config/retroarch/logs",
    });
  });

  test("stored settings win over defaults, with ~ expanded", () => {
    expect(
      effectiveRetroarchDirs({ playlistsDir: "~/ra/playlists", logsDir: "" }, HOME),
    ).toEqual({
      playlistsDir: "/home/salve/ra/playlists",
      logsDir: "/home/salve/.config/retroarch/logs",
    });
    expect(effectiveRetroarchDirs(undefined, HOME)).toEqual(defaultRetroarchDirs(HOME));
    expect(effectiveRetroarchDirs({ playlistsDir: "", logsDir: "" }, HOME)).toEqual(
      defaultRetroarchDirs(HOME),
    );
  });

  test("a DB row's snake_case keys work too (the row is passed straight from SQLite)", () => {
    expect(
      effectiveRetroarchDirs(
        { playlists_dir: "/tmp/playlists", logs_dir: "/tmp/logs" } as never,
        HOME,
      ),
    ).toEqual({ playlistsDir: "/tmp/playlists", logsDir: "/tmp/logs" });
  });

  test("candidate path: .lrtl from logs, .lpl from playlists", () => {
    const dirs = defaultRetroarchDirs(HOME);
    expect(candidateSourcePath("vf4tuned.lrtl", dirs)).toBe(
      "/home/salve/.config/retroarch/logs/vf4tuned.lrtl",
    );
    expect(candidateSourcePath("Sega - Naomi.lpl", dirs)).toBe(
      "/home/salve/.config/retroarch/playlists/Sega - Naomi.lpl",
    );
  });
});

describe("resolveExplicitSourcePath", () => {
  test("a directory (trailing slash or no extension) gets the file name joined", () => {
    expect(resolveExplicitSourcePath("/home/salve/logs/", "vf4tuned.lrtl")).toBe(
      "/home/salve/logs/vf4tuned.lrtl",
    );
    expect(resolveExplicitSourcePath("/home/salve/logs", "vf4tuned.lrtl")).toBe(
      "/home/salve/logs/vf4tuned.lrtl",
    );
  });

  test("a full file path is used as-is", () => {
    expect(
      resolveExplicitSourcePath("/home/salve/.config/retroarch/logs/vf4tuned.lrtl", "vf4tuned.lrtl"),
    ).toBe("/home/salve/.config/retroarch/logs/vf4tuned.lrtl");
  });
});

describe("shortSourcePath", () => {
  test("parent dir + file name", () => {
    expect(shortSourcePath("/home/salve/.config/retroarch/logs/vf4tuned.lrtl")).toBe(
      "logs/vf4tuned.lrtl",
    );
    expect(shortSourcePath("vf4tuned.lrtl")).toBe("vf4tuned.lrtl");
  });
});
