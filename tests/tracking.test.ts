// Tracking numbers: assignment, non-reuse after delete, backfill order.
// Uses an in-memory DB via openDb(":memory:").

import { describe, test, expect } from "bun:test";
import { openDb, nextTrackingNumber, backfillTrackingNumbers, formatTrackingNumber, parseTrackingNumber } from "../src/db";

function freshDb() {
  return openDb(":memory:");
}

describe("tracking numbers", () => {
  test("format / parse round-trips", () => {
    expect(formatTrackingNumber(1)).toBe("VF-0001");
    expect(formatTrackingNumber(42)).toBe("VF-0042");
    expect(formatTrackingNumber(12345)).toBe("VF-12345");
    expect(parseTrackingNumber("VF-0001")).toBe(1);
    expect(parseTrackingNumber("VF-0042")).toBe(42);
    expect(parseTrackingNumber("nope")).toBeNull();
    expect(parseTrackingNumber("VF-12x")).toBeNull();
  });

  test("sequential assignment from the counter", () => {
    const db = freshDb();
    expect(nextTrackingNumber(db)).toBe("VF-0001");
    expect(nextTrackingNumber(db)).toBe("VF-0002");
    expect(nextTrackingNumber(db)).toBe("VF-0003");
  });

  test("a deleted card's number is never re-issued", () => {
    const db = freshDb();
    const ins = db.query("INSERT INTO cards (tracking_number, character) VALUES (?, ?)");
    ins.run(nextTrackingNumber(db), "Akira");
    ins.run(nextTrackingNumber(db), "Pai");
    ins.run(nextTrackingNumber(db), "Lau");
    // Delete the middle card (VF-0002) — the counter must not go back.
    db.query("DELETE FROM cards WHERE tracking_number = 'VF-0002'").run();
    expect(nextTrackingNumber(db)).toBe("VF-0004");
    expect(nextTrackingNumber(db)).toBe("VF-0005");
    const left = db.query("SELECT tracking_number FROM cards ORDER BY id").all() as Array<{ tracking_number: string }>;
    expect(left.map((r) => r.tracking_number)).toEqual(["VF-0001", "VF-0003"]);
  });

  test("backfill assigns in creation order and keeps existing numbers", () => {
    const db = freshDb();
    const ins = db.query("INSERT INTO cards (tracking_number, character) VALUES (?, ?)");
    ins.run(null, "Akira");
    ins.run(null, "Pai");
    ins.run(null, "Lau");
    expect(backfillTrackingNumbers(db)).toBe(3);
    const rows = db.query("SELECT character, tracking_number FROM cards ORDER BY id").all() as Array<{
      character: string;
      tracking_number: string;
    }>;
    expect(rows).toEqual([
      { character: "Akira", tracking_number: "VF-0001" },
      { character: "Pai", tracking_number: "VF-0002" },
      { character: "Lau", tracking_number: "VF-0003" },
    ]);
    // A card that already has a number keeps it; only the new one is filled.
    ins.run(null, "Wolf");
    db.query("UPDATE cards SET tracking_number = 'VF-0099' WHERE character = 'Pai'").run();
    expect(backfillTrackingNumbers(db)).toBe(1);
    const wolf = db.query("SELECT tracking_number FROM cards WHERE character = 'Wolf'").get() as { tracking_number: string };
    expect(wolf.tracking_number).toBe("VF-0004");
    const pai = db.query("SELECT tracking_number FROM cards WHERE character = 'Pai'").get() as { tracking_number: string };
    expect(pai.tracking_number).toBe("VF-0099");
  });

  test("openDb backfills cards that predate serials", () => {
    const db = freshDb();
    // Cards inserted without serials (as an older version would leave
    // them) get numbers on the next backfill, in creation order.
    db.query("INSERT INTO cards (character) VALUES ('Akira'), ('Pai')").run();
    expect(backfillTrackingNumbers(db)).toBe(2);
    // A second pass finds nothing left to do.
    expect(backfillTrackingNumbers(db)).toBe(0);
    const rows = db.query("SELECT tracking_number FROM cards ORDER BY id").all() as Array<{ tracking_number: string }>;
    expect(rows.map((r) => r.tracking_number)).toEqual(["VF-0001", "VF-0002"]);
  });
});
