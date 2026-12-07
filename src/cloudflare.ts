// Cloudflare Workers KV cloud save — two transports, one key, one payload.
//   (a) Direct KV REST API: PUT/GET/DELETE
//       https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/
//       namespaces/{namespace}/values/{key}  (Bearer API token, Workers KV
//       Storage Read/Edit scope)
//   (b) User-deployed Worker bound to the same KV namespace, optional SYNC_KEY.
// Single key: vf-card-manager-save-v1 — one JSON value holding all cards +
// match log (+ vfnet cards, VFMania links, playtime). 15s timeouts.
// Free-tier facts (Cloudflare docs, 2026-12-05): 100k reads/day,
// 1k writes/day, 1k deletes/day, 1k lists/day, 1GB storage, 25 MiB max
// value, 1 write/sec per key. Limits reset 00:00 UTC.
// Credentials live server-side in SQLite only; never returned by GET.

import { validateCloudImage, type CloudImage } from "./images";

export const CLOUD_KEY = "vf-card-manager-save-v1";
/**
 * Payload version the repo WRITES. The hosted app writes 2; the repo
 * used to write 1. Pulls accept any numeric version when the app
 * matches (see parseCloudPayload) — the hosted validator is equally
 * lenient — so old v1 saves and hosted v2 saves both restore.
 */
export const CLOUD_PAYLOAD_VERSION = 2;

/** Scaled-down card pictures embedded in a cloud save, keyed by card. */
export interface CloudImageEntry {
  cardId: number;
  trackingNumber: string;
  avatar: CloudImage | null;
  art: CloudImage | null;
}

export interface CloudPayload {
  version: number;
  app: "vf-card-manager";
  exportedAt: string;
  /** Cards and matches in the hosted v2 shape (camelCase; pictures inline). */
  cards: unknown[];
  matches: unknown[];
  /**
   * Repo-only extras, kept so a repo pull restores everything the repo
   * stores. Absent in hosted saves (which carry exactly the five fields
   * above); the hosted validator reads only the fields it knows.
   */
  vfnetCards?: unknown[];
  vfmaniaLinks?: unknown[];
  playtime?: unknown[];
  /** Repo v1 images block. Absent in v2 saves (pictures travel inline). */
  images?: CloudImageEntry[];
}

/** "VF-0001" from a repo string serial or a hosted numeric tracking id. */
function trackingNumberString(v: unknown): string | null {
  if (typeof v === "string") {
    const t = v.trim();
    return /^VF-\d+$/.test(t) ? t : null;
  }
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
    return `VF-${String(Math.floor(v)).padStart(4, "0")}`;
  }
  return null;
}

/** Numeric id back out of a "VF-0001" serial; null when there is none. */
function trackingNumberId(t: string | null): number | null {
  if (!t) return null;
  const m = /^VF-(\d+)$/.exec(t);
  return m ? Number(m[1]) : null;
}

