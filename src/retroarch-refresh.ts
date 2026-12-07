// RetroArch refresh — re-read a remembered file from disk and update
// the stored record in place. A missing file or a pathless record is a
// reported skip, never an error and never a delete.

import type { Database } from "bun:sqlite";
import { readFile } from "node:fs/promises";
import { parseLpl, parseLrtl } from "./retroarch";

export type RefreshStatus = "updated" | "no-location" | "file-missing" | "parse-error";

export interface RefreshResult {
  id: number;
  label: string;
  sourceFile: string;
  status: RefreshStatus;
  /** New total for the record (.lrtl) or entries re-imported (.lpl). */
  playtimeSeconds?: number;
  entries?: number;
  note: string;
}

/** Recompute one card's playtime total from its linked records. */
export function recomputeCardPlaytime(db: Database, cardId: number): void {
  const total = db.query(
    "SELECT COALESCE(SUM(playtime_seconds), 0) AS t FROM retroarch_records WHERE card_id = ?",
  ).get(cardId) as { t: number };
  db.query("UPDATE cards SET playtime_seconds = ? WHERE id = ?").run(total.t, cardId);
}

interface RetroarchRow {
  id: number;
  label: string;
  core_name: string | null;
  path: string | null;
  playtime_seconds: number;
  last_played: string | null;
  source_file: string;
  card_id: number | null;
  is_lindbergh: number;
  source_path: string | null;
}

function readRow(db: Database, id: number): RetroarchRow | undefined {
  return db.query("SELECT * FROM retroarch_records WHERE id = ?").get(id) as RetroarchRow | undefined;
}

/** Refresh one record by id. Never throws for a missing file or bad parse — those are statuses. */
export async function refreshRetroarchRecord(db: Database, id: number): Promise<RefreshResult> {
  const row = readRow(db, id);
  if (!row) {
    return { id, label: "", sourceFile: "", status: "file-missing", note: "Record not found." };
  }
  if (!row.source_path) {
    return {
      id,
      label: row.label,
      sourceFile: row.source_file,
      status: "no-location",
      note: "No file location remembered — re-import it once with the location set.",
    };
  }
  let text: string;
  try {
    text = await readFile(row.source_path, "utf-8");
  } catch {
    return {
      id,
      label: row.label,
      sourceFile: row.source_file,
      status: "file-missing",
      note: `File not found at the remembered location: ${row.source_path}`,
    };
  }
  try {
    if (/\.lrtl$/i.test(row.source_file)) {
      // Label stays as stored; only the runtime and last played move.
      const { record } = parseLrtl(text, row.source_file);
      db.query(
        "UPDATE retroarch_records SET playtime_seconds = ?, last_played = ? WHERE id = ?",
      ).run(record.playtimeSeconds, record.lastPlayed, id);
      if (row.card_id) recomputeCardPlaytime(db, row.card_id);
      return {
        id,
        label: row.label,
        sourceFile: row.source_file,
        status: "updated",
        playtimeSeconds: record.playtimeSeconds,
        note: `Refreshed ${row.label}.`,
      };
    }
    if (/\.lpl$/i.test(row.source_file)) {
      const { records, skipped } = parseLpl(text, row.source_file);
      // Whole-file replace, as on import — but keep each record's card
      // link by matching on label, so a refresh never unlinks a card.
      const linked = db.query(
        "SELECT label, card_id FROM retroarch_records WHERE source_file = ? AND card_id IS NOT NULL",
      ).all(row.source_file) as Array<{ label: string; card_id: number }>;
      const linkByLabel = new Map(linked.map((l) => [l.label, l.card_id]));
      const affected = new Set<number>(linked.map((l) => l.card_id));
      db.query("DELETE FROM retroarch_records WHERE source_file = ?").run(row.source_file);
      const insert = db.query(
        "INSERT INTO retroarch_records (label, core_name, path, playtime_seconds, last_played, source_file, is_lindbergh, source_path, card_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const r of records) {
        const cardId = linkByLabel.get(r.label) ?? null;
        insert.run(r.label, r.coreName, r.path, r.playtimeSeconds, r.lastPlayed, r.sourceFile, r.isLindbergh ? 1 : 0, row.source_path, cardId);
        if (cardId) affected.add(cardId);
      }
      for (const cardId of affected) recomputeCardPlaytime(db, cardId);
      return {
        id,
        label: row.label,
        sourceFile: row.source_file,
        status: "updated",
        entries: records.length,
        note:
          records.length > 0
            ? `Refreshed ${row.source_file}: ${records.length} ${records.length === 1 ? "entry" : "entries"}.`
            : `Refreshed ${row.source_file}: no Virtua Fighter entries in the file now.`,
      };
    }
    return {
      id,
      label: row.label,
      sourceFile: row.source_file,
      status: "parse-error",
      note: `${row.source_file} is neither a .lpl nor a .lrtl file.`,
    };
  } catch (e) {
    return {
      id,
      label: row.label,
      sourceFile: row.source_file,
      status: "parse-error",
      note: `${row.source_file}: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/**
 * Refresh every record that has a remembered location. A .lpl file is
 * one record per entry, so refresh-all works off distinct source files
 * to avoid re-reading the same playlist once per row.
 */
export async function refreshAllRetroarch(db: Database): Promise<{
  updated: number;
  skipped: number;
  results: RefreshResult[];
  notes: string[];
}> {
  const rows = db.query(
    "SELECT id, source_file, source_path FROM retroarch_records ORDER BY source_file",
  ).all() as Array<{ id: number; source_file: string; source_path: string | null }>;
  const seenLpl = new Set<string>();
  const results: RefreshResult[] = [];
  let updated = 0;
  let skipped = 0;
  for (const row of rows) {
    if (/\.lpl$/i.test(row.source_file)) {
      if (seenLpl.has(row.source_file)) continue;
      seenLpl.add(row.source_file);
    }
    const r = await refreshRetroarchRecord(db, row.id);
    results.push(r);
    if (r.status === "updated") updated++;
    else skipped++;
  }
  const notes = results.filter((r) => r.status !== "updated").map((r) => r.note);
  return { updated, skipped, results, notes };
}
