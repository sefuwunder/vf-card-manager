import { describe, test, expect } from "bun:test";
import {
  KYU_DAN_LADDER,
  TITLE_TREES,
  titleBand,
  nextRank,
  rankIndex,
  isValidRank,
  computeStats,
  statsLine,
} from "../src/ranks";

describe("rank ladder", () => {
  test("runs 10th Kyu to Master in order", () => {
    expect(KYU_DAN_LADDER[0]).toBe("10th Kyu");
    expect(KYU_DAN_LADDER[9]).toBe("1st Kyu");
    expect(KYU_DAN_LADDER[10]).toBe("1st Dan");
    expect(KYU_DAN_LADDER[19]).toBe("10th Dan");
    expect(KYU_DAN_LADDER[20]).toBe("Master");
    expect(KYU_DAN_LADDER).toHaveLength(21);
  });
  test("nextRank steps and stops at Master", () => {
    expect(nextRank("10th Kyu")).toBe("9th Kyu");
    expect(nextRank("1st Kyu")).toBe("1st Dan");
    expect(nextRank("10th Dan")).toBe("Master");
    expect(nextRank("Master")).toBeNull();
    expect(nextRank("Bogus")).toBeNull();
  });
  test("rankIndex / isValidRank", () => {
    expect(rankIndex("5th Dan")).toBe(14);
    expect(isValidRank("3rd Kyu")).toBe(true);
    expect(isValidRank("Champion")).toBe(false);
  });
});

describe("title trees", () => {
  test("each tree has 7 titles in order", () => {
    expect(TITLE_TREES.defender[0]).toBe("Defender");
    expect(TITLE_TREES.defender[6]).toBe("Liberator");
    expect(TITLE_TREES.hunter[0]).toBe("Hunter");
    expect(TITLE_TREES.hunter[6]).toBe("Destroyer");
    expect(TITLE_TREES.warrior[0]).toBe("Warrior");
    expect(TITLE_TREES.warrior[6]).toBe("Conqueror");
    for (const tree of Object.values(TITLE_TREES)) expect(tree).toHaveLength(7);
  });
  test("titleBand boundaries: <70 defender, 70–80 hunter, >80 warrior", () => {
    expect(titleBand(null)).toBe("defender");
    expect(titleBand(0)).toBe("defender");
    expect(titleBand(69.9)).toBe("defender");
    expect(titleBand(70)).toBe("hunter");
    expect(titleBand(75)).toBe("hunter");
    expect(titleBand(80)).toBe("hunter");
    expect(titleBand(80.01)).toBe("warrior");
    expect(titleBand(100)).toBe("warrior");
  });
});

describe("computeStats", () => {
  test("empty log", () => {
    const s = computeStats([]);
    expect(s).toEqual({
      wins: 0,
      losses: 0,
      total: 0,
      winRate: null,
      streak: { type: "none", count: 0 },
    });
  });
  test("record, win rate and streak from newest first", () => {
    const s = computeStats([
      { result: "win", played_at: "2026-12-05 10:00:00", id: 3 },
      { result: "win", played_at: "2026-12-04 10:00:00", id: 2 },
      { result: "loss", played_at: "2026-12-03 10:00:00", id: 1 },
      { result: "win", played_at: "2026-12-02 10:00:00", id: 0 },
    ]);
    expect(s.wins).toBe(3);
    expect(s.losses).toBe(1);
    expect(s.total).toBe(4);
    expect(s.winRate).toBe(75);
    expect(s.streak).toEqual({ type: "win", count: 2 });
    expect(statsLine(s)).toBe("3–1 · 75.0% · W2");
  });
  test("loss streak", () => {
    const s = computeStats([
      { result: "loss", id: 2 },
      { result: "loss", id: 1 },
      { result: "win", id: 0 },
    ]);
    expect(s.streak).toEqual({ type: "loss", count: 2 });
  });
  test("same-second ties break by newest id", () => {
    const s = computeStats([
      { result: "win", played_at: "2026-12-05 10:00:00", id: 1 },
      { result: "win", played_at: "2026-12-05 10:00:00", id: 2 },
      { result: "loss", played_at: "2026-12-05 10:00:00", id: 3 },
    ]);
    expect(s.streak).toEqual({ type: "loss", count: 1 });
  });
});