const pickStr = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : fallback;
const pickNum = (v: unknown, fallback = 0): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
};
const finiteId = (v: unknown): number | null => {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/**
 * Normalise one card row to the repo's snake_case shape. Accepts the
 * repo's own rows and the hosted app's camelCase rows (ringName,
 * favoriteFood, astrologicalSign, color, trackingNumber as a number,
 * createdAt/updatedAt). Missing values fall back to the repo defaults,
 * so older saves still restore.
 */
function normaliseCard(c: unknown): Record<string, unknown> {
  const row = (c ?? {}) as Record<string, unknown>;
  const createdAt = pickStr(row.created_at ?? row.createdAt) || new Date().toISOString();
  return {
    id: finiteId(row.id),
    tracking_number: trackingNumberString(row.tracking_number ?? row.trackingNumber),
    character: pickStr(row.character),
    ring_name: pickStr(row.ring_name ?? row.ringName),
    rank: pickStr(row.rank, "10th Kyu"),
    title: pickStr(row.title),
    accent: pickStr(row.accent ?? row.color, "#c0392b"),
    notes: pickStr(row.notes),
    playtime_seconds: pickNum(row.playtime_seconds ?? row.playtimeSeconds),
    country: pickStr(row.country),
    favorite_food: pickStr(row.favorite_food ?? row.favoriteFood),
    astro_sign: pickStr(row.astro_sign ?? row.astrologicalSign),
    quote: pickStr(row.quote),
    hobby: pickStr(row.hobby),
    created_at: createdAt,
    updated_at: pickStr(row.updated_at ?? row.updatedAt) || createdAt,
    avatar_file: "",
    art_file: "",
  };
}

/**
 * Normalise one match row to the repo's snake_case shape. Accepts the
 * repo's own rows and the hosted app's camelCase rows (cardId,
 * opponentCharacter, playedAt). A match without a card id is corrupt —
 * fail loudly instead of restoring it against the wrong card.
 */
function normaliseMatch(m: unknown): Record<string, unknown> {
  const row = (m ?? {}) as Record<string, unknown>;
  const cardId = finiteId(row.card_id ?? row.cardId);
  if (cardId === null) throw new Error("Cloud match is missing its card id.");
  return {
    id: finiteId(row.id),
    card_id: cardId,
    result: pickStr(row.result),
    source: pickStr(row.source, "arcade"),
    opponent: pickStr(row.opponent ?? row.opponentCharacter),
    note: pickStr(row.note),
    played_at: pickStr(row.played_at ?? row.playedAt) || new Date().toISOString(),
  };
}

/**
 * Convert one hosted inline picture ({ mimeType, dataBase64 } | null)
 * into a repo cloud image ({ mime, data, animated }), re-verifying
 * animation and size caps from the decoded bytes.
 */
function hostedImageToCloudImage(v: unknown): CloudImage | null {
  if (v === null || v === undefined) return null;
  const entry = v as Record<string, unknown>;
  const { mime, animated } = validateCloudImage({
    mime: String(entry.mimeType ?? ""),
    data: String(entry.dataBase64 ?? ""),
  });
  return { mime, data: String(entry.dataBase64 ?? ""), animated };
}

/**
 * Normalise one playtime row to the fields a cloud save carries.
 * Allowlist, not passthrough: local-only columns (notably source_path —
 * a filesystem path on this device) must never travel in the payload.
 */
function normalisePlaytime(r: unknown): Record<string, unknown> {
  const row = (r ?? {}) as Record<string, unknown>;
  return {
    id: finiteId(row.id),
    label: pickStr(row.label),
    core_name: row.core_name ?? null,
    path: row.path ?? null,
    playtime_seconds: pickNum(row.playtime_seconds),
    last_played: row.last_played ?? null,
    source_file: pickStr(row.source_file),
    card_id: finiteId(row.card_id),
    is_lindbergh: pickNum(row.is_lindbergh),
  };
}

export function buildCloudPayload(parts: {
  cards: unknown[];
  matches: unknown[];
  vfnetCards: unknown[];
  vfmaniaLinks: unknown[];
  playtime: unknown[];
  images?: CloudImageEntry[];
}): CloudPayload {
  const images = parts.images ?? [];
  const imageByCard = new Map<number, CloudImageEntry>();
  const imageByTracking = new Map<string, CloudImageEntry>();
  for (const e of images) {
    imageByCard.set(e.cardId, e);
    imageByTracking.set(e.trackingNumber, e);
  }
  const inline = (img: CloudImage | null): { mimeType: string; dataBase64: string } | null =>
    img ? { mimeType: img.mime, dataBase64: img.data } : null;
  // Hosted v2 card shape: camelCase, pictures inline, tracking as a
  // number. title/playtimeSeconds are repo extras the hosted reader
  // ignores; they keep a repo round-trip lossless.
  const cards = (parts.cards as Array<Record<string, unknown>>).map((row) => {
    const img =
      imageByCard.get(Number(row.id)) ?? imageByTracking.get(String(row.tracking_number ?? ""));
    return {
      id: row.id,
      ringName: String(row.ring_name ?? ""),
      character: String(row.character ?? ""),
      rank: String(row.rank ?? "10th Kyu"),
      title: String(row.title ?? ""),
      color: String(row.accent ?? "#c0392b"),
      notes: String(row.notes ?? ""),
      country: String(row.country ?? ""),
      favoriteFood: String(row.favorite_food ?? ""),
      astrologicalSign: String(row.astro_sign ?? ""),
      quote: String(row.quote ?? ""),
      hobby: String(row.hobby ?? ""),
      trackingNumber: trackingNumberId(String(row.tracking_number ?? "")),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      playtimeSeconds: Number(row.playtime_seconds ?? 0),
      avatar: inline(img?.avatar ?? null),
      art: inline(img?.art ?? null),
    };
  });
  const matches = (parts.matches as Array<Record<string, unknown>>).map((row) => ({
    id: finiteId(row.id),
    cardId: finiteId(row.card_id),
    source: String(row.source ?? "arcade"),
    result: String(row.result ?? ""),
    opponentCharacter: String(row.opponent ?? ""),
    note: String(row.note ?? ""),
    playedAt: String(row.played_at ?? ""),
  }));
  return {
    version: CLOUD_PAYLOAD_VERSION,
    app: "vf-card-manager",
    exportedAt: new Date().toISOString(),
    cards,
    matches,
    vfnetCards: parts.vfnetCards,
    vfmaniaLinks: parts.vfmaniaLinks,
    playtime: (parts.playtime as unknown[]).map(normalisePlaytime),
  };
}

/** Validate the optional images block of a pulled payload. */
function parseCloudImages(raw: unknown): CloudImageEntry[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('Cloud value has an "images" block that is not a list.');
  const out: CloudImageEntry[] = [];
  for (const entry of raw as Array<Record<string, unknown>>) {
    if (!entry || typeof entry !== "object") throw new Error("Cloud image entry is not an object.");
    if (!Number.isFinite(Number(entry.cardId)) || typeof entry.trackingNumber !== "string") {
      throw new Error("Cloud image entry is missing its card id or tracking number.");
    }
    const clean = (v: unknown): CloudImage | null => {
      if (v === null || v === undefined) return null;
      // validateCloudImage decodes the base64 and re-verifies animation
      // from the bytes, enforcing the still/animated size caps.
      const { mime, animated } = validateCloudImage(v);
      return { mime, data: String((v as Record<string, unknown>).data), animated };
    };
    out.push({
      cardId: Number(entry.cardId),
      trackingNumber: String(entry.trackingNumber),
      avatar: clean(entry.avatar),
      art: clean(entry.art),
    });
  }
  return out;
}

/**
 * Validate a pulled payload before it replaces local data, normalising
 * it to the repo's row shapes. Accepts the repo's own v1 saves and the
 * hosted app's v2 saves (exactly five top-level fields: version, app,
 * exportedAt, cards, matches — camelCase rows, pictures inline on each
 * card). Version is tolerant like the hosted validator: any numeric
 * version passes when the app matches; the result is normalised to the
 * current version. Missing vfnetCards/vfmaniaLinks/playtime default to
 * [] (hosted saves have none). A card without a tracking number keeps
 * null and gets one assigned on restore; its inline pictures cannot be
 * matched back and are skipped (the card itself still restores).
 */
export function parseCloudPayload(text: string): CloudPayload {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("Cloud value is not valid JSON.");
  }
  const p = doc as Record<string, unknown>;
  if (p.app !== "vf-card-manager") {
    throw new Error("Cloud value is not a vf-card-manager save (bad app/version).");
  }
  if (typeof p.version !== "number" || !Number.isFinite(p.version)) {
    throw new Error("Cloud value is not a vf-card-manager save (bad app/version).");
  }
  if (!Array.isArray(p.cards)) throw new Error('Cloud value is missing "cards".');
  if (!Array.isArray(p.matches)) throw new Error('Cloud value is missing "matches".');
  for (const k of ["vfnetCards", "vfmaniaLinks", "playtime"]) {
    if (p[k] !== undefined && !Array.isArray(p[k])) {
      throw new Error(`Cloud value is missing "${k}".`);
    }
  }
  const rawCards = p.cards as Array<Record<string, unknown>>;
  const cards = rawCards.map(normaliseCard);
  const matches = (p.matches as Array<Record<string, unknown>>).map(normaliseMatch);
  const images = parseCloudImages(p.images);
  // Hosted inline pictures become images-block entries so the pull
  // restores them as files. A repo v1 images-block entry for the same
  // card wins over the inline copy.
  const seenTracking = new Set(images.map((e) => e.trackingNumber));
  for (let i = 0; i < rawCards.length; i++) {
    const raw = rawCards[i];
    const tracking = String(cards[i].tracking_number ?? "");
    if (!tracking || seenTracking.has(tracking)) continue;
    const avatar = hostedImageToCloudImage(raw.avatar);
    const art = hostedImageToCloudImage(raw.art);
    if (!avatar && !art) continue;
    const cid = finiteId(raw.id) ?? trackingNumberId(tracking) ?? 0;
    images.push({ cardId: cid, trackingNumber: tracking, avatar, art });
    seenTracking.add(tracking);
  }
  return {
    version: CLOUD_PAYLOAD_VERSION,
    app: "vf-card-manager",
    exportedAt: typeof p.exportedAt === "string" ? p.exportedAt : new Date().toISOString(),
    cards,
    matches,
    vfnetCards: Array.isArray(p.vfnetCards) ? p.vfnetCards : [],
    vfmaniaLinks: Array.isArray(p.vfmaniaLinks) ? p.vfmaniaLinks : [],
    playtime: Array.isArray(p.playtime) ? p.playtime : [],
    images,
  };
}

