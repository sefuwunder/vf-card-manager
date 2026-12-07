import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import {
  refreshRetroarchRecord,
  refreshAllRetroarch,
  recomputeCardPlaytime,
} from "../src/retroarch-refresh";
import type { Database } from "bun:sqlite";

let dir = "";
let db: Database;

const lrtl = (runtime: string, last: string) =>
  JSON.stringify({ version: "1.0", runtime, last_played: last });
const lpl = (items: Array<Record<string, unknown>>) =>
  JSON.stringify({ version: "1.4.0", items });

function insertRecord(r: {
  label: string;
  sourceFile: string;
  sourcePath: string | null;
  playtimeSeconds: number;
  lastPlayed: string | null;
  cardId?: number | null;
}): number {
  const q = db.query(
    "INSERT INTO retroarch_records (label, core_name, path, playtime_seconds, last_played, source_file, is_lindbergh, source_path, card_id) VALUES (?, NULL, NULL, ?, ?, ?, 0, ?, ?)",
  );
  q.run(r.label, r.playtimeSeconds, r.lastPlayed, r.sourceFile, r.sourcePath, r.cardId ?? null);
  return Number((db.query("SELECT last_insert_rowid() AS id").get() as { id: number }).id);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "vf-refresh-"));
  db = openDb(join(dir, "test.db"));
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("refreshRetroarchRecord (.lrtl)", () => {
  test("re-reads the file and updates playtime + last played, label stays", async () => {
    const file = join(dir, "vf4tuned.lrtl");
    await writeFile(file, lrtl("0:35:25", "2026-12-05 14:30:11"));
    const id = insertRecord({
      label: "Virtua Fighter 4 Tuned",
      sourceFile: "vf4tuned.lrtl",
      sourcePath: file,
      playtimeSeconds: 2125,
      lastPlayed: "2026-12-05 14:30:11",
    });
    await writeFile(file, lrtl("1:00:00", "2026-12-07 12:00:00"));
    const r = await refreshRetroarchRecord(db, id);
    expect(r.status).toBe("updated");
    expect(r.playtimeSeconds).toBe(3600);
    const row = db.query("SELECT * FROM retroarch_records WHERE id = ?").get(id) as {
      label: string;
      playtime_seconds: number;
      last_played: string;
    };
    expect(row.label).toBe("Virtua Fighter 4 Tuned");
    expect(row.playtime_seconds).toBe(3600);
    expect(row.last_played).toBe("2026-12-07 12:00:00");
  });

  test("no remembered location is a reported skip, never a delete", async () => {
    const id = insertRecord({
      label: "Virtua Fighter 2",
      sourceFile: "vf2.lrtl",
      sourcePath: null,
      playtimeSeconds: 100,
      lastPlayed: null,
    });
    const r = await refreshRetroarchRecord(db, id);
    expect(r.status).toBe("no-location");
    const n = (db.query("SELECT COUNT(*) AS n FROM retroarch_records").get() as { n: number }).n;
    expect(n).toBe(1);
  });

  test("a missing file is a reported skip, never a delete", async () => {
    const id = insertRecord({
      label: "Virtua Fighter 2",
      sourceFile: "vf2.lrtl",
      sourcePath: join(dir, "gone.lrtl"),
      playtimeSeconds: 100,
      lastPlayed: null,
    });
    const r = await refreshRetroarchRecord(db, id);
    expect(r.status).toBe("file-missing");
    expect(r.note).toContain("gone.lrtl");
    const n = (db.query("SELECT COUNT(*) AS n FROM retroarch_records").get() as { n: number }).n;
    expect(n).toBe(1);
  });

  test("a linked card's playtime total is recomputed on refresh", async () => {
    const file = join(dir, "vf4tuned.lrtl");
    await writeFile(file, lrtl("0:35:25", "2026-12-05 14:30:11"));
    db.query(
      "INSERT INTO cards (character, ring_name, playtime_seconds) VALUES ('Sarah', 'x', 0)",
    ).run();
    const cardId = Number((db.query("SELECT last_insert_rowid() AS id").get() as { id: number }).id);
    const id = insertRecord({
      label: "Virtua Fighter 4 Tuned",
      sourceFile: "vf4tuned.lrtl",
      sourcePath: file,
      playtimeSeconds: 2125,
      lastPlayed: "2026-12-05 14:30:11",
      cardId,
    });
    recomputeCardPlaytime(db, cardId);
    expect(
      (db.query("SELECT playtime_seconds AS t FROM cards WHERE id = ?").get(cardId) as { t: number }).t,
    ).toBe(2125);
    await writeFile(file, lrtl("2:00:00", "2026-12-07 12:00:00"));
    await refreshRetroarchRecord(db, id);
    expect(
      (db.query("SELECT playtime_seconds AS t FROM cards WHERE id = ?").get(cardId) as { t: number }).t,
    ).toBe(7200);
  });
});

