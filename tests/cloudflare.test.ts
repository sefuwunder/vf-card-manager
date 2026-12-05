import { describe, test, expect } from "bun:test";
import {
  CLOUD_KEY,
  CLOUD_PAYLOAD_VERSION,
  buildCloudPayload,
  parseCloudPayload,
  directKvUrl,
  WORKER_SNIPPET,
} from "../src/cloudflare";

describe("Cloudflare KV save", () => {
  test("single key, versioned payload, round-trips", () => {
    expect(CLOUD_KEY).toBe("vf-card-manager-save-v1");
    const payload = buildCloudPayload({
      cards: [{ id: 1, character: "Akira", rank: "10th Kyu" }],
      matches: [{ card_id: 1, result: "win" }],
      vfnetCards: [],
      vfmaniaLinks: [],
      playtime: [],
    });
    expect(payload.version).toBe(CLOUD_PAYLOAD_VERSION);
    expect(payload.app).toBe("vf-card-manager");
    expect(typeof payload.exportedAt).toBe("string");
    const back = parseCloudPayload(JSON.stringify(payload));
    expect(back.cards).toHaveLength(1);
    expect(back.matches).toHaveLength(1);
  });

  test("parseCloudPayload rejects foreign or broken payloads", () => {
    expect(() => parseCloudPayload("not json")).toThrow();
    expect(() => parseCloudPayload(JSON.stringify({ app: "other", version: 1 }))).toThrow();
    expect(() =>
      parseCloudPayload(JSON.stringify({ app: "vf-card-manager", version: 99, cards: [] })),
    ).toThrow();
    expect(() =>
      parseCloudPayload(
        JSON.stringify({ app: "vf-card-manager", version: 1, cards: [], matches: [] }),
      ),
    ).toThrow(/vfnetCards/);
  });

  test("direct KV REST URL shape", () => {
    expect(directKvUrl("acct123", "ns456")).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct123/storage/kv/namespaces/ns456/values/vf-card-manager-save-v1",
    );
  });

  test("worker snippet binds VF_CARDS and honours SYNC_KEY", () => {
    expect(WORKER_SNIPPET).toContain("VF_CARDS");
    expect(WORKER_SNIPPET).toContain("vf-card-manager-save-v1");
    expect(WORKER_SNIPPET).toContain("x-sync-key");
    expect(WORKER_SNIPPET).toContain("SYNC_KEY");
  });
});