export function directKvUrl(accountId: string, namespaceId: string): string {
  return (
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}` +
    `/storage/kv/namespaces/${encodeURIComponent(namespaceId)}/values/${encodeURIComponent(CLOUD_KEY)}`
  );
}

export class CloudError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

function cfErrorMessage(status: number, bodyText: string): string {
  if (status === 401) return "Cloudflare rejected the API token (HTTP 401). Check the token and its Workers KV scope.";
  if (status === 403) return "Cloudflare refused the request (HTTP 403). The token needs Workers KV Storage Read/Edit scope for this account/namespace.";
  if (status === 404) return "Nothing saved in the cloud yet (HTTP 404) — push first.";
  let detail = "";
  try {
    const doc = JSON.parse(bodyText) as { errors?: Array<{ message?: string }> };
    const msg = doc.errors?.[0]?.message;
    if (msg) detail = ` ${msg}`;
  } catch {
    // keep the plain status message
  }
  return `Cloudflare returned HTTP ${status}.${detail}`;
}

async function timedFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new CloudError(
      `Could not reach Cloudflare: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

export interface CloudTransport {
  /** "direct" (KV REST) or "worker" (user-deployed Worker). */
  kind: "direct" | "worker";
  accountId?: string;
  namespaceId?: string;
  apiToken?: string;
  workerUrl?: string;
  syncKey?: string;
}

function transportTargets(t: CloudTransport): { url: string; headers: Record<string, string> } {
  if (t.kind === "direct") {
    if (!t.accountId || !t.namespaceId || !t.apiToken) {
      throw new CloudError("Cloud save is not configured: account ID, namespace ID and API token are all required.");
    }
    return {
      url: directKvUrl(t.accountId, t.namespaceId),
      headers: { Authorization: `Bearer ${t.apiToken}` },
    };
  }
  if (!t.workerUrl) throw new CloudError("Cloud save is not configured: worker URL is required.");
  const headers: Record<string, string> = {};
  if (t.syncKey) headers["x-sync-key"] = t.syncKey;
  return { url: t.workerUrl.replace(/\/$/, ""), headers };
}

export async function cloudPush(t: CloudTransport, payload: CloudPayload): Promise<void> {
  const { url, headers } = transportTargets(t);
  const res = await timedFetch(url, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new CloudError(cfErrorMessage(res.status, await res.text()), res.status);
  if (t.kind === "direct") {
    const doc = (await res.json().catch(() => null)) as { success?: boolean } | null;
    if (doc && doc.success === false) throw new CloudError("Cloudflare refused the write.", res.status);
  }
}

export async function cloudPull(t: CloudTransport): Promise<CloudPayload> {
  const { url, headers } = transportTargets(t);
  const res = await timedFetch(url, { method: "GET", headers });
  if (!res.ok) throw new CloudError(cfErrorMessage(res.status, await res.text()), res.status);
  return parseCloudPayload(await res.text());
}

export async function cloudDelete(t: CloudTransport): Promise<void> {
  const { url, headers } = transportTargets(t);
  const res = await timedFetch(url, { method: "DELETE", headers });
  if (!res.ok) throw new CloudError(cfErrorMessage(res.status, await res.text()), res.status);
}

/** Copy-paste Worker snippet shown in the UI (bind a KV namespace as VF_CARDS). */
export const WORKER_SNIPPET = `// Cloudflare Worker for vf-card-manager cloud save.
// 1. Create a KV namespace (Workers & Pages -> KV), bind it as VF_CARDS.
// 2. Optional: set a SYNC_KEY secret (wrangler secret put SYNC_KEY).
// 3. Deploy, then paste the worker URL in the app's Cloud Save section.
export default {
  async fetch(request, env) {
    if (env.SYNC_KEY) {
      if (request.headers.get("x-sync-key") !== env.SYNC_KEY) {
        return new Response("Unauthorized", { status: 401 });
      }
    }
    const key = "vf-card-manager-save-v1";
    if (request.method === "PUT") {
      await env.VF_CARDS.put(key, await request.text());
      return new Response("ok");
    }
    if (request.method === "GET") {
      const value = await env.VF_CARDS.get(key);
      if (value === null) return new Response("not found", { status: 404 });
      return new Response(value, { headers: { "content-type": "application/json" } });
    }
    if (request.method === "DELETE") {
      await env.VF_CARDS.delete(key);
      return new Response("ok");
    }
    return new Response("method not allowed", { status: 405 });
  }
};
`;
