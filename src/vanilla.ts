// Faithful port of flyinghead/vfnet's VanillaAccessCode (GPL-3.0, (C) 2023 flyinghead).
// Source: src/main/java/com/flyinghead/vf4/VanillaAccessCode.java
//   makeCode(id): MD5 of the id formatted "%08d" (first 8 chars), bit-twiddled
//   over digest bytes 0–15, returned as "%07d".
// Java int semantics: id is a signed 32-bit int; "%08d" zero-pads to width 8
// (sign included), then substring(0, 8) keeps the first 8 chars — so ids with
// more than 8 decimal digits are truncated, e.g. 0x53703357 -> "13979610".
// Covered by tests/vanilla.test.ts against VanillaAccessCodeTest vectors.

/** Java String.format("%08d", id) for a signed 32-bit int. */
export function javaFormat08d(id: number): string {
  const n = id | 0;
  let s: string;
  if (n >= 0) {
    s = String(n).padStart(8, "0");
  } else {
    // Java: "-0000005" — sign counts toward the width of 8.
    s = "-" + String(-n).padStart(7, "0");
  }
  return s.slice(0, 8);
}

function md5Ascii(s: string): Uint8Array {
  const hasher = new Bun.CryptoHasher("md5");
  hasher.update(s);
  return hasher.digest();
}

/** The 7-digit VF4 vanilla access code for a card's internal id. */
export function makeCode(id: number): string {
  const s = javaFormat08d(id);
  const d = md5Ascii(s);
  // d[i] are unsigned bytes (0–255); Java's signed bytes are masked with
  // & 0xff / & 0x7f etc. in the original, which is identical here.
  const v =
    (((d[2] & 0x7f) << 16) | ((d[1] & 0xff) << 8) | (d[0] & 0xff)) ^
    (((d[5] & 0x3f) << 17) | ((d[4] & 0xff) << 9) | ((d[3] & 0xff) << 1) | ((d[2] & 0x80) >> 7)) ^
    (((d[8] & 0x1f) << 18) | ((d[7] & 0xff) << 10) | ((d[6] & 0xff) << 2) | ((d[5] & 0xc0) >> 6)) ^
    (((d[11] & 0xf) << 19) | ((d[10] & 0xff) << 11) | ((d[9] & 0xff) << 3) | ((d[8] & 0xe0) >> 5)) ^
    (((d[14] & 0x7) << 20) | ((d[13] & 0xff) << 12) | ((d[12] & 0xff) << 4) | ((d[11] & 0xf0) >> 4)) ^
    (((d[15] & 0xff) << 5) | ((d[14] & 0xf8) >> 3));
  // v is always < 2^23, so %07d is exactly 7 digits.
  return String(v >>> 0).padStart(7, "0");
}

/**
 * Derive the vfnet player id for a registered .card.
 * The .card binary is 128 bytes (never uploaded or parsed here — the user
 * supplies the numbers from their own card):
 * - Vanilla (bytes[37]==0 && bytes[38]==0): player id = makeCode of the
 *   big-endian int32 at offset 4.
 * - Evo / Final Tuned: player id = little-endian 24-bit int at offset 39.
 */
export function vanillaPlayerId(cardInternalId: number): string {
  return makeCode(cardInternalId);
}

export function evoPlayerId(byte39: number, byte40: number, byte41: number): number {
  return (byte39 & 0xff) | ((byte40 & 0xff) << 8) | ((byte41 & 0xff) << 16);
}
