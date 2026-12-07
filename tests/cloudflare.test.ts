import { describe, test, expect } from "bun:test";
import {
  CLOUD_KEY,
  CLOUD_PAYLOAD_VERSION,
  buildCloudPayload,
  parseCloudPayload,
  cloudPush,
  cloudPull,
  directKvUrl,
  WORKER_SNIPPET,
} from "../src/cloudflare";

/** Minimal GIF with n frames (GCE + 1x1 image descriptor per frame). */
function gifB64(frames: number): string {
  const out: number[] = [];
  const push = (...bs: number[]) => out.push(...bs);
  push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61); // GIF89a
  push(0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00); // logical screen descriptor
  push(0x00, 0x00, 0x00, 0xff, 0xff, 0xff); // global colour table
  for (let f = 0; f < frames; f++) {
    push(0x21, 0xf9, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00); // graphic control ext
    push(0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00); // image descriptor
    push(0x02); // LZW minimum code size
    push(0x02, 0x4c, 0x01, 0x00); // one data sub-block + terminator
  }
  push(0x3b); // trailer
  return Buffer.from(new Uint8Array(out)).toString("base64");
}

const tinyJpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");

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
    expect(() => parseCloudPayload(JSON.stringify({ app: "other", version: 1 }))).toThrow(
      /bad app\/version/,
    );
    expect(() =>
      parseCloudPayload(JSON.stringify({ app: "vf-card-manager", version: 1 })),
    ).toThrow(/missing "cards"/);
    expect(() =>
      parseCloudPayload(JSON.stringify({ app: "vf-card-manager", version: 1, cards: [] })),
    ).toThrow(/missing "matches"/);
    expect(() =>
      parseCloudPayload(JSON.stringify({ app: "vf-card-manager", cards: [], matches: [] })),
    ).toThrow(/bad app\/version/);
    expect(() =>
      parseCloudPayload(
        JSON.stringify({
          app: "vf-card-manager",
          version: 1,
          cards: [],
          matches: [],
          vfnetCards: "nope",
        }),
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
    // The pull restores them as blank (normalised to "" here).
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
    expect((old.cards[0] as Record<string, unknown>).country).toBe("");
    expect((old.cards[0] as Record<string, unknown>).favorite_food).toBe("");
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

/** A hosted v2 save: exactly the five top-level fields the hosted app writes. */
const hostedSave = {
  version: 2,
  app: "vf-card-manager",
  exportedAt: "2026-12-05T12:00:00.000Z",
  cards: [
    {
      id: 1,
      ringName: "salveX",
      character: "Vanessa Lewis",
      rank: "10th Kyu",
      color: "#22d3ee",
      notes: "main",
      country: "USA",
      favoriteFood: "ramen",
      astrologicalSign: "Leo",
      quote: "Ten years too early.",
      hobby: "arcade runs",
      trackingNumber: 1,
      createdAt: "2026-12-05T12:00:00.000Z",
      avatar: { mimeType: "image/jpeg", dataBase64: tinyJpegB64 },
      art: { mimeType: "image/gif", dataBase64: gifB64(2) },
    },
    {
      id: 2,
      ringName: "ghost",
      character: "Akira Yuki",
      rank: "1st Dan",
      color: "#f5b83d",
      notes: "",
      country: "",
      favoriteFood: "",
      astrologicalSign: "",
      quote: "",
      hobby: "",
      trackingNumber: 2,
      createdAt: "2026-12-05T12:00:00.000Z",
      avatar: null,
      art: null,
    },
  ],
  matches: [
    {
      cardId: 1,
      source: "arcade",
      result: "win",
      opponentCharacter: "Sarah Bryant",
      note: "",
      playedAt: "2026-12-06T10:00:00.000Z",
    },
  ],
};

describe("Hosted v2 interop (host pushed, repo pulled)", () => {
  test("hosted save has exactly the five hosted fields", () => {
    expect(Object.keys(hostedSave).sort()).toEqual([
      "app",
      "cards",
      "exportedAt",
      "matches",
      "version",
    ]);
  });

  test("hosted v2 save parses and normalises to repo rows", () => {
    const back = parseCloudPayload(JSON.stringify(hostedSave));
    expect(back.version).toBe(CLOUD_PAYLOAD_VERSION);
    expect(back.app).toBe("vf-card-manager");
    expect(back.cards).toHaveLength(2);
    const c0 = back.cards[0] as Record<string, unknown>;
    expect(c0.ring_name).toBe("salveX");
    expect(c0.character).toBe("Vanessa Lewis");
    expect(c0.tracking_number).toBe("VF-0001");
    expect(c0.favorite_food).toBe("ramen");
    expect(c0.astro_sign).toBe("Leo");
    expect(c0.accent).toBe("#22d3ee");
    expect(c0.quote).toBe("Ten years too early.");
    expect(c0.hobby).toBe("arcade runs");
    expect(c0.created_at).toBe("2026-12-05T12:00:00.000Z");
    const c1 = back.cards[1] as Record<string, unknown>;
    expect(c1.ring_name).toBe("ghost");
    expect(c1.tracking_number).toBe("VF-0002");
    // Hosted saves carry no repo extras — they restore as empty lists.
    expect(back.vfnetCards).toEqual([]);
    expect(back.vfmaniaLinks).toEqual([]);
    expect(back.playtime).toEqual([]);
    // The match is remapped to the repo's columns.
    expect(back.matches).toHaveLength(1);
    const m = back.matches[0] as Record<string, unknown>;
    expect(m.card_id).toBe(1);
    expect(m.result).toBe("win");
    expect(m.source).toBe("arcade");
    expect(m.opponent).toBe("Sarah Bryant");
    expect(m.played_at).toBe("2026-12-06T10:00:00.000Z");
    // Inline pictures become images-block entries (animation re-verified).
    expect(back.images).toHaveLength(1);
    expect(back.images?.[0].trackingNumber).toBe("VF-0001");
    expect(back.images?.[0].avatar?.mime).toBe("image/jpeg");
    expect(back.images?.[0].avatar?.animated).toBe(false);
    expect(back.images?.[0].art?.mime).toBe("image/gif");
    expect(back.images?.[0].art?.animated).toBe(true);
  });

  test("any numeric version passes when the app matches", () => {
    const back = parseCloudPayload(
      JSON.stringify({
        version: 99,
        app: "vf-card-manager",
        exportedAt: new Date().toISOString(),
        cards: [],
        matches: [],
      }),
    );
    expect(back.version).toBe(CLOUD_PAYLOAD_VERSION);
    expect(back.cards).toEqual([]);
  });

  test("buildCloudPayload writes the hosted v2 shape and round-trips", () => {
    const built = buildCloudPayload({
      cards: [
        {
          id: 1,
          tracking_number: "VF-0001",
          character: "Vanessa",
          ring_name: "salveX",
          rank: "10th Kyu",
          title: "Defender",
          accent: "#22d3ee",
          notes: "main",
          playtime_seconds: 4685,
          country: "USA",
          favorite_food: "ramen",
          astro_sign: "Leo",
          quote: "q",
          hobby: "h",
          created_at: "2026-12-05T12:00:00.000Z",
          updated_at: "2026-12-06T10:00:00.000Z",
        },
      ],
      matches: [
        {
          id: 7,
          card_id: 1,
          result: "win",
          source: "arcade",
          opponent: "Sarah",
          note: "",
          played_at: "2026-12-06T10:00:00.000Z",
        },
      ],
      vfnetCards: [
        {
          id: 1,
          file_name: "test.card",
          file_size: 123,
          game_version: 0,
          player_id: "42",
          last_sync: null,
          profile_json: null,
        },
      ],
      vfmaniaLinks: [],
      playtime: [
        {
          id: 3,
          label: "Virtua Fighter 5",
          core_name: null,
          path: null,
          playtime_seconds: 4685,
          last_played: "2026-12-07 09:01:09",
          source_file: "vf5.lrtl",
          card_id: null,
        },
      ],
      images: [
        {
          cardId: 1,
          trackingNumber: "VF-0001",
          avatar: { mime: "image/jpeg", data: tinyJpegB64, animated: false },
          art: null,
        },
      ],
    });
    expect(built.version).toBe(2);
    expect(built.app).toBe("vf-card-manager");
    expect("images" in built).toBe(false);
    const card = built.cards[0] as Record<string, unknown>;
    expect(card.ringName).toBe("salveX");
    expect(typeof card.ringName).toBe("string");
    expect(card.character).toBe("Vanessa");
    expect(card.trackingNumber).toBe(1);
    expect(card.color).toBe("#22d3ee");
    expect(card.favoriteFood).toBe("ramen");
    expect(card.astrologicalSign).toBe("Leo");
    expect(card.avatar).toEqual({ mimeType: "image/jpeg", dataBase64: tinyJpegB64 });
    expect(card.art).toBeNull();
    const match = built.matches[0] as Record<string, unknown>;
    expect(match.cardId).toBe(1);
    expect(match.opponentCharacter).toBe("Sarah");
    expect(match.playedAt).toBe("2026-12-06T10:00:00.000Z");
    // Round-trip through the parser: repo rows come back whole.
    const back = parseCloudPayload(JSON.stringify(built));
    const rc = back.cards[0] as Record<string, unknown>;
    expect(rc.ring_name).toBe("salveX");
    expect(rc.tracking_number).toBe("VF-0001");
    expect(rc.title).toBe("Defender");
    expect(rc.playtime_seconds).toBe(4685);
    expect(rc.favorite_food).toBe("ramen");
    expect(rc.astro_sign).toBe("Leo");
    expect(back.vfnetCards).toHaveLength(1);
    expect(back.playtime).toHaveLength(1);
    expect(back.images).toHaveLength(1);
    expect(back.images?.[0].trackingNumber).toBe("VF-0001");
    expect(back.images?.[0].avatar?.mime).toBe("image/jpeg");
    const bm = back.matches[0] as Record<string, unknown>;
    expect(bm.id).toBe(7);
    expect(bm.card_id).toBe(1);
    expect(bm.opponent).toBe("Sarah");
  });

  test("playtime rows never carry source_path (a local filesystem path) into the cloud", () => {
    const built = buildCloudPayload({
      cards: [],
      matches: [],
      vfnetCards: [],
      vfmaniaLinks: [],
      playtime: [
        {
          id: 3,
          label: "Virtua Fighter 4 Tuned",
          core_name: null,
          path: null,
          playtime_seconds: 2125,
          last_played: "2026-12-05 14:30:11",
          source_file: "vf4tuned.lrtl",
          card_id: null,
          is_lindbergh: 0,
          source_path: "/home/salve/.config/retroarch/logs/vf4tuned.lrtl",
          some_future_column: "must not leak either",
        },
      ],
    });
    expect(built.playtime).toHaveLength(1);
    const row = built.playtime[0] as Record<string, unknown>;
    expect(row.label).toBe("Virtua Fighter 4 Tuned");
    expect(row.playtime_seconds).toBe(2125);
    expect(row.source_file).toBe("vf4tuned.lrtl");
    expect("source_path" in row).toBe(false);
    expect("some_future_column" in row).toBe(false);
    expect(JSON.stringify(built)).not.toContain("retroarch/logs");
  });

  test("cloudPush/cloudPull round-trip against a local fake KV", async () => {
    let stored: string | null = null;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (req.method === "PUT") {
          return req.text().then((t) => {
            stored = t;
            return new Response("ok");
          });
        }
        if (req.method === "GET") {
          if (stored === null) return new Response("not found", { status: 404 });
          return new Response(stored, { headers: { "content-type": "application/json" } });
        }
        return new Response("method not allowed", { status: 405 });
      },
    });
    try {
      const payload = buildCloudPayload({
        cards: [
          {
            id: 1,
            tracking_number: "VF-0001",
            character: "Akira",
            ring_name: "ghost",
            rank: "1st Dan",
            title: "",
            accent: "#c0392b",
            notes: "",
            playtime_seconds: 0,
            country: "",
            favorite_food: "",
            astro_sign: "",
            quote: "",
            hobby: "",
            created_at: "2026-12-05T12:00:00.000Z",
            updated_at: "2026-12-05T12:00:00.000Z",
          },
        ],
        matches: [],
        vfnetCards: [],
        vfmaniaLinks: [],
        playtime: [],
      });
      const url = `http://127.0.0.1:${server.port}`;
      await cloudPush({ kind: "worker", workerUrl: url }, payload);
      expect(stored).not.toBeNull();
      const storedDoc = JSON.parse(stored as string) as Record<string, unknown>;
      expect(storedDoc.version).toBe(2);
      expect(storedDoc.app).toBe("vf-card-manager");
      const back = await cloudPull({ kind: "worker", workerUrl: url });
      expect(back.version).toBe(2);
      expect(back.cards).toHaveLength(1);
      expect((back.cards[0] as Record<string, unknown>).ring_name).toBe("ghost");
      expect((back.cards[0] as Record<string, unknown>).tracking_number).toBe("VF-0001");
    } finally {
      server.stop();
    }
  });
});
