// SQLite storage (bun:sqlite, zero deps). One file, gitignored.
// Secrets (RA key, Cloudflare token/sync key) live here only and are
// NEVER returned by any GET endpoint — /api/state reports presence only.

import { Database } from "bun:sqlite";
import { DEFAULT_RA_GAMES } from "./ra";

/** "VF-0001" style serials, assigned in card-creation order. */
export function formatTrackingNumber(n: number): string {
  return `VF-${String(n).padStart(4, "0")}`;
}

/** Parse "VF-0001" back to 1; null for anything else. */
export function parseTrackingNumber(t: string): number | null {
  const m = /^VF-(\d+)$/.exec(t.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Take the next serial from the dedicated counter. The counter only ever
 * moves forward — deleting a card never gives its number back.
 */
export function nextTrackingNumber(db: Database): string {
  db.query("INSERT INTO card_sequence (id, next) VALUES (1, 1) ON CONFLICT(id) DO NOTHING").run();
  const row = db.query("SELECT next FROM card_sequence WHERE id = 1").get() as { next: number };
  const n = row.next;
  db.query("UPDATE card_sequence SET next = ? WHERE id = 1").run(n + 1);
  return formatTrackingNumber(n);
}

/** Give every card without a serial one, in creation (id) order. */
export function backfillTrackingNumbers(db: Database): number {
  const missing = db
    .query("SELECT id FROM cards WHERE tracking_number IS NULL OR tracking_number = '' ORDER BY id")
    .all() as Array<{ id: number }>;
  for (const c of missing) {
    db.query("UPDATE cards SET tracking_number = ? WHERE id = ?").run(nextTrackingNumber(db), c.id);
  }
  return missing.length;
}

/** Move the counter past n (used after a cloud pull so pulled serials are never re-issued). */
export function bumpSequencePast(db: Database, n: number): void {
  db.query("INSERT INTO card_sequence (id, next) VALUES (1, 1) ON CONFLICT(id) DO NOTHING").run();
  db.query("UPDATE card_sequence SET next = MAX(next, ?) WHERE id = 1").run(n + 1);
}

function ensureCardColumns(db: Database): void {
  const cols = new Set(
    (db.query("PRAGMA table_info(cards)").all() as Array<{ name: string }>).map((c) => c.name),
  );
  const add = (name: string, ddl: string) => {
    if (!cols.has(name)) db.exec(`ALTER TABLE cards ADD COLUMN ${ddl}`);
  };
  add("tracking_number", "tracking_number TEXT");
  add("avatar_file", "avatar_file TEXT NOT NULL DEFAULT ''");
  add("art_file", "art_file TEXT NOT NULL DEFAULT ''");
  add("country", "country TEXT NOT NULL DEFAULT ''");
  add("favorite_food", "favorite_food TEXT NOT NULL DEFAULT ''");
  add("astro_sign", "astro_sign TEXT NOT NULL DEFAULT ''");
  add("quote", "quote TEXT NOT NULL DEFAULT ''");
  add("hobby", "hobby TEXT NOT NULL DEFAULT ''");
}

function ensureRecompColumns(db: Database): void {
  const cols = new Set(
    (db.query("PRAGMA table_info(recomps)").all() as Array<{ name: string }>).map((c) => c.name),
  );
  if (!cols.has("installed")) {
    db.exec("ALTER TABLE recomps ADD COLUMN installed INTEGER NOT NULL DEFAULT 0");
    // Recomps that already have a parsed settings.ini were installed.
    db.exec("UPDATE recomps SET installed = 1 WHERE settings_json IS NOT NULL");
  }
}

function ensureRetroarchColumns(db: Database): void {
  const cols = new Set(
    (db.query("PRAGMA table_info(retroarch_records)").all() as Array<{ name: string }>).map(
      (c) => c.name,
    ),
  );
  if (!cols.has("is_lindbergh")) {
    db.exec("ALTER TABLE retroarch_records ADD COLUMN is_lindbergh INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols.has("source_path")) {
    // On-disk location the file was imported from, so refresh can
    // re-read it without another upload. Local only — never in the
    // cloud payload. NULL for records imported before this existed.
    db.exec("ALTER TABLE retroarch_records ADD COLUMN source_path TEXT");
  }
}

export function openDb(path: string): Database {
  const db = new Database(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      character TEXT NOT NULL,
      ring_name TEXT NOT NULL DEFAULT '',
      rank TEXT NOT NULL DEFAULT '10th Kyu',
      title TEXT NOT NULL DEFAULT '',
      accent TEXT NOT NULL DEFAULT '#c0392b',
      notes TEXT NOT NULL DEFAULT '',
      playtime_seconds INTEGER NOT NULL DEFAULT 0,
      tracking_number TEXT,
      avatar_file TEXT NOT NULL DEFAULT '',
      art_file TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS card_sequence (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      next INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      result TEXT NOT NULL CHECK (result IN ('win','loss')),
      source TEXT NOT NULL DEFAULT 'arcade',
      opponent TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      played_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ra_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL DEFAULT '',
      api_key TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ra_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ra_game_id INTEGER NOT NULL UNIQUE,
      label TEXT NOT NULL,
      system TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS ra_snapshot (
      game_id INTEGER PRIMARY KEY,
      data TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ra_summary (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS retroarch_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      core_name TEXT,
      path TEXT,
      playtime_seconds INTEGER NOT NULL DEFAULT 0,
      last_played TEXT,
      source_file TEXT NOT NULL,
      card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS retroarch_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      playlists_dir TEXT NOT NULL DEFAULT '',
      logs_dir TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS recomps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      settings_json TEXT,
      log_summary TEXT
    );
    CREATE TABLE IF NOT EXISTS lindbergh_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('eeprom','sram','card','gamefile','ini')),
      dvp TEXT NOT NULL DEFAULT '',
      game_label TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS vf2_nvram (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recomp_id INTEGER NOT NULL REFERENCES recomps(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('eeprom','backup1')),
      file_name TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS vf3_nvram (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recomp_id INTEGER NOT NULL REFERENCES recomps(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('eeprom','backup')),
      file_name TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS vfnet_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      game_version INTEGER NOT NULL DEFAULT 0,
      player_id TEXT NOT NULL DEFAULT '',
      last_sync TEXT,
      profile_json TEXT
    );
    CREATE TABLE IF NOT EXISTS vfmania_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      profile_url TEXT NOT NULL,
      profile_json TEXT,
      fetched_at TEXT
    );
    CREATE TABLE IF NOT EXISTS cloud_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      mode TEXT NOT NULL DEFAULT 'direct',
      account_id TEXT NOT NULL DEFAULT '',
      namespace_id TEXT NOT NULL DEFAULT '',
      api_token TEXT NOT NULL DEFAULT '',
      worker_url TEXT NOT NULL DEFAULT '',
      sync_key TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS cloud_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_push TEXT,
      last_pull TEXT
    );
  `);
  db.exec("PRAGMA foreign_keys = ON;");
  ensureCardColumns(db);
  ensureRetroarchColumns(db);
  ensureRecompColumns(db);
  backfillTrackingNumbers(db);
  // Seed the default RA game list once.
  const count = db.query("SELECT COUNT(*) AS n FROM ra_games").get() as { n: number };
  if (count.n === 0) {
    const insert = db.query(
      "INSERT INTO ra_games (ra_game_id, label, system) VALUES (?, ?, ?)",
    );
    for (const g of DEFAULT_RA_GAMES) insert.run(g.id, g.label, g.system);
  } else {
    // Backfill: defaults added in a later version land in installs that
    // already seeded (e.g. VF2 Saturn 14565). INSERT OR IGNORE keeps the
    // user's own edits and never duplicates an existing row.
    const backfill = db.query(
      "INSERT OR IGNORE INTO ra_games (ra_game_id, label, system) VALUES (?, ?, ?)",
    );
    for (const g of DEFAULT_RA_GAMES) backfill.run(g.id, g.label, g.system);
  }
  return db;
}
