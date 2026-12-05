// SQLite storage (bun:sqlite, zero deps). One file, gitignored.
// Secrets (RA key, Cloudflare token/sync key) live here only and are
// NEVER returned by any GET endpoint — /api/state reports presence only.

import { Database } from "bun:sqlite";
import { DEFAULT_RA_GAMES } from "./ra";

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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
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
    CREATE TABLE IF NOT EXISTS recomps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      settings_json TEXT,
      log_summary TEXT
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
