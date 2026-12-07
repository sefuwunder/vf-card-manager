import { describe, test, expect } from "bun:test";
import { ZODIAC_SIGNS, profileFields, isValidSign } from "../src/cards";
import { openDb } from "../src/db";

describe("card profile fields", () => {
  test("twelve zodiac signs", () => {
    expect(ZODIAC_SIGNS).toHaveLength(12);
    expect(ZODIAC_SIGNS[0]).toBe("Aries");
    expect(ZODIAC_SIGNS[11]).toBe("Pisces");
  });

  test("isValidSign accepts blank or a sign, nothing else", () => {
    expect(isValidSign("")).toBe(true);
    expect(isValidSign("Leo")).toBe(true);
    expect(isValidSign("leo")).toBe(false);
    expect(isValidSign("Ophiuchus")).toBe(false);
  });

  test("profileFields keeps the five fields", () => {
    expect(
      profileFields({
        country: "USA",
        favorite_food: "ramen",
        astro_sign: "Leo",
        quote: "Ten years too early.",
        hobby: "arcade runs",
      }),
    ).toEqual({
      country: "USA",
      favoriteFood: "ramen",
      astroSign: "Leo",
      quote: "Ten years too early.",
      hobby: "arcade runs",
    });
  });

  test("profileFields defaults every missing field to blank (old saves)", () => {
    expect(profileFields({ character: "Akira" })).toEqual({
      country: "",
      favoriteFood: "",
      astroSign: "",
      quote: "",
      hobby: "",
    });
    expect(profileFields({ country: 42, quote: null })).toEqual({
      country: "",
      favoriteFood: "",
      astroSign: "",
      quote: "",
      hobby: "",
    });
  });
});

describe("card table migration", () => {
  test("fresh DB has the five profile columns, recomps.installed, vf2_nvram, vf3_nvram", () => {
    const db = openDb(":memory:");
    const cols = new Set(
      (db.query("PRAGMA table_info(cards)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    for (const c of ["country", "favorite_food", "astro_sign", "quote", "hobby"]) {
      expect(cols.has(c)).toBe(true);
    }
    const recompCols = new Set(
      (db.query("PRAGMA table_info(recomps)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    expect(recompCols.has("installed")).toBe(true);
    const tables = new Set(
      (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
        (t) => t.name,
      ),
    );
    expect(tables.has("vf2_nvram")).toBe(true);
    expect(tables.has("vf3_nvram")).toBe(true);
    db.close();
  });
});