describe("refreshRetroarchRecord (.lpl)", () => {
  test("re-runs the whole-file replace and keeps card links by label", async () => {
    const file = join(dir, "Sega - Naomi.lpl");
    const vf2 = {
      path: "/roms/vf2.bin",
      label: "Virtua Fighter 2",
      core_path: "/cores/gpgx.so",
      core_name: "Genesis Plus GX",
      db_name: "Sega - Mega Drive - Genesis.lpl",
      runtime_hours: 1, runtime_minutes: 0, runtime_seconds: 0,
      last_played_year: 2026, last_played_month: 12, last_played_day: 1,
      last_played_hour: 10, last_played_minute: 0, last_played_second: 0,
    };
    const vf4 = {
      path: "/roms/vf4.bin",
      label: "Virtua Fighter 4 Tuned",
      core_path: "/cores/flycast.so",
      core_name: "Flycast",
      db_name: "Sega - Naomi.lpl",
      runtime_hours: 0, runtime_minutes: 35, runtime_seconds: 25,
      last_played_year: 2026, last_played_month: 12, last_played_day: 5,
      last_played_hour: 14, last_played_minute: 30, last_played_second: 11,
    };
    await writeFile(file, lpl([vf2, vf4]));
    db.query("INSERT INTO cards (character, ring_name, playtime_seconds) VALUES ('Sarah', 'x', 0)").run();
    const cardId = Number((db.query("SELECT last_insert_rowid() AS id").get() as { id: number }).id);
    const id2 = insertRecord({
      label: "Virtua Fighter 2",
      sourceFile: "Sega - Naomi.lpl",
      sourcePath: file,
      playtimeSeconds: 3600,
      lastPlayed: "2026-12-01 10:00:00",
      cardId,
    });
    insertRecord({
      label: "Virtua Fighter 4 Tuned",
      sourceFile: "Sega - Naomi.lpl",
      sourcePath: file,
      playtimeSeconds: 2125,
      lastPlayed: "2026-12-05 14:30:11",
    });
    // Play more VF2, drop nothing.
    await writeFile(file, lpl([{ ...vf2, runtime_hours: 3 }, vf4]));
    const r = await refreshRetroarchRecord(db, id2);
    expect(r.status).toBe("updated");
    expect(r.entries).toBe(2);
    const rows = db.query(
      "SELECT label, playtime_seconds, card_id FROM retroarch_records ORDER BY label",
    ).all() as Array<{ label: string; playtime_seconds: number; card_id: number | null }>;
    expect(rows).toHaveLength(2);
    expect(rows.find((x) => x.label === "Virtua Fighter 2")?.playtime_seconds).toBe(3 * 3600);
    // The card link survived the replace.
    expect(rows.find((x) => x.label === "Virtua Fighter 2")?.card_id).toBe(cardId);
    expect(rows.find((x) => x.label === "Virtua Fighter 4 Tuned")?.card_id).toBeNull();
  });
});

describe("refreshAllRetroarch", () => {
  test("summarises updated vs skipped and reads each playlist once", async () => {
    const lrtlFile = join(dir, "vf4tuned.lrtl");
    await writeFile(lrtlFile, lrtl("1:00:00", "2026-12-07 12:00:00"));
    const lplFile = join(dir, "Sega - Naomi.lpl");
    await writeFile(
      lplFile,
      lpl([
        {
          path: "/roms/vf2.bin",
          label: "Virtua Fighter 2",
          core_path: "/cores/gpgx.so",
          core_name: "Genesis Plus GX",
          db_name: "Sega - Mega Drive - Genesis.lpl",
          runtime_hours: 1, runtime_minutes: 0, runtime_seconds: 0,
          last_played_year: 2026, last_played_month: 12, last_played_day: 1,
          last_played_hour: 10, last_played_minute: 0, last_played_second: 0,
        },
      ]),
    );
    insertRecord({
      label: "Virtua Fighter 4 Tuned",
      sourceFile: "vf4tuned.lrtl",
      sourcePath: lrtlFile,
      playtimeSeconds: 2125,
      lastPlayed: "2026-12-05 14:30:11",
    });
    insertRecord({
      label: "Virtua Fighter 2",
      sourceFile: "Sega - Naomi.lpl",
      sourcePath: lplFile,
      playtimeSeconds: 60,
      lastPlayed: null,
    });
    // Pathless + missing-file records are skipped, not errors.
    insertRecord({
      label: "Virtua Fighter 3",
      sourceFile: "vf3.lrtl",
      sourcePath: null,
      playtimeSeconds: 10,
      lastPlayed: null,
    });
    insertRecord({
      label: "Virtua Fighter 3tb",
      sourceFile: "vf3tb.lrtl",
      sourcePath: join(dir, "gone.lrtl"),
      playtimeSeconds: 10,
      lastPlayed: null,
    });
    const s = await refreshAllRetroarch(db);
    expect(s.updated).toBe(2);
    expect(s.skipped).toBe(2);
    expect(s.notes).toHaveLength(2);
    const rows = db.query("SELECT label, playtime_seconds FROM retroarch_records ORDER BY label").all() as Array<{
      label: string;
      playtime_seconds: number;
    }>;
    expect(rows.find((x) => x.label === "Virtua Fighter 4 Tuned")?.playtime_seconds).toBe(3600);
    expect(rows.find((x) => x.label === "Virtua Fighter 2")?.playtime_seconds).toBe(3600);
  });
});
