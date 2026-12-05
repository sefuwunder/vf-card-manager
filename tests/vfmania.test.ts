import { describe, test, expect } from "bun:test";
import { parseVfmaniaProfile, vfmaniaProfileUrl } from "../src/vfmania";
import { readFileSync } from "node:fs";

const ko = readFileSync(`${import.meta.dir}/fixtures/vfmania-ko.html`, "utf8");
const en = readFileSync(`${import.meta.dir}/fixtures/vfmania-en.html`, "utf8");

describe("VFMania parser — salveX sample pages (fetched 2026-12-05)", () => {
  test("English page", () => {
    const p = parseVfmaniaProfile(en, "https://vfmania.com/en/players/salveX");
    expect(p).not.toBeNull();
    expect(p!.username).toBe("salveX");
    expect(p!.mainCharacter).toBe("Vanessa Lewis");
    expect(p!.subCharacter).toBe("Sarah Bryant");
    expect(p!.inGameId).toBe("salveX");
    expect(p!.controller).toBe("Pad");
    expect(p!.playSchedule).toBe("Weekday Afternoon");
    expect(p!.region).toBe("United States");
    expect(p!.rank).toBe("10th Kyu");
    expect(p!.rankLevel).toBe(1);
    expect(p!.tagline).toBe("Deep study produces the elixer of life.");
    expect(p!.happyWhen).toBe("quiet sunrises.");
    expect(p!.angryWhen).toBe("hunger.");
    expect(p!.youtube).toBe("https://www.youtube.com/@salveX-salveX");
  });

  test("Korean page (same player, Korean labels/values)", () => {
    const p = parseVfmaniaProfile(ko, "https://vfmania.com/ko/players/salveX");
    expect(p).not.toBeNull();
    expect(p!.username).toBe("salveX");
    expect(p!.mainCharacter).toBe("Vanessa Lewis");
    expect(p!.subCharacter).toBe("Sarah Bryant");
    expect(p!.inGameId).toBe("salveX");
    expect(p!.controller).toBe("패드");
    expect(p!.playSchedule).toBe("평일 오후");
    expect(p!.region).toBe("미국");
    expect(p!.rank).toBe("10급");
    expect(p!.rankLevel).toBe(1);
    expect(p!.tagline).toBe("깊은 연구는 불로장생의 영약을 낳는다.");
    expect(p!.youtube).toBe("https://www.youtube.com/@salveX-salveX");
  });

  test("non-profile HTML returns null (never invent a profile)", () => {
    expect(parseVfmaniaProfile("<html><body>404 Not Found</body></html>", "https://vfmania.com/en/players/nope")).toBeNull();
    expect(parseVfmaniaProfile("", "https://vfmania.com/en/players/nope")).toBeNull();
  });
});

describe("vfmaniaProfileUrl", () => {
  test("username, @username and pasted URLs", () => {
    expect(vfmaniaProfileUrl("salveX")).toBe("https://vfmania.com/en/players/salveX");
    expect(vfmaniaProfileUrl("@salveX")).toBe("https://vfmania.com/en/players/salveX");
    expect(vfmaniaProfileUrl("https://vfmania.com/ko/players/salveX")).toBe(
      "https://vfmania.com/ko/players/salveX",
    );
    expect(vfmaniaProfileUrl("https://vfmania.com/en/players/salveX/")).toBe(
      "https://vfmania.com/en/players/salveX",
    );
  });
});
