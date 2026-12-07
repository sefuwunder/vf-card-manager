// VF Card Manager — standalone Bun + zero-dependency app.
// Personal VF access cards, match log, RetroAchievements sync, RetroArch
// import, mr-finster recomp tracking, Flycast VF.Net sync, VFMania import,
// Cloudflare KV cloud save, JSON export. Single-page UI, no fake data.
// Run: bun server.ts  (port 3047, 127.0.0.1)

import { openDb, nextTrackingNumber, parseTrackingNumber, bumpSequencePast, backfillTrackingNumbers } from "./src/db";
import {
  validateImageUpload,
  validateCloudImage,
  mimeToExt,
  extToMime,
  type CloudImage,
} from "./src/images";
import { computeStats, isValidRank, KYU_DAN_LADDER, TITLE_TREES } from "./src/ranks";
import { makeCode } from "./src/vanilla";
import { parseVfmaniaProfile, vfmaniaProfileUrl } from "./src/vfmania";
import {
  parseVfnetPlayer,
  isVfnetNotFound,
  vfnetPlayerUrl,
  VFNET_BASE,
  VFNET_GAME_NAMES,
} from "./src/vfnet";
import { parseLpl, parseLrtl, formatPlaytime } from "./src/retroarch";
import {
  expandHome,
  effectiveRetroarchDirs,
  candidateSourcePath,
  resolveExplicitSourcePath,
} from "./src/retroarch-locations";
import {
  refreshRetroarchRecord,
  refreshAllRetroarch,
  recomputeCardPlaytime,
} from "./src/retroarch-refresh";
import {
  decodeEeprom,
  decodeSram,
  decodeCard,
  parseLindberghFile,
  parseLindberghIni,
  gameForDvp,
  dvpFromFileName,
} from "./src/lindbergh";
import { parseSettingsIni, parseRecompLog } from "./src/recomp";
import { profileFields, isValidSign } from "./src/cards";
import { decodeVf2Backup, decodeVf2Eeprom, vf2NvramKind } from "./src/vf2nvram";
import { decodeVf3Backup, decodeVf3Eeprom, vf3NvramKind } from "./src/vf3nvram";
import {
  raGetUserSummary,
  raGetGameProgress,
  raDiscoverGames,
  RaError,
  RA_CONSOLES,
} from "./src/ra";
import {
  buildCloudPayload,
  parseCloudPayload,
  cloudPush,
  cloudPull,
  cloudDelete,
  CloudError,
  WORKER_SNIPPET,
  CLOUD_KEY,
  type CloudTransport,
  type CloudImageEntry,
} from "./src/cloudflare";
import { mkdir, unlink, stat, access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = 3047;
const DB_PATH = `${import.meta.dir}/vf-card-manager.db`;
const IMAGE_DIR = `${import.meta.dir}/data/card-images`;
/** Home of the server process — RetroArch folder defaults live under it. */
const SERVER_HOME = homedir();
await mkdir(IMAGE_DIR, { recursive: true });
const db = openDb(DB_PATH);

const MATCH_SOURCES = [
  "VF1 recomp",
  "VF2 recomp",
  "VF3 recomp",
  "VF4 recomp",
  "RetroArch",
  "arcade",
  "console",
  "Flycast VF.Net",
] as const;

const ALL_TITLES = [
  ...TITLE_TREES.defender,
  ...TITLE_TREES.hunter,
  ...TITLE_TREES.warrior,
];

type Json = Record<string, unknown>;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function err(message: string, status = 400): Response {
  return json({ ok: false, error: message }, status);
}

async function readJson(req: Request): Promise<Json> {
  try {
    const body = (await req.json()) as Json;
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** The five profile fields of a card request body (camelCase, like ringName). */
function bodyProfile(b: Json): {
  country: string;
  favoriteFood: string;
  astroSign: string;
  quote: string;
  hobby: string;
} {
  return {
    country: str(b.country),
    favoriteFood: str(b.favoriteFood),
    astroSign: str(b.astroSign),
    quote: str(b.quote),
    hobby: str(b.hobby),
  };
}

// ---------------------------------------------------------------- state

function getState() {
  const cards = db
    .query("SELECT * FROM cards ORDER BY character COLLATE NOCASE")
    .all() as Array<Record<string, unknown>>;
  const matches = db
    .query("SELECT * FROM matches ORDER BY played_at DESC, id DESC LIMIT 200")
    .all() as Array<Record<string, unknown>>;
  const byCard = new Map<number, Array<{ result: "win" | "loss"; played_at: string; id: number }>>();
  for (const m of db.query("SELECT card_id, result, played_at, id FROM matches").all() as Array<{
    card_id: number;
    result: string;
    played_at: string;
    id: number;
  }>) {
    const list = byCard.get(m.card_id) ?? [];
    list.push({ result: m.result as "win" | "loss", played_at: m.played_at, id: m.id });
    byCard.set(m.card_id, list);
  }
  const cardsWithStats = cards.map((c) => ({
    ...c,
    avatarUrl: c.avatar_file ? `/api/card-images/${c.avatar_file}` : null,
    artUrl: c.art_file ? `/api/card-images/${c.art_file}` : null,
    stats: computeStats(byCard.get(Number(c.id)) ?? []),
  }));

  const raSettings = db.query("SELECT username, api_key FROM ra_settings WHERE id = 1").get() as
    | { username: string; api_key: string }
    | undefined;
  const raGames = db.query("SELECT * FROM ra_games ORDER BY label").all();
  const raSummary = db.query("SELECT data, fetched_at FROM ra_summary WHERE id = 1").get() as
    | { data: string; fetched_at: string }
    | undefined;
  const raSnapshots = db.query("SELECT game_id, data, fetched_at FROM ra_snapshot").all() as Array<{
    game_id: number;
    data: string;
    fetched_at: string;
  }>;

  const cloud = db.query("SELECT * FROM cloud_settings WHERE id = 1").get() as
    | Record<string, unknown>
    | undefined;
  const cloudState = db.query("SELECT * FROM cloud_state WHERE id = 1").get() as
    | Record<string, unknown>
    | undefined;

  return {
    ok: true,
    cards: cardsWithStats,
    matches,
    ra: {
      username: raSettings?.username ?? "",
      hasApiKey: Boolean(raSettings?.api_key),
      games: raGames,
      summary: raSummary ? { ...JSON.parse(raSummary.data), fetchedAt: raSummary.fetched_at } : null,
      snapshots: Object.fromEntries(
        raSnapshots.map((s) => [s.game_id, { ...JSON.parse(s.data), fetchedAt: s.fetched_at }]),
      ),
      consoles: RA_CONSOLES,
    },
    retroarch: db.query("SELECT * FROM retroarch_records ORDER BY label").all(),
    retroarchSettings: (() => {
      const row = db.query(
        "SELECT playlists_dir, logs_dir FROM retroarch_settings WHERE id = 1",
      ).get() as { playlists_dir: string; logs_dir: string } | undefined;
      return effectiveRetroarchDirs(
        row ? { playlistsDir: row.playlists_dir, logsDir: row.logs_dir } : undefined,
        SERVER_HOME,
      );
    })(),
    lindbergh: db.query("SELECT * FROM lindbergh_records ORDER BY file_name").all(),
    recomps: db.query("SELECT * FROM recomps ORDER BY name").all(),
    vf2nvram: db.query("SELECT * FROM vf2_nvram ORDER BY file_name").all(),
    vf3nvram: db.query("SELECT * FROM vf3_nvram ORDER BY file_name").all(),
    vfnetCards: db.query("SELECT * FROM vfnet_cards ORDER BY file_name").all(),
    vfmania: db.query("SELECT * FROM vfmania_links ORDER BY username").all(),
    cloud: {
      mode: cloud?.mode ?? "direct",
      accountId: cloud?.account_id ?? "",
      namespaceId: cloud?.namespace_id ?? "",
      hasApiToken: Boolean(cloud?.api_token),
      workerUrl: cloud?.worker_url ?? "",
      hasSyncKey: Boolean(cloud?.sync_key),
      lastPush: cloudState?.last_push ?? null,
      lastPull: cloudState?.last_pull ?? null,
      key: CLOUD_KEY,
    },
    meta: {
      ranks: KYU_DAN_LADDER,
      titles: TITLE_TREES,
      matchSources: MATCH_SOURCES,
      vfnetBase: VFNET_BASE,
      vfnetGames: VFNET_GAME_NAMES,
    },
  };
}

// ---------------------------------------------------------------- helpers

function cloudTransport(): CloudTransport {
  const c = db.query("SELECT * FROM cloud_settings WHERE id = 1").get() as
    | Record<string, string>
    | undefined;
  if (!c) throw new CloudError("Cloud save is not configured.");
  return {
    kind: c.mode === "worker" ? "worker" : "direct",
    accountId: c.account_id,
    namespaceId: c.namespace_id,
    apiToken: c.api_token,
    workerUrl: c.worker_url,
    syncKey: c.sync_key,
  };
}

function collectPayload(images: CloudImageEntry[] = []) {
  return buildCloudPayload({
    cards: db.query("SELECT * FROM cards").all(),
    matches: db.query("SELECT * FROM matches").all(),
    vfnetCards: db.query("SELECT * FROM vfnet_cards").all(),
    vfmaniaLinks: db.query("SELECT * FROM vfmania_links").all(),
    playtime: db.query("SELECT * FROM retroarch_records").all(),
    images,
  });
}

/** Card image files live under data/card-images/ (gitignored). */
function imageFileName(cardId: number, kind: "avatar" | "art", ext: string): string {
  return `card-${cardId}-${kind}.${ext}`;
}

async function removeImageFile(file: unknown): Promise<void> {
  if (typeof file !== "string" || !file) return;
  if (!/^card-\d+-(avatar|art)\.(jpg|png|gif|webp)$/.test(file)) return;
  try {
    await unlink(`${IMAGE_DIR}/${file}`);
  } catch {
    // already gone — fine
  }
}

/**
 * Validate the images block a push request carries (prepared in the
 * browser: stills downscaled to JPEG, animated images in original form).
 * Total base64 across all images is capped to stay well inside KV's
 * 25 MiB value limit.
 */
function validatePushImages(raw: unknown): CloudImageEntry[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('Push "images" must be a list.');
  const out: CloudImageEntry[] = [];
  let totalB64 = 0;
  for (const entry of raw as Array<Record<string, unknown>>) {
    if (!entry || typeof entry !== "object") throw new Error("Push image entry is not an object.");
    if (!Number.isFinite(Number(entry.cardId)) || typeof entry.trackingNumber !== "string") {
      throw new Error("Push image entry is missing its card id or tracking number.");
    }
    const clean = (v: unknown): CloudImage | null => {
      if (v === null || v === undefined) return null;
      const { mime, animated } = validateCloudImage(v);
      const data = String((v as Record<string, unknown>).data);
      totalB64 += data.length;
      return { mime, data, animated };
    };
    out.push({
      cardId: Number(entry.cardId),
      trackingNumber: String(entry.trackingNumber),
      avatar: clean(entry.avatar),
      art: clean(entry.art),
    });
  }
  if (totalB64 > 20 * 1024 * 1024) {
    throw new Error("Cloud images total over 20 MiB of base64 — remove some card art and push again.");
  }
  return out;
}

/** Decode one validated cloud image entry into bytes ready to store as a file. */
function decodeCloudImageEntry(entry: CloudImageEntry, kind: "avatar" | "art"): {
  bytes: Uint8Array;
  ext: string;
} | null {
  const img = entry[kind];
  if (!img) return null;
  const { bytes, mime } = validateCloudImage(img);
  return { bytes, ext: mimeToExt(mime) };
}

// ---------------------------------------------------------------- routes

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // Static UI
  if (path === "/" && method === "GET") {
    const file = Bun.file(`${import.meta.dir}/public/index.html`);
    return new Response(file, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  if (path === "/api/state" && method === "GET") return json(getState());

  // ---- cards
  if (path === "/api/cards" && method === "POST") {
    const b = await readJson(req);
    const character = str(b.character).trim();
    if (!character) return err("Character is required.");
    const rank = str(b.rank, "10th Kyu");
    if (!isValidRank(rank)) return err(`Unknown rank: ${rank}`);
    const title = str(b.title);
    if (title && !ALL_TITLES.includes(title)) return err(`Unknown title: ${title}`);
    const profile = bodyProfile(b);
    if (!isValidSign(profile.astroSign)) return err(`Unknown astrological sign: ${profile.astroSign}`);
    const trackingNumber = nextTrackingNumber(db);
    const id = db
      .query(
        "INSERT INTO cards (tracking_number, character, ring_name, rank, title, accent, notes, playtime_seconds, country, favorite_food, astro_sign, quote, hobby) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        trackingNumber,
        character,
        str(b.ringName).trim(),
        rank,
        title,
        str(b.accent, "#c0392b") || "#c0392b",
        str(b.notes),
        num(b.playtimeSeconds),
        profile.country.trim(),
        profile.favoriteFood.trim(),
        profile.astroSign,
        profile.quote.trim(),
        profile.hobby.trim(),
      ).lastInsertRowid;
    return json({ ok: true, id, trackingNumber });
  }
  const cardMatch = path.match(/^\/api\/cards\/(\d+)$/);
  if (cardMatch && method === "PATCH") {
    const b = await readJson(req);
    const id = Number(cardMatch[1]);
    const cur = db.query("SELECT * FROM cards WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur) return err("Card not found.", 404);
    const rank = b.rank === undefined ? cur.rank : str(b.rank);
    if (!isValidRank(String(rank))) return err(`Unknown rank: ${rank}`);
    const title = b.title === undefined ? cur.title : str(b.title);
    if (title && !ALL_TITLES.includes(title)) return err(`Unknown title: ${title}`);
    const astroSign = b.astroSign === undefined ? cur.astro_sign : str(b.astroSign);
    if (!isValidSign(String(astroSign))) return err(`Unknown astrological sign: ${astroSign}`);
    // tracking_number is assigned at creation and PATCH never touches it —
    // any value sent in the body is ignored.
    db.query(
      "UPDATE cards SET character = ?, ring_name = ?, rank = ?, title = ?, accent = ?, notes = ?, playtime_seconds = ?, country = ?, favorite_food = ?, astro_sign = ?, quote = ?, hobby = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(
      b.character === undefined ? cur.character : str(b.character).trim(),
      b.ringName === undefined ? cur.ring_name : str(b.ringName).trim(),
      rank,
      title,
      b.accent === undefined ? cur.accent : str(b.accent) || "#c0392b",
      b.notes === undefined ? cur.notes : str(b.notes),
      b.playtimeSeconds === undefined ? cur.playtime_seconds : num(b.playtimeSeconds),
      b.country === undefined ? cur.country : str(b.country).trim(),
      b.favoriteFood === undefined ? cur.favorite_food : str(b.favoriteFood).trim(),
      b.astroSign === undefined ? cur.astro_sign : str(b.astroSign),
      b.quote === undefined ? cur.quote : str(b.quote).trim(),
      b.hobby === undefined ? cur.hobby : str(b.hobby).trim(),
      id,
    );
    return json({ ok: true });
  }
  if (cardMatch && method === "DELETE") {
    const id = Number(cardMatch[1]);
    const card = db.query("SELECT avatar_file, art_file FROM cards WHERE id = ?").get(id) as
      | { avatar_file: string; art_file: string }
      | undefined;
    db.query("DELETE FROM matches WHERE card_id = ?").run(id);
    db.query("DELETE FROM cards WHERE id = ?").run(id);
    if (card) {
      await removeImageFile(card.avatar_file);
      await removeImageFile(card.art_file);
    }
    return json({ ok: true });
  }

  // ---- card images (avatar + background card art)
  const imgMatch = path.match(/^\/api\/cards\/(\d+)\/(avatar|art)$/);
  if (imgMatch && method === "GET") {
    const id = Number(imgMatch[1]);
    const kind = imgMatch[2] as "avatar" | "art";
    const card = db.query("SELECT avatar_file, art_file FROM cards WHERE id = ?").get(id) as
      | { avatar_file: string; art_file: string }
      | undefined;
    const file = kind === "avatar" ? card?.avatar_file : card?.art_file;
    if (!file) return err("No image saved for this card.", 404);
    const f = Bun.file(`${IMAGE_DIR}/${file}`);
    if (!(await f.exists())) return err("Image file is missing on disk.", 404);
    return new Response(f, {
      headers: { "content-type": extToMime(file.split(".").pop() ?? "") },
    });
  }
  if (imgMatch && method === "POST") {
    const id = Number(imgMatch[1]);
    const kind = imgMatch[2] as "avatar" | "art";
    const card = db.query("SELECT avatar_file, art_file FROM cards WHERE id = ?").get(id) as
      | { avatar_file: string; art_file: string }
      | undefined;
    if (!card) return err("Card not found.", 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return err("Choose an image file.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let ext: string;
    try {
      ext = validateImageUpload(bytes);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
    const fileName = imageFileName(id, kind, ext);
    const oldFile = kind === "avatar" ? card.avatar_file : card.art_file;
    if (oldFile && oldFile !== fileName) await removeImageFile(oldFile);
    await Bun.write(`${IMAGE_DIR}/${fileName}`, bytes);
    db.query(`UPDATE cards SET ${kind}_file = ? WHERE id = ?`).run(fileName, id);
    return json({ ok: true, file: fileName, url: `/api/cards/${id}/${kind}` });
  }
  if (imgMatch && method === "DELETE") {
    const id = Number(imgMatch[1]);
    const kind = imgMatch[2] as "avatar" | "art";
    const card = db.query("SELECT avatar_file, art_file FROM cards WHERE id = ?").get(id) as
      | { avatar_file: string; art_file: string }
      | undefined;
    if (!card) return err("Card not found.", 404);
    const oldFile = kind === "avatar" ? card.avatar_file : card.art_file;
    await removeImageFile(oldFile);
    db.query(`UPDATE cards SET ${kind}_file = '' WHERE id = ?`).run(id);
    return json({ ok: true });
  }
  // Direct file serve (used by the UI via the avatarUrl/artUrl in /api/state).
  const imgFileMatch = path.match(/^\/api\/card-images\/(card-\d+-(?:avatar|art)\.(?:jpg|png|gif|webp))$/);
  if (imgFileMatch && method === "GET") {
    const f = Bun.file(`${IMAGE_DIR}/${imgFileMatch[1]}`);
    if (!(await f.exists())) return err("Image not found.", 404);
    return new Response(f, {
      headers: { "content-type": extToMime(imgFileMatch[1].split(".").pop() ?? "") },
    });
  }

  // ---- JSON export (VF.NET-compatible field set)
  const exportMatch = path.match(/^\/api\/cards\/(\d+)\/export$/);
  if (exportMatch && method === "GET") {
    const id = Number(exportMatch[1]);
    const card = db.query("SELECT * FROM cards WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!card) return err("Card not found.", 404);
    const ms = db.query("SELECT result FROM matches WHERE card_id = ?").all(id) as Array<{
      result: string;
    }>;
    const stats = computeStats(ms.map((m) => ({ result: m.result as "win" | "loss" })));
    const doc = {
      name: card.ring_name || card.character,
      trackingNumber: card.tracking_number ?? null,
      favoriteCharacters: [card.character],
      onlineRank: card.rank,
      worldStageRank: card.title || card.rank,
      playtimeSeconds: card.playtime_seconds,
      playtime: formatPlaytime(Number(card.playtime_seconds) || 0),
      wins: stats.wins,
      losses: stats.losses,
      winRate: stats.winRate,
      notes: card.notes,
      country: card.country ?? "",
      favoriteFood: card.favorite_food ?? "",
      astroSign: card.astro_sign ?? "",
      quote: card.quote ?? "",
      hobby: card.hobby ?? "",
    };
    return new Response(JSON.stringify(doc, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="vf-card-${String(card.character).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json"`,
      },
    });
  }

  // ---- matches
  if (path === "/api/matches" && method === "POST") {
    const b = await readJson(req);
    const cardId = num(b.cardId);
    const result = str(b.result);
    const source = str(b.source, "arcade");
    if (!cardId || !db.query("SELECT id FROM cards WHERE id = ?").get(cardId)) {
      return err("Card not found.", 404);
    }
    if (result !== "win" && result !== "loss") return err("Result must be win or loss.");
    if (!(MATCH_SOURCES as readonly string[]).includes(source)) return err(`Unknown source: ${source}`);
    const id = db
      .query(
        "INSERT INTO matches (card_id, result, source, opponent, note, played_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        cardId,
        result,
        source,
        str(b.opponent).trim(),
        str(b.note),
        str(b.playedAt) || new Date().toISOString().slice(0, 19).replace("T", " "),
      ).lastInsertRowid;
    return json({ ok: true, id });
  }
  const matchDel = path.match(/^\/api\/matches\/(\d+)$/);
  if (matchDel && method === "DELETE") {
    db.query("DELETE FROM matches WHERE id = ?").run(Number(matchDel[1]));
    return json({ ok: true });
  }

  // ---- RetroAchievements
  if (path === "/api/ra/settings" && method === "POST") {
    const b = await readJson(req);
    const username = str(b.username).trim();
    const apiKey = str(b.apiKey).trim();
    db.query(
      "INSERT INTO ra_settings (id, username, api_key) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET username = excluded.username, api_key = CASE WHEN excluded.api_key = '' THEN ra_settings.api_key ELSE excluded.api_key END",
    ).run(username, apiKey);
    const saved = db.query("SELECT api_key FROM ra_settings WHERE id = 1").get() as
      | { api_key: string }
      | undefined;
    return json({ ok: true, username, hasApiKey: Boolean(saved?.api_key) });
  }
  if (path === "/api/ra/sync" && method === "POST") {
    const s = db.query("SELECT username, api_key FROM ra_settings WHERE id = 1").get() as
      | { username: string; api_key: string }
      | undefined;
    if (!s?.username || !s?.api_key) {
      return err("RetroAchievements is not set up yet — save your RA username and web API key first (RA Settings → Keys).", 409);
    }
    try {
      const summary = await raGetUserSummary(s.username, s.api_key);
      db.query(
        "INSERT INTO ra_summary (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, fetched_at = datetime('now')",
      ).run(JSON.stringify(summary));
      const games = db.query("SELECT ra_game_id FROM ra_games WHERE enabled = 1").all() as Array<{
        ra_game_id: number;
      }>;
      const results: Array<Record<string, unknown>> = [];
      for (const g of games) {
        try {
          const progress = await raGetGameProgress(s.username, s.api_key, g.ra_game_id);
          db.query(
            "INSERT INTO ra_snapshot (game_id, data) VALUES (?, ?) ON CONFLICT(game_id) DO UPDATE SET data = excluded.data, fetched_at = datetime('now')",
          ).run(g.ra_game_id, JSON.stringify(progress));
          results.push({ gameId: g.ra_game_id, ok: true, ...progress });
        } catch (e) {
          results.push({ gameId: g.ra_game_id, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return json({ ok: true, summary, games: results });
    } catch (e) {
      if (e instanceof RaError) return err(e.message, 502);
      return err(e instanceof Error ? e.message : String(e), 502);
    }
  }
  if (path === "/api/ra/games" && method === "POST") {
    const b = await readJson(req);
    const raGameId = num(b.raGameId);
    if (!raGameId || raGameId <= 0) return err("A numeric RetroAchievements game ID is required.");
    db.query(
      "INSERT INTO ra_games (ra_game_id, label, system) VALUES (?, ?, ?) ON CONFLICT(ra_game_id) DO UPDATE SET label = excluded.label, system = excluded.system, enabled = 1",
    ).run(raGameId, str(b.label, `Game ${raGameId}`).trim(), str(b.system).trim());
    return json({ ok: true });
  }
  const raGameDel = path.match(/^\/api\/ra\/games\/(\d+)$/);
  if (raGameDel && method === "DELETE") {
    db.query("DELETE FROM ra_games WHERE ra_game_id = ?").run(Number(raGameDel[1]));
    db.query("DELETE FROM ra_snapshot WHERE game_id = ?").run(Number(raGameDel[1]));
    return json({ ok: true });
  }
  if (path === "/api/ra/discover" && method === "POST") {
    const b = await readJson(req);
    const s = db.query("SELECT username, api_key FROM ra_settings WHERE id = 1").get() as
      | { username: string; api_key: string }
      | undefined;
    if (!s?.username || !s?.api_key) return err("Save your RA username and web API key first.", 409);
    const consoleId = num(b.consoleId);
    if (!consoleId) return err("Pick a console.");
    try {
      const list = await raDiscoverGames(s.username, s.api_key, consoleId);
      return json({
        ok: true,
        matches: list.filter((g) => /virtua\s*fighter/i.test(g.title)),
        total: list.length,
      });
    } catch (e) {
      if (e instanceof RaError) return err(e.message, 502);
      return err(e instanceof Error ? e.message : String(e), 502);
    }
  }

  // ---- RetroArch folder settings + import
  // The browser file picker cannot supply a full path, so the folders
  // live here (server-side) and an import may also carry an explicit
  // path. GET returns the effective folders (stored, or the RetroArch
  // defaults under the server process home).
  function getRetroarchSettingsRow() {
    return db.query("SELECT playlists_dir, logs_dir FROM retroarch_settings WHERE id = 1").get() as
      | { playlists_dir: string; logs_dir: string }
      | undefined;
  }
  /** Effective folders — the DB row is snake_case, the helper takes camelCase. */
  function getEffectiveRetroarchDirs() {
    const row = getRetroarchSettingsRow();
    return effectiveRetroarchDirs(
      row ? { playlistsDir: row.playlists_dir, logsDir: row.logs_dir } : undefined,
      SERVER_HOME,
    );
  }
  if (path === "/api/retroarch/settings" && method === "GET") {
    return json({
      ok: true,
      ...getEffectiveRetroarchDirs(),
    });
  }
  if (path === "/api/retroarch/settings" && method === "POST") {
    const b = await readJson(req);
    db.query(
      "INSERT INTO retroarch_settings (id, playlists_dir, logs_dir) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET playlists_dir = excluded.playlists_dir, logs_dir = excluded.logs_dir",
    ).run(str(b.playlistsDir).trim(), str(b.logsDir).trim());
    return json({
      ok: true,
      ...getEffectiveRetroarchDirs(),
    });
  }
  /**
   * Resolve a file's on-disk location at import: an explicit path wins
   * (a directory has the file name joined onto it); otherwise try the
   * configured folder for the file kind. The path is stored only when
   * the file is actually there — a missing directory just finds nothing.
   */
  async function resolveImportSourcePath(fileName: string, explicit: string): Promise<string | null> {
    const dirs = getEffectiveRetroarchDirs();
    if (explicit.trim()) {
      let p = expandHome(explicit.trim(), SERVER_HOME);
      try {
        const st = await stat(p);
        if (st.isDirectory()) p = join(p, fileName);
      } catch {
        p = resolveExplicitSourcePath(p, fileName);
      }
      try {
        await access(p);
        return p;
      } catch {
        return null;
      }
    }
    const candidate = candidateSourcePath(fileName, dirs);
    try {
      await access(candidate);
      return candidate;
    } catch {
      return null;
    }
  }
  if (path === "/api/retroarch/import" && method === "POST") {
    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) return err("Choose at least one .lpl or .lrtl file.");
    const sourcePath = str(form.get("sourcePath"));
    let imported = 0;
    let skipped = 0;
    const notes: string[] = [];
    const insert = db.query(
      "INSERT INTO retroarch_records (label, core_name, path, playtime_seconds, last_played, source_file, is_lindbergh, source_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const file of files) {
      try {
        const text = await file.text();
        const location = await resolveImportSourcePath(file.name, sourcePath);
        if (/\.lpl$/i.test(file.name)) {
          const { records, skipped: n } = parseLpl(text, file.name);
          db.query("DELETE FROM retroarch_records WHERE source_file = ?").run(file.name);
          for (const r of records) {
            insert.run(r.label, r.coreName, r.path, r.playtimeSeconds, r.lastPlayed, r.sourceFile, r.isLindbergh ? 1 : 0, location);
          }
          imported += records.length;
          skipped += n;
        } else if (/\.lrtl$/i.test(file.name)) {
          const { record } = parseLrtl(text, file.name);
          if (!/virtua\s*fighter/i.test(record.label)) {
            skipped++;
            notes.push(`${file.name}: not a Virtua Fighter entry, skipped.`);
            continue;
          }
          db.query("DELETE FROM retroarch_records WHERE source_file = ?").run(file.name);
          insert.run(record.label, record.coreName, record.path, record.playtimeSeconds, record.lastPlayed, record.sourceFile, record.isLindbergh ? 1 : 0, location);
          imported++;
        } else {
          notes.push(`${file.name}: not a .lpl or .lrtl file, skipped.`);
          skipped++;
        }
      } catch (e) {
        notes.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return json({ ok: true, imported, skipped, notes });
  }
  const retroLink = path.match(/^\/api\/retroarch\/(\d+)\/link$/);
  if (retroLink && method === "POST") {
    const b = await readJson(req);
    const cardId = num(b.cardId);
    if (cardId && !db.query("SELECT id FROM cards WHERE id = ?").get(cardId)) {
      return err("Card not found.", 404);
    }
    db.query("UPDATE retroarch_records SET card_id = ? WHERE id = ?").run(cardId || null, Number(retroLink[1]));
    if (cardId) recomputeCardPlaytime(db, cardId);
    return json({ ok: true });
  }
  const retroDel = path.match(/^\/api\/retroarch\/(\d+)$/);
  if (retroDel && method === "DELETE") {
    db.query("DELETE FROM retroarch_records WHERE id = ?").run(Number(retroDel[1]));
    return json({ ok: true });
  }
  // ---- RetroArch refresh (re-read remembered files from disk)
  const retroRefresh = path.match(/^\/api\/retroarch\/(\d+)\/refresh$/);
  if (retroRefresh && method === "POST") {
    const r = await refreshRetroarchRecord(db, Number(retroRefresh[1]));
    return json({ ok: true, ...r });
  }
  if (path === "/api/retroarch/refresh-all" && method === "POST") {
    const s = await refreshAllRetroarch(db);
    return json({ ok: true, ...s });
  }

  // ---- Sega Lindbergh (linuxloader core) import
  // Files are parsed server-side; only the decoded data is stored.
  // EEPROM sections are CRC-checked but a bad CRC never refuses an import.
  // SRAM and .crd player-data blocks have no documented layout: raw hex only.
  if (path === "/api/lindbergh/import" && method === "POST") {
    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) return err("Choose at least one Lindbergh file.");
    let imported = 0;
    let skipped = 0;
    const notes: string[] = [];
    const insert = db.query(
      "INSERT INTO lindbergh_records (kind, dvp, game_label, file_name, data_json) VALUES (?, ?, ?, ?, ?)",
    );
    const replace = (kind: string, fileName: string) =>
      db.query("DELETE FROM lindbergh_records WHERE kind = ? AND file_name = ?").run(kind, fileName);
    const retroInsert = db.query(
      "INSERT INTO retroarch_records (label, core_name, path, playtime_seconds, last_played, source_file, is_lindbergh, source_path) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
    );
    for (const file of files) {
      const name = file.name;
      try {
        if (/\.eeprom\.bin$/i.test(name) || /^eeprom\.bin$/i.test(name)) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const dvp = dvpFromFileName(name);
          const game = dvp ? gameForDvp(dvp) : null;
          if (dvp && !game) {
            skipped++;
            notes.push(`${name}: ${dvp} is not a Virtua Fighter game, skipped.`);
            continue;
          }
          replace("eeprom", name);
          insert.run("eeprom", dvp ?? "", game ?? "", name, JSON.stringify(decodeEeprom(bytes)));
          imported++;
        } else if (/\.sram\.bin$/i.test(name) || /^sram\.bin$/i.test(name)) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const dvp = dvpFromFileName(name);
          const game = dvp ? gameForDvp(dvp) : null;
          if (dvp && !game) {
            skipped++;
            notes.push(`${name}: ${dvp} is not a Virtua Fighter game, skipped.`);
            continue;
          }
          replace("sram", name);
          insert.run("sram", dvp ?? "", game ?? "", name, JSON.stringify(decodeSram(bytes)));
          imported++;
        } else if (/\.crd$/i.test(name)) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const decoded = decodeCard(bytes);
          if (!decoded.isVf5) {
            skipped++;
            notes.push(`${name}: not a VF5 card (2048 bytes with the VF5 header required), skipped.`);
            continue;
          }
          replace("card", name);
          insert.run("card", "", "Virtua Fighter 5", name, JSON.stringify(decoded));
          imported++;
        } else if (/\.lpl$/i.test(name)) {
          const text = await file.text();
          const { records, skipped: n } = parseLpl(text, name);
          const lind = records.filter((r) => r.isLindbergh);
          const location = await resolveImportSourcePath(name, str(form.get("sourcePath")));
          db.query("DELETE FROM retroarch_records WHERE source_file = ?").run(name);
          for (const r of lind) {
            retroInsert.run(r.label, r.coreName, r.path, r.playtimeSeconds, r.lastPlayed, r.sourceFile, location);
          }
          imported += lind.length;
          skipped += n + (records.length - lind.length);
          if (lind.length === 0) {
            notes.push(`${name}: no Lindbergh entries found — non-Lindbergh VF entries belong in RetroArch Import.`);
          }
        } else if (/\.lrtl$/i.test(name)) {
          skipped++;
          notes.push(`${name}: .lrtl runtime logs are core-agnostic — import them via RetroArch Import.`);
        } else if (/\.lindbergh$/i.test(name)) {
          const parsed = parseLindberghFile(await file.text(), name);
          replace("gamefile", name);
          insert.run("gamefile", "", parsed.game ?? "", name, JSON.stringify(parsed));
          imported++;
        } else if (/\.ini$/i.test(name)) {
          const parsed = parseLindberghIni(await file.text());
          replace("ini", name);
          insert.run("ini", "", "", name, JSON.stringify(parsed));
          imported++;
        } else {
          skipped++;
          notes.push(`${name}: not a Lindbergh file (.eeprom.bin, .sram.bin, .crd, .lpl, .lindbergh, .ini), skipped.`);
        }
      } catch (e) {
        notes.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return json({ ok: true, imported, skipped, notes });
  }
  const lindDel = path.match(/^\/api\/lindbergh\/(\d+)$/);
  if (lindDel && method === "DELETE") {
    db.query("DELETE FROM lindbergh_records WHERE id = ?").run(Number(lindDel[1]));
    return json({ ok: true });
  }

  // ---- recomps
  if (path === "/api/recomps" && method === "POST") {
    const b = await readJson(req);
    const name = str(b.name).trim();
    if (!name) return err("Recomp name is required.");
    const id = db
      .query("INSERT INTO recomps (name, version, path, notes) VALUES (?, ?, ?, ?)")
      .run(name, str(b.version).trim(), str(b.path).trim(), str(b.notes)).lastInsertRowid;
    return json({ ok: true, id });
  }
  const recompDel = path.match(/^\/api\/recomps\/(\d+)$/);
  if (recompDel && method === "DELETE") {
    db.query("DELETE FROM recomps WHERE id = ?").run(Number(recompDel[1]));
    return json({ ok: true });
  }
  const recompUpload = path.match(/^\/api\/recomps\/(\d+)\/upload$/);
  if (recompUpload && method === "POST") {
    const id = Number(recompUpload[1]);
    if (!db.query("SELECT id FROM recomps WHERE id = ?").get(id)) return err("Recomp not found.", 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return err("Choose a settings.ini or log.txt file.");
    const text = await file.text();
    if (/\.ini$/i.test(file.name)) {
      const parsed = parseSettingsIni(text);
      // A settings.ini only exists on an installed recomp.
      db.query("UPDATE recomps SET settings_json = ?, installed = 1 WHERE id = ?").run(JSON.stringify(parsed), id);
      return json({ ok: true, kind: "settings.ini", parsed });
    }
    const parsed = parseRecompLog(text);
    db.query("UPDATE recomps SET log_summary = ? WHERE id = ?").run(JSON.stringify(parsed), id);
    return json({ ok: true, kind: "log.txt", parsed });
  }

  // ---- VF2 NVRAM (EEPROM / backup1) import, per recomp
  // The two files are told apart by exact size: EEPROM 128 bytes (the
  // 93C46's 64 cells), backup1 16,384 bytes. Anything else is refused
  // with the sizes, not guessed at.
  const nvramUpload = path.match(/^\/api\/recomps\/(\d+)\/nvram$/);
  if (nvramUpload && method === "POST") {
    const id = Number(nvramUpload[1]);
    if (!db.query("SELECT id FROM recomps WHERE id = ?").get(id)) return err("Recomp not found.", 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return err("Choose an EEPROM (128 bytes) or backup1 (16,384 bytes) file.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = vf2NvramKind(bytes.length);
    if (!kind) {
      return err(
        `${file.name} is ${bytes.length} bytes — neither a VF2 EEPROM (128 bytes) nor a backup1 (16,384 bytes).`,
      );
    }
    const decoded = kind === "eeprom" ? decodeVf2Eeprom(bytes) : decodeVf2Backup(bytes);
    db.query("DELETE FROM vf2_nvram WHERE recomp_id = ? AND kind = ? AND file_name = ?").run(
      id,
      kind,
      file.name,
    );
    db.query("INSERT INTO vf2_nvram (recomp_id, kind, file_name, data_json) VALUES (?, ?, ?, ?)").run(
      id,
      kind,
      file.name,
      JSON.stringify(decoded),
    );
    return json({ ok: true, kind, decoded });
  }
  const nvramDel = path.match(/^\/api\/vf2nvram\/(\d+)$/);
  if (nvramDel && method === "DELETE") {
    db.query("DELETE FROM vf2_nvram WHERE id = ?").run(Number(nvramDel[1]));
    return json({ ok: true });
  }

  // ---- VF3tb NVRAM (EEPROM / backup) import, per recomp
  // Same shape as the VF2 import: the two files are told apart by exact
  // size — EEPROM 128 bytes (the 93C46's 64 cells), backup 131,072 bytes.
  // There are no backup1 files for this recomp.
  const vf3Upload = path.match(/^\/api\/recomps\/(\d+)\/vf3nvram$/);
  if (vf3Upload && method === "POST") {
    const id = Number(vf3Upload[1]);
    if (!db.query("SELECT id FROM recomps WHERE id = ?").get(id)) return err("Recomp not found.", 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return err("Choose an EEPROM (128 bytes) or backup (131,072 bytes) file.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = vf3NvramKind(bytes.length);
    if (!kind) {
      return err(
        `${file.name} is ${bytes.length} bytes — neither a VF3tb EEPROM (128 bytes) nor a backup (131,072 bytes).`,
      );
    }
    const decoded = kind === "eeprom" ? decodeVf3Eeprom(bytes) : decodeVf3Backup(bytes);
    db.query("DELETE FROM vf3_nvram WHERE recomp_id = ? AND kind = ? AND file_name = ?").run(
      id,
      kind,
      file.name,
    );
    db.query("INSERT INTO vf3_nvram (recomp_id, kind, file_name, data_json) VALUES (?, ?, ?, ?)").run(
      id,
      kind,
      file.name,
      JSON.stringify(decoded),
    );
    return json({ ok: true, kind, decoded });
  }
  const vf3Del = path.match(/^\/api\/vf3nvram\/(\d+)$/);
  if (vf3Del && method === "DELETE") {
    db.query("DELETE FROM vf3_nvram WHERE id = ?").run(Number(vf3Del[1]));
    return json({ ok: true });
  }

  // ---- Flycast VF.Net
  if (path === "/api/vfnet/access-code" && method === "GET") {
    const raw = url.searchParams.get("cardId") ?? "";
    const id = raw.startsWith("0x") ? Number.parseInt(raw, 16) : Number.parseInt(raw, 10);
    if (!Number.isFinite(id)) return err("cardId must be a number (decimal, or 0x hex).");
    return json({ ok: true, cardId: id | 0, accessCode: makeCode(id | 0) });
  }
  if (path === "/api/vfnet/cards" && method === "POST") {
    const b = await readJson(req);
    const fileName = str(b.fileName).trim();
    if (!fileName) return err("Card file name is required (name + size only — never upload the .card itself).");
    const gameVersion = num(b.gameVersion);
    if (![0, 1, 2].includes(gameVersion)) return err("Game version must be 0 (VF4), 1 (Evo) or 2 (Final Tuned).");
    const playerId = str(b.playerId).trim();
    const id = db
      .query(
        "INSERT INTO vfnet_cards (file_name, file_size, game_version, player_id) VALUES (?, ?, ?, ?)",
      )
      .run(fileName, num(b.fileSize), gameVersion, playerId).lastInsertRowid;
    return json({ ok: true, id });
  }
  const vfnetDel = path.match(/^\/api\/vfnet\/cards\/(\d+)$/);
  if (vfnetDel && method === "DELETE") {
    db.query("DELETE FROM vfnet_cards WHERE id = ?").run(Number(vfnetDel[1]));
    return json({ ok: true });
  }
  const vfnetSync = path.match(/^\/api\/vfnet\/cards\/(\d+)\/sync$/);
  if (vfnetSync && method === "POST") {
    const id = Number(vfnetSync[1]);
    const card = db.query("SELECT * FROM vfnet_cards WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!card) return err("Registered card not found.", 404);
    const playerId = String(card.player_id || "").trim();
    if (!playerId) {
      return err("No VF.Net player ID saved for this card. Paste the ID from your player page URL on vfnet.flyca.st (after uploading the .card there once), or compute a vanilla access code below.", 409);
    }
    let html: string;
    try {
      const res = await fetch(vfnetPlayerUrl(playerId), {
        signal: AbortSignal.timeout(15000),
        headers: { "User-Agent": "vf-card-manager/1.0" },
      });
      html = await res.text();
      if (res.status === 500 || isVfnetNotFound(html)) {
        return err(`Card ${playerId} is not registered on vfnet.flyca.st (player not found). Upload the .card on the vfnet website first, then sync again.`, 404);
      }
      if (!res.ok) return err(`vfnet.flyca.st returned HTTP ${res.status}.`, 502);
    } catch (e) {
      return err(`Could not reach vfnet.flyca.st: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    const profile = parseVfnetPlayer(html);
    if (!profile) {
      return err("vfnet.flyca.st returned a page this app could not parse as a player profile. The site layout may have changed.", 502);
    }
    db.query("UPDATE vfnet_cards SET profile_json = ?, last_sync = datetime('now') WHERE id = ?").run(
      JSON.stringify(profile),
      id,
    );
    return json({ ok: true, profile, playerUrl: vfnetPlayerUrl(playerId) });
  }
  const vfnetCreate = path.match(/^\/api\/vfnet\/cards\/(\d+)\/create-card$/);
  if (vfnetCreate && method === "POST") {
    const id = Number(vfnetCreate[1]);
    const card = db.query("SELECT * FROM vfnet_cards WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!card?.profile_json) return err("Sync this card from VF.Net first.", 409);
    const p = JSON.parse(String(card.profile_json)) as Record<string, unknown>;
    const character = String(p.character ?? "Unknown");
    const ringName = String(p.ringName ?? "");
    const notes = [
      `VF.Net ${VFNET_GAME_NAMES[Number(card.game_version)] ?? "VF4"} · card ${p.cardId}`,
      `Level ${p.level ?? "?"} · ${p.expPoints ?? "?"} XP`,
      `VF.Net record: ${p.wins ?? "?"}W–${p.losses ?? "?"}L (server record, not local match log)`,
      p.presentation ? `Presentation: ${p.presentation}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const newId = db
      .query("INSERT INTO cards (tracking_number, character, ring_name, rank, title, accent, notes) VALUES (?, ?, ?, '10th Kyu', '', '#c0392b', ?)")
      .run(nextTrackingNumber(db), character, ringName, notes).lastInsertRowid;
    return json({ ok: true, id: newId });
  }

  // ---- VFMania
  if (path === "/api/vfmania/import" && method === "POST") {
    const b = await readJson(req);
    const input = str(b.input).trim();
    if (!input) return err("Paste a VFMania username or profile URL.");
    const profileUrl = vfmaniaProfileUrl(input);
    let res: Response;
    try {
      res = await fetch(profileUrl, {
        signal: AbortSignal.timeout(15000),
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        },
      });
    } catch (e) {
      return err(`Could not reach vfmania.com: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    if (res.status === 404) return err("That player was not found on VFMania (HTTP 404). Check the username.", 404);
    if (!res.ok) return err(`vfmania.com returned HTTP ${res.status}.`, 502);
    const profile = parseVfmaniaProfile(await res.text(), profileUrl);
    if (!profile) return err("vfmania.com returned a page this app could not parse as a player card.", 502);
    const existing = db.query("SELECT id FROM vfmania_links WHERE username = ?").get(profile.username) as
      | { id: number }
      | undefined;
    if (existing) {
      db.query("UPDATE vfmania_links SET profile_url = ?, profile_json = ?, fetched_at = datetime('now') WHERE id = ?").run(
        profileUrl, JSON.stringify(profile), existing.id,
      );
      return json({ ok: true, id: existing.id, profile, refreshed: true });
    }
    const id = db
      .query("INSERT INTO vfmania_links (username, profile_url, profile_json, fetched_at) VALUES (?, ?, ?, datetime('now'))")
      .run(profile.username, profileUrl, JSON.stringify(profile)).lastInsertRowid;
    return json({ ok: true, id, profile });
  }
  const vfmaniaRefresh = path.match(/^\/api\/vfmania\/(\d+)\/refresh$/);
  if (vfmaniaRefresh && method === "POST") {
    const id = Number(vfmaniaRefresh[1]);
    const link = db.query("SELECT * FROM vfmania_links WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!link) return err("VFMania link not found.", 404);
    let res: Response;
    try {
      res = await fetch(String(link.profile_url), {
        signal: AbortSignal.timeout(15000),
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        },
      });
    } catch (e) {
      return err(`Could not reach vfmania.com: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    if (res.status === 404) return err("That player is no longer on VFMania (HTTP 404).", 404);
    if (!res.ok) return err(`vfmania.com returned HTTP ${res.status}.`, 502);
    const profile = parseVfmaniaProfile(await res.text(), String(link.profile_url));
    if (!profile) return err("vfmania.com returned a page this app could not parse as a player card.", 502);
    db.query("UPDATE vfmania_links SET profile_json = ?, fetched_at = datetime('now') WHERE id = ?").run(
      JSON.stringify(profile), id,
    );
    return json({ ok: true, profile });
  }
  const vfmaniaDel = path.match(/^\/api\/vfmania\/(\d+)$/);
  if (vfmaniaDel && method === "DELETE") {
    db.query("DELETE FROM vfmania_links WHERE id = ?").run(Number(vfmaniaDel[1]));
    return json({ ok: true });
  }
  const vfmaniaCreate = path.match(/^\/api\/vfmania\/(\d+)\/create-card$/);
  if (vfmaniaCreate && method === "POST") {
    const id = Number(vfmaniaCreate[1]);
    const link = db.query("SELECT * FROM vfmania_links WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!link?.profile_json) return err("No VFMania profile saved for this link.", 409);
    const p = JSON.parse(String(link.profile_json)) as Record<string, unknown>;
    const character = String(p.mainCharacter ?? "Unknown");
    const rank = String(p.rank ?? "");
    const notes = [
      `VFMania: ${p.username} · ${p.subCharacter ? `sub ${p.subCharacter}` : ""}`,
      p.controller ? `Controller: ${p.controller}` : "",
      p.playSchedule ? `Plays: ${p.playSchedule}` : "",
      p.region ? `Region: ${p.region}` : "",
      p.tagline ? `"${p.tagline}"` : "",
      "VFMania cards carry no win/loss record.",
    ]
      .filter(Boolean)
      .join("\n");
    const newId = db
      .query("INSERT INTO cards (tracking_number, character, ring_name, rank, title, accent, notes, country, quote) VALUES (?, ?, ?, ?, '', '#c0392b', ?, ?, ?)")
      .run(nextTrackingNumber(db), character, String(p.inGameId ?? p.username), isValidRank(rank) ? rank : "10th Kyu", notes, String(p.region ?? ""), String(p.tagline ?? "")).lastInsertRowid;
    return json({ ok: true, id: newId });
  }

  // ---- Cloud save
  if (path === "/api/cloud/settings" && method === "POST") {
    const b = await readJson(req);
    const mode = str(b.mode, "direct") === "worker" ? "worker" : "direct";
    db.query(
      "INSERT INTO cloud_settings (id, mode, account_id, namespace_id, api_token, worker_url, sync_key) VALUES (1, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET mode = excluded.mode, account_id = excluded.account_id, namespace_id = excluded.namespace_id, " +
        "api_token = CASE WHEN excluded.api_token = '' THEN cloud_settings.api_token ELSE excluded.api_token END, " +
        "worker_url = excluded.worker_url, " +
        "sync_key = CASE WHEN excluded.sync_key = '' THEN cloud_settings.sync_key ELSE excluded.sync_key END",
    ).run(mode, str(b.accountId).trim(), str(b.namespaceId).trim(), str(b.apiToken).trim(), str(b.workerUrl).trim(), str(b.syncKey).trim());
    return json({ ok: true });
  }
  if (path === "/api/cloud/worker-snippet" && method === "GET") {
    return new Response(WORKER_SNIPPET, { headers: { "content-type": "text/plain" } });
  }
  if (path === "/api/cloud/push" && method === "POST") {
    let images: CloudImageEntry[] = [];
    try {
      const b = await readJson(req);
      images = validatePushImages(b.images);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
    const imageCount = images.reduce(
      (n, e) => n + (e.avatar ? 1 : 0) + (e.art ? 1 : 0),
      0,
    );
    try {
      await cloudPush(cloudTransport(), collectPayload(images));
      db.query("INSERT INTO cloud_state (id, last_push) VALUES (1, datetime('now')) ON CONFLICT(id) DO UPDATE SET last_push = datetime('now')").run();
      return json({ ok: true, images: imageCount });
    } catch (e) {
      if (e instanceof CloudError) return err(e.message, 502);
      return err(e instanceof Error ? e.message : String(e), 502);
    }
  }
  if (path === "/api/cloud/pull" && method === "POST") {
    const b = await readJson(req);
    if (b.confirm !== true) {
      return json({ ok: false, needsConfirm: true, error: "Pull replaces all local cards and matches. Send confirm: true to proceed." });
    }
    try {
      const payload = await cloudPull(cloudTransport());
      // Decode + validate every image BEFORE touching local data, so a bad
      // entry aborts the pull instead of leaving a half-restored library.
      const decodedImages: Array<{
        trackingNumber: string;
        avatar: { bytes: Uint8Array; ext: string } | null;
        art: { bytes: Uint8Array; ext: string } | null;
      }> = [];
      for (const entry of payload.images ?? []) {
        decodedImages.push({
          trackingNumber: entry.trackingNumber,
          avatar: decodeCloudImageEntry(entry, "avatar"),
          art: decodeCloudImageEntry(entry, "art"),
        });
      }
      const oldFiles = db
        .query("SELECT avatar_file, art_file FROM cards")
        .all() as Array<{ avatar_file: string; art_file: string }>;
      let maxPulled = 0;
      for (const c of payload.cards as Array<Record<string, unknown>>) {
        const n = parseTrackingNumber(String(c.tracking_number ?? ""));
        if (n !== null && n > maxPulled) maxPulled = n;
      }
      db.exec("BEGIN");
      try {
        db.query("DELETE FROM matches").run();
        db.query("DELETE FROM cards").run();
        db.query("DELETE FROM vfnet_cards").run();
        db.query("DELETE FROM vfmania_links").run();
        db.query("DELETE FROM retroarch_records").run();
        const cardIns = db.query(
          "INSERT INTO cards (id, tracking_number, character, ring_name, rank, title, accent, notes, playtime_seconds, country, favorite_food, astro_sign, quote, hobby, avatar_file, art_file, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)",
        );
        for (const c of payload.cards as Array<Record<string, unknown>>) {
          const profile = profileFields(c);
          cardIns.run(c.id, c.tracking_number ?? null, c.character, c.ring_name ?? "", c.rank ?? "10th Kyu", c.title ?? "", c.accent ?? "#c0392b", c.notes ?? "", c.playtime_seconds ?? 0, profile.country, profile.favoriteFood, profile.astroSign, profile.quote, profile.hobby, c.created_at ?? new Date().toISOString(), c.updated_at ?? new Date().toISOString());
        }
        const matchIns = db.query(
          "INSERT INTO matches (id, card_id, result, source, opponent, note, played_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        for (const m of payload.matches as Array<Record<string, unknown>>) {
          matchIns.run(m.id, m.card_id, m.result, m.source, m.opponent ?? "", m.note ?? "", m.played_at);
        }
        const vfnetIns = db.query(
          "INSERT INTO vfnet_cards (id, file_name, file_size, game_version, player_id, last_sync, profile_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        for (const v of payload.vfnetCards as Array<Record<string, unknown>>) {
          vfnetIns.run(v.id, v.file_name, v.file_size ?? 0, v.game_version ?? 0, v.player_id ?? "", v.last_sync ?? null, v.profile_json ?? null);
        }
        const vfmaniaIns = db.query(
          "INSERT INTO vfmania_links (id, username, profile_url, profile_json, fetched_at) VALUES (?, ?, ?, ?, ?)",
        );
        for (const v of payload.vfmaniaLinks as Array<Record<string, unknown>>) {
          vfmaniaIns.run(v.id, v.username, v.profile_url, v.profile_json ?? null, v.fetched_at ?? null);
        }
        const playIns = db.query(
          "INSERT INTO retroarch_records (id, label, core_name, path, playtime_seconds, last_played, source_file, card_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        );
        for (const r of payload.playtime as Array<Record<string, unknown>>) {
          playIns.run(r.id, r.label, r.core_name ?? null, r.path ?? null, r.playtime_seconds ?? 0, r.last_played ?? null, r.source_file, r.card_id ?? null);
        }
        db.query("INSERT INTO cloud_state (id, last_pull) VALUES (1, datetime('now')) ON CONFLICT(id) DO UPDATE SET last_pull = datetime('now')").run();
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      // Cards from a save that predates serials get one now, in id order.
      backfillTrackingNumbers(db);
      // Restore the pulled images as files, then move the serial counter
      // past the highest pulled number so it is never re-issued.
      let restored = 0;
      for (const d of decodedImages) {
        const card = db.query("SELECT id FROM cards WHERE tracking_number = ?").get(d.trackingNumber) as
          | { id: number }
          | undefined;
        if (!card) continue;
        for (const kind of ["avatar", "art"] as const) {
          const img = d[kind];
          if (!img) continue;
          const fileName = imageFileName(card.id, kind, img.ext);
          await Bun.write(`${IMAGE_DIR}/${fileName}`, img.bytes);
          db.query(`UPDATE cards SET ${kind}_file = ? WHERE id = ?`).run(fileName, card.id);
          restored++;
        }
      }
      if (maxPulled > 0) bumpSequencePast(db, maxPulled);
      for (const f of oldFiles) {
        await removeImageFile(f.avatar_file);
        await removeImageFile(f.art_file);
      }
      return json({ ok: true, images: restored });
    } catch (e) {
      if (e instanceof CloudError) return err(e.message, 502);
      return err(e instanceof Error ? e.message : String(e), 502);
    }
  }
  if (path === "/api/cloud/delete" && method === "POST") {
    const b = await readJson(req);
    if (b.confirm !== true) {
      return json({ ok: false, needsConfirm: true, error: "Delete removes the cloud value only (local cards stay). Send confirm: true to proceed." });
    }
    try {
      await cloudDelete(cloudTransport());
      return json({ ok: true });
    } catch (e) {
      if (e instanceof CloudError) return err(e.message, 502);
      return err(e instanceof Error ? e.message : String(e), 502);
    }
  }

  return err("Not found.", 404);
}

Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 30,
  fetch: (req) => handle(req).catch((e) => err(e instanceof Error ? e.message : String(e), 500)),
});

console.log(`VF Card Manager listening on http://127.0.0.1:${PORT}`);
