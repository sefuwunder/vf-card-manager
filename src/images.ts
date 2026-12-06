// Card images: upload validation + animation detection, zero deps.
// Animation is detected from the image bytes themselves, never from the
// file extension or the browser's MIME guess:
//   GIF  — count image-descriptor (0x2C) blocks by walking the structure.
//   WebP — an ANMF chunk, or the animation bit in the VP8X flags byte.
//   PNG  — an acTL chunk (APNG) before the first IDAT.
// Stills travel to the cloud save as scaled-down JPEGs; animated images
// travel in their original form (see src/cloudflare.ts).

export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];

/** Upload ceiling for one image (same as the hosted app). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Largest single cloud image allowed at all, in base64 chars (sanity cap
    above the 8 MiB animated ceiling, which is ~10.7 MiB of base64). */
export const MAX_CLOUD_IMAGE_B64 = 16 * 1024 * 1024;
/** Same cap in decoded bytes (~525 KiB). */
export const STILL_CLOUD_MAX_BYTES = 525 * 1024;

export function mimeToExt(mime: string): string {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    default:
      return "";
  }
}

export function extToMime(ext: string): string {
  switch (ext.toLowerCase()) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

/** Sniff the real image type from magic bytes. Returns "" when unknown. */
export function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 6) {
    const h = String.fromCharCode(...bytes.subarray(0, 6));
    if (h === "GIF87a" || h === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  return "";
}

function skipSubBlocks(bytes: Uint8Array, pos: number): number {
  while (pos < bytes.length) {
    const size = bytes[pos];
    pos += 1;
    if (size === 0) break;
    pos += size;
  }
  return pos;
}

/**
 * Count frames in a GIF by walking its block structure. Returns 0 for
 * anything that is not a GIF (or is too truncated to read). A 1-frame
 * GIF is a still; 2+ frames is animated.
 */
export function countGifFrames(bytes: Uint8Array): number {
  if (bytes.length < 13) return 0;
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  if (header !== "GIF87a" && header !== "GIF89a") return 0;
  const packed = bytes[10];
  let pos = 13;
  if (packed & 0x80) {
    pos += 3 * (1 << ((packed & 0x07) + 1)); // global colour table
  }
  let frames = 0;
  while (pos < bytes.length) {
    const b = bytes[pos];
    if (b === 0x3b) break; // trailer
    if (b === 0x2c) {
      // Image descriptor: 10 bytes, optional local colour table, then
      // LZW minimum code size + data sub-blocks.
      frames += 1;
      if (pos + 10 > bytes.length) break;
      const ipacked = bytes[pos + 9];
      pos += 10;
      if (ipacked & 0x80) pos += 3 * (1 << ((ipacked & 0x07) + 1));
      pos += 1; // LZW minimum code size
      pos = skipSubBlocks(bytes, pos);
    } else if (b === 0x21) {
      // Extension: introducer + label, then data sub-blocks.
      if (pos + 2 > bytes.length) break;
      pos += 2;
      pos = skipSubBlocks(bytes, pos);
    } else {
      break; // unknown block — stop rather than guess
    }
  }
  return frames;
}

function fourcc(bytes: Uint8Array, pos: number): string {
  return String.fromCharCode(...bytes.subarray(pos, pos + 4));
}

/** True when a WebP carries animation (ANMF chunk or VP8X animation flag). */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (fourcc(bytes, 0) !== "RIFF" || fourcc(bytes, 8) !== "WEBP") return false;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const chunk = fourcc(bytes, pos);
    const size =
      bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24);
    if (chunk === "ANMF") return true;
    if (chunk === "VP8X" && pos + 9 <= bytes.length) {
      const flags = bytes[pos + 8];
      if (flags & 0x10 || flags & 0x02) return true;
    }
    if (size < 0) return false;
    pos += 8 + size + (size % 2); // chunks are even-padded
  }
  return false;
}

/** True when a PNG is animated (an acTL chunk before the first IDAT). */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (sniffImageMime(bytes) !== "image/png") return false;
  let pos = 8;
  while (pos + 8 <= bytes.length) {
    const size =
      (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
    const type = fourcc(bytes, pos + 4);
    if (type === "acTL") return true;
    if (type === "IDAT") return false;
    if (size < 0) return false;
    pos += 12 + size;
  }
  return false;
}

/** True when the bytes hold an animated image of the given MIME type. */
export function isAnimatedImage(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/gif") return countGifFrames(bytes) > 1;
  if (mime === "image/webp") return isAnimatedWebp(bytes);
  if (mime === "image/png") return isAnimatedPng(bytes);
  return false;
}

/** A cloud-save image entry: base64 data + MIME + whether it is animated. */
export interface CloudImage {
  mime: string;
  data: string;
  animated: boolean;
}

function decodeBase64(data: unknown): Uint8Array | null {
  if (typeof data !== "string" || data.length === 0) return null;
  if (data.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  try {
    const buf = Buffer.from(data, "base64");
    // Reject strings that decode to nothing (e.g. all padding).
    if (buf.length === 0) return null;
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

/**
 * Validate one image entry for a cloud save (push or pull). Decodes the
 * base64, checks the MIME allow-list and the size rules, and re-verifies
 * animation from the decoded bytes: stills are capped, animated images
 * may be up to the upload ceiling. Returns the decoded bytes + MIME +
 * the animation flag as actually detected (never trusting the claim).
 */
export function validateCloudImage(img: unknown): {
  bytes: Uint8Array;
  mime: string;
  animated: boolean;
} {
  const entry = img as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") throw new Error("Cloud image entry is not an object.");
  const mime = String(entry.mime ?? "");
  if (!(IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new Error(`Cloud image has an unsupported MIME type: ${mime || "(missing)"}.`);
  }
  const data = String(entry.data ?? "");
  if (data.length > MAX_CLOUD_IMAGE_B64) {
    throw new Error("Cloud image is too large.");
  }
  const bytes = decodeBase64(data);
  if (!bytes) throw new Error("Cloud image data is not valid base64.");
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) throw new Error("Cloud image bytes are not a recognized image (JPG, PNG, WebP or GIF).");
  if (sniffed !== mime) {
    throw new Error(`Cloud image bytes do not match MIME type ${mime}.`);
  }
  const animated = isAnimatedImage(bytes, mime);
  if (!animated && bytes.length > STILL_CLOUD_MAX_BYTES) {
    throw new Error(
      `Cloud still image is ${Math.round(bytes.length / 1024)} KiB, over the ${Math.round(STILL_CLOUD_MAX_BYTES / 1024)} KiB still-image cap.`,
    );
  }
  if (animated && bytes.length > MAX_UPLOAD_BYTES) {
    throw new Error("Cloud animated image is over the 8 MiB upload ceiling.");
  }
  return { bytes, mime, animated };
}

/**
 * Validate an uploaded image file. The type is sniffed from the magic
 * bytes — the browser's content type is not trusted. Returns the
 * extension to store it under.
 */
export function validateImageUpload(bytes: Uint8Array): string {
  if (bytes.length === 0) throw new Error("That file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new Error(`Image is ${Math.round(bytes.length / 1024 / 1024)} MiB — the limit is 8 MiB.`);
  }
  const mime = sniffImageMime(bytes);
  if (!mime) {
    throw new Error("That file is not a recognized image. Use JPG, PNG, WebP or GIF.");
  }
  return mimeToExt(mime);
}
