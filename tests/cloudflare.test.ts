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

  test("payload with images round-trips; old saves without images still parse", () => {
    const smallJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
    const withImages = buildCloudPayload({
      cards: [{ id: 1, character: "Akira", tracking_number: "VF-0001" }],
      matches: [],
      vfnetCards: [],
      vfmaniaLinks: [],
      playtime: [],
      images: [
        {
          cardId: 1,
          trackingNumber: "VF-0001",
          avatar: { mime: "image/jpeg", data: smallJpeg, animated: false },
          art: null,
        },
      ],
    });
    const back = parseCloudPayload(JSON.stringify(withImages));
    expect(back.images).toHaveLength(1);
    expect(back.images?.[0].trackingNumber).toBe("VF-0001");
    expect(back.images?.[0].avatar?.mime).toBe("image/jpeg");
    expect(back.images?.[0].art).toBeNull();

    // A v1 save from before images existed: no "images" key at all.
    const old = parseCloudPayload(
      JSON.stringify({
        version: 1,
        app: "vf-card-manager",
        exportedAt: new Date().toISOString(),
        cards: [],
        matches: [],
        vfnetCards: [],
        vfmaniaLinks: [],
        playtime: [],
      }),
    );
    expect(old.images).toEqual([]);
  });

  test("parseCloudPayload rejects bad image entries", () => {
    const base = {
      version: 1,
      app: "vf-card-manager",
      exportedAt: new Date().toISOString(),
      cards: [],
      matches: [],
      vfnetCards: [],
      vfmaniaLinks: [],
      playtime: [],
    };
    expect(() => parseCloudPayload(JSON.stringify({ ...base, images: "nope" }))).toThrow(/not a list/);
    expect(() =>
      parseCloudPayload(
        JSON.stringify({ ...base, images: [{ cardId: 1, avatar: null, art: null }] }),
      ),
    ).toThrow(/tracking number/);
    expect(() =>
      parseCloudPayload(
        JSON.stringify({
          ...base,
          images: [
            { cardId: 1, trackingNumber: "VF-0001", avatar: { mime: "image/bmp", data: "AAAA", animated: false }, art: null },
          ],
        }),
      ),
    ).toThrow(/unsupported MIME/);
  });

  test("cards with the five profile fields round-trip; old cards without them still parse", () => {
    const withProfile = buildCloudPayload({
      cards: [
        {
          id: 1,
          character: "Vanessa",
          tracking_number: "VF-0001",
          country: "USA",
          favorite_food: "ramen",
          astro_sign: "Leo",
          quote: "Ten years too early.",
          hobby: "arcade runs",
        },
      ],
      matches: [],
      vfnetCards: [],
      vfmaniaLinks: [],
      playtime: [],
    });
    const back = parseCloudPayload(JSON.stringify(withProfile));
    const card = back.cards[0] as Record<string, unknown>;
    expect(card.country).toBe("USA");
    expect(card.favorite_food).toBe("ramen");
    expect(card.astro_sign).toBe("Leo");
    expect(card.quote).toBe("Ten years too early.");
    expect(card.hobby).toBe("arcade runs");

    // A v1 save from before the fields existed: no profile keys at all.
    // The pull restores them as blank (server-side profileFields).
    const old = parseCloudPayload(
      JSON.stringify({
        version: 1,
        app: "vf-card-manager",
        exportedAt: new Date().toISOString(),
        cards: [{ id: 1, character: "Akira", tracking_number: "VF-0001" }],
        matches: [],
        vfnetCards: [],
        vfmaniaLinks: [],
        playtime: [],
      }),
    );
    expect(old.cards).toHaveLength(1);
    expect((old.cards[0] as Record<string, unknown>).country).toBeUndefined();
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
