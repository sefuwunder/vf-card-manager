import { describe, test, expect } from "bun:test";
import { makeCode, javaFormat08d, evoPlayerId } from "../src/vanilla";

// Vectors from flyinghead/vfnet's VanillaAccessCodeTest.java (GPL-3.0).
describe("VanillaAccessCode.makeCode", () => {
  test.each([
    [0, "3711192"],
    [1, "3571864"],
    [2, "5093100"],
    [3, "7675387"],
    [4, "3027285"],
    [1999, "3474590"],
    [0x53703357, "7520857"],
  ])("makeCode(%i) = %s", (id, expected) => {
    expect(makeCode(id)).toBe(expected);
  });
  test("always 7 digits, zero-padded", () => {
    for (const id of [0, 1, 42, 123456, 99999999]) {
      expect(makeCode(id)).toMatch(/^\d{7}$/);
    }
  });
});

describe("javaFormat08d", () => {
  test("zero-pads and truncates to 8 chars like Java", () => {
    expect(javaFormat08d(0)).toBe("00000000");
    expect(javaFormat08d(1999)).toBe("00001999");
    expect(javaFormat08d(0x53703357)).toBe("13998621");
    expect(javaFormat08d(-5)).toBe("-0000005");
  });
});

describe("evoPlayerId", () => {
  test("little-endian 24-bit int at card offset 39", () => {
    // bytes 39,40,41 = 0x57, 0x33, 0x53 -> 0x533357
    expect(evoPlayerId(0x57, 0x33, 0x53)).toBe(0x533357);
    expect(evoPlayerId(0, 0, 0)).toBe(0);
  });
});
