// Image animation detection + upload/cloud validation.
// Fixtures are hand-built minimal files — no real pictures in the repo.

import { describe, test, expect } from "bun:test";
import {
  countGifFrames,
  isAnimatedWebp,
  isAnimatedPng,
  isAnimatedImage,
  sniffImageMime,
  validateImageUpload,
  validateCloudImage,
  STILL_CLOUD_MAX_BYTES,
} from "../src/images";

/** Minimal GIF with n frames (GCE + 1x1 image descriptor per frame). */
function gif(frames: number): Uint8Array {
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
  return new Uint8Array(out);
}

function u32le(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
}

function u32be(n: number): number[] {
  return [(n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** RIFF chunk: FourCC, little-endian size, data, even-padded. */
function riffChunk(fourcc: string, data: number[]): number[] {
  const out: number[] = [];
  for (const c of fourcc) out.push(c.charCodeAt(0));
  out.push(...u32le(data.length));
  out.push(...data);
  if (data.length % 2) out.push(0);
  return out;
}

/** PNG chunk: big-endian length, type, data, CRC (detector ignores CRC). */
function pngChunk(type: string, data: number[]): number[] {
  const out: number[] = [...u32be(data.length)];
  for (const c of type) out.push(c.charCodeAt(0));
  out.push(...data);
  out.push(0, 0, 0, 0);
  return out;
}

/** Minimal WebP: VP8X chunk (flags) or a bare ANMF chunk. */
function webp(opts: { vp8xFlags?: number; anmf?: boolean; vp8l?: boolean }): Uint8Array {
  const body: number[] = [];
  for (const c of "WEBP") body.push(c.charCodeAt(0));
  if (opts.vp8l) {
    body.push(...riffChunk("VP8L", [0x2f, 0x00, 0x00, 0x00, 0x00]));
  } else {
    if (opts.vp8xFlags !== undefined) {
      body.push(...riffChunk("VP8X", [opts.vp8xFlags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    }
    if (opts.anmf) {
      body.push(...riffChunk("ANMF", new Array(16).fill(0)));
    }
  }
  const out: number[] = [];
  for (const c of "RIFF") out.push(c.charCodeAt(0));
  out.push(...u32le(body.length));
  out.push(...body);
  return new Uint8Array(out);
}

/** Minimal PNG, optionally with an acTL chunk (APNG) before IDAT. */
function png(animated: boolean): Uint8Array {
  const out: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  out.push(...pngChunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
  if (animated) out.push(...pngChunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0]));
  out.push(...pngChunk("IDAT", [0x78, 0x9c, 0x62, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]));
  out.push(...pngChunk("IEND", []));
  return new Uint8Array(out);
}

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function padTo(bytes: Uint8Array, size: number): Uint8Array {
  // Pad a GIF with trailing comment extensions so it stays a valid GIF
  // while reaching the target size (comment sub-blocks, max 255 each).
  const out = [...bytes.slice(0, -1)]; // drop trailer
  let remaining = size - out.length - 1;
  while (remaining > 0) {
    const n = Math.min(255, remaining - 4);
    if (n <= 0) break;
    out.push(0x21, 0xfe, n, ...new Array(n).fill(0x41), 0x00);
    remaining -= n + 4;
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

describe("animation detection from bytes", () => {
  test("GIF frame count walks the block structure", () => {
    expect(countGifFrames(gif(1))).toBe(1);
    expect(countGifFrames(gif(2))).toBe(2);
    expect(countGifFrames(gif(5))).toBe(5);
    expect(countGifFrames(new Uint8Array([1, 2, 3]))).toBe(0);
    expect(countGifFrames(new Uint8Array(0))).toBe(0);
    // Truncated mid-frame still counts the frames seen so far.
    expect(countGifFrames(gif(3).subarray(0, 40))).toBe(1);
  });

  test("animated WebP: ANMF chunk or VP8X animation flag", () => {
    expect(isAnimatedWebp(webp({ vp8xFlags: 0x00 }))).toBe(false);
    expect(isAnimatedWebp(webp({ vp8xFlags: 0x10 }))).toBe(true);
    expect(isAnimatedWebp(webp({ anmf: true }))).toBe(true);
    expect(isAnimatedWebp(webp({ vp8l: true }))).toBe(false);
    expect(isAnimatedWebp(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  test("APNG: acTL before IDAT", () => {
    expect(isAnimatedPng(png(false))).toBe(false);
    expect(isAnimatedPng(png(true))).toBe(true);
  });

  test("isAnimatedImage dispatches by MIME", () => {
    expect(isAnimatedImage(gif(1), "image/gif")).toBe(false);
    expect(isAnimatedImage(gif(2), "image/gif")).toBe(true);
    expect(isAnimatedImage(webp({ anmf: true }), "image/webp")).toBe(true);
    expect(isAnimatedImage(webp({ vp8xFlags: 0 }), "image/webp")).toBe(false);
    expect(isAnimatedImage(png(true), "image/png")).toBe(true);
    expect(isAnimatedImage(png(false), "image/png")).toBe(false);
    expect(isAnimatedImage(gif(2), "image/jpeg")).toBe(false);
  });

  test("sniffImageMime reads magic bytes", () => {
    expect(sniffImageMime(gif(1))).toBe("image/gif");
    expect(sniffImageMime(png(false))).toBe("image/png");
    expect(sniffImageMime(webp({ vp8l: true }))).toBe("image/webp");
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageMime(new Uint8Array([1, 2, 3, 4]))).toBe("");
  });
});

describe("upload validation", () => {
  test("accepts real image bytes, returns the extension", () => {
    expect(validateImageUpload(gif(1))).toBe("gif");
    expect(validateImageUpload(png(false))).toBe("png");
    expect(validateImageUpload(webp({ vp8l: true }))).toBe("webp");
    expect(validateImageUpload(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).toBe("jpg");
  });

  test("rejects empty, spoofed and oversize files", () => {
    expect(() => validateImageUpload(new Uint8Array(0))).toThrow(/empty/);
    // Text bytes claiming nothing: not a recognized image.
    expect(() => validateImageUpload(new TextEncoder().encode("not an image at all"))).toThrow(/not a recognized image/);
    expect(() => validateImageUpload(new Uint8Array(9 * 1024 * 1024).fill(0xff))).toThrow(/8 MiB/);
  });
});

describe("cloud image validation", () => {
  test("small still JPEG passes, animated GIF passes", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(1000).fill(0x11)]);
    const r = validateCloudImage({ mime: "image/jpeg", data: b64(jpeg), animated: false });
    expect(r.animated).toBe(false);
    expect(r.mime).toBe("image/jpeg");
    expect(r.bytes.length).toBe(jpeg.length);
    const g = validateCloudImage({ mime: "image/gif", data: b64(gif(3)), animated: true });
    expect(g.animated).toBe(true);
  });

  test("animation is re-detected, never trusted from the claim", () => {
    // Claimed animated, actually a still JPEG: still cap applies.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(100).fill(0x11)]);
    const r = validateCloudImage({ mime: "image/jpeg", data: b64(jpeg), animated: true });
    expect(r.animated).toBe(false);
  });

  test("oversize still is rejected, oversize animated is rejected past 8 MiB", () => {
    const bigStill = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(STILL_CLOUD_MAX_BYTES).fill(0x11)]);
    expect(() => validateCloudImage({ mime: "image/jpeg", data: b64(bigStill), animated: false })).toThrow(/over the/);
    const bigAnim = padTo(gif(2), 7 * 1024 * 1024);
    expect(validateCloudImage({ mime: "image/gif", data: b64(bigAnim), animated: true }).animated).toBe(true);
    const tooBig = padTo(gif(2), 9 * 1024 * 1024);
    expect(() => validateCloudImage({ mime: "image/gif", data: b64(tooBig), animated: true })).toThrow(/8 MiB/);
  });

  test("bad base64, bad MIME and MIME/bytes mismatch are rejected", () => {
    expect(() => validateCloudImage({ mime: "image/jpeg", data: "!!!not-base64!!!", animated: false })).toThrow(/base64/);
    expect(() => validateCloudImage({ mime: "image/bmp", data: b64(gif(1)), animated: false })).toThrow(/unsupported MIME/);
    expect(() => validateCloudImage({ mime: "image/png", data: b64(gif(1)), animated: false })).toThrow(/do not match/);
    expect(() => validateCloudImage({ mime: "image/jpeg", data: b64(new TextEncoder().encode("hello world")), animated: false })).toThrow(/not a recognized image/);
    expect(() => validateCloudImage(null)).toThrow();
  });
});
