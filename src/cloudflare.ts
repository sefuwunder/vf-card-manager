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
export const CLOUD_PAYLOAD_VERSION = 1;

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
  cards: unknown[];
  matches: unknown[];
  vfnetCards: unknown[];
  vfmaniaLinks: unknown[];
  playtime: unknown[];
  /** Optional: scaled-down card images. Old saves have none — they still restore. */
  images?: CloudImageEntry[];
}

export function buildCloudPayload(parts: {
  cards: unknown[];
  matches: unknown[];
  vfnetCards: unknown[];
  vfmaniaLinks: unknown[];
  playtime: unknown[];
  images?: CloudImageEntry[];
}): CloudPayload {
  return {
    version: CLOUD_PAYLOAD_VERSION,
    app: "vf-card-manager",
    exportedAt: new Date().toISOString(),
    cards: parts.cards,
    matches: parts.matches,
    vfnetCards: parts.vfnetCards,
    vfmaniaLinks: parts.vfmaniaLinks,
    playtime: parts.playtime,
    images: parts.images ?? [],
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

/** Validate a pulled payload before it replaces local data. */
export function parseCloudPayload(text: string): CloudPayload {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("Cloud value is not valid JSON.");
  }
  const p = doc as Record<string, unknown>;
  if (p.app !== "vf-card-manager" || p.version !== CLOUD_PAYLOAD_VERSION) {
    throw new Error("Cloud value is not a vf-card-manager save (bad app/version).");
  }
  for (const k of ["cards", "matches", "vfnetCards", "vfmaniaLinks", "playtime"]) {
    if (!Array.isArray(p[k])) throw new Error(`Cloud value is missing "${k}".`);
  }
  const images = parseCloudImages(p.images);
  return { ...(p as unknown as CloudPayload), images };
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
