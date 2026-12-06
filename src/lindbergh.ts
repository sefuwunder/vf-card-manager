// Sega Lindbergh (linuxloader core) file decoders.
// Pure functions — no I/O. Covered by tests/lindbergh.test.ts.
//
// Sources (verified against the loader source, lindbergh-loader/linuxloader
// main, and docs.libretro.com/library/linuxloader):
// - src/loader/hardware/lindbergh/eepromSettings.c — EEPROM section layout
//   and CRC; src/loader/config/config.h — DVP table (ELF CRC defines),
//   GameRegion, VF5CabinetMode; src/loader/hardware/lindbergh/cardReader.c
//   — .crd card file format; src/loader/config/gameData.c — game list.
// - RetroArch keeps per-game saves at saves/linuxloader/DVP-XXXX.eeprom.bin
//   and DVP-XXXX.sram.bin; the standalone loader keeps eeprom.bin /
//   sram.bin in the game folder (linuxloader.ini [Paths] EEPROM_PATH /
//   SRAM_PATH, defaults "eeprom.bin" / "sram.bin").
// - The core has NO save states and NO memory monitoring, so there is no
//   RetroAchievements support for Lindbergh — none is wired in here.
// - SRAM and the .crd player-data blocks have no documented layout: they
//   are shown as raw hex, never guessed.

/** DVP code -> game label, from the loader's config.h ELF-CRC defines. */
export const LINDBERGH_GAMES: Record<string, string> = {
  "DVP-0008": "Virtua Fighter 5",
  "DVP-0008A": "Virtua Fighter 5 Rev A",
  "DVP-0008B": "Virtua Fighter 5 Rev B",
  "DVP-0008E": "Virtua Fighter 5 Rev E (Public C)",
  "DVP-0043": "Virtua Fighter 5 Export",
  "DVP-5019A": "Virtua Fighter 5 Final Showdown Rev A",
  "DVP-5020": "Virtua Fighter 5 Final Showdown Rev B",
  "DVP-5004": "Virtua Fighter 5 R",
  "DVP-5004D": "Virtua Fighter 5 R Rev D",
  "DVP-5004G": "Virtua Fighter 5 R Rev G",
};

/** Game label for a DVP code, or null when it is not a VF game. */
export function gameForDvp(dvp: string): string | null {
  return LINDBERGH_GAMES[dvp.trim().toUpperCase()] ?? null;
}

/** Pull "DVP-0008" out of "DVP-0008.eeprom.bin"; null for bare names. */
export function dvpFromFileName(name: string): string | null {
  const m = /DVP-[0-9A-Z]+/i.exec(name);
  return m ? m[0].toUpperCase() : null;
}

// ---------------------------------------------------------------- CRC32
// The loader's genCrc (eepromSettings.c): standard CRC-32 table, poly
// 0xEDB88320, init 0xFFFFFFFF, but NO final XOR — the raw register is the
// stored value. (Standard CRC-32 of "123456789" is 0xCBF43926; this
// variant returns 0x340BC6D9 — see the test.)

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let j = 0; j < 8; j++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    table[i] = crc >>> 0;
  }
  return table;
})();

/** Loader-style CRC32: init 0xFFFFFFFF, no final XOR. */
export function lindberghCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(bytes[i] ^ crc) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

// ---------------------------------------------------------------- EEPROM

export interface EepromSectionStatus {
  name: string;
  offset: number;
  size: number;
  /** False when the file ends before this section. */
  present: boolean;
  /** Stored vs computed CRC agree; null when the section is absent. */
  crcOk: boolean | null;
  storedCrc: number | null;
  computedCrc: number | null;
  /** The duplicate copy at offset+0x200 matches the primary; null when absent. */
  dupOk: boolean | null;
}

export interface EthSettings {
  dhcp: number;
  ip: string;
  netmask: string;
  /** The three further address fields (+20/+24/+28); the loader source does not label their roles. */
  otherAddresses: string[];
}

export interface EepromDecode {
  size: number;
  /** Under 832 bytes the loader treats the file as uninitialized (SEGABOOT). */
  uninitialized: boolean;
  region: string | null;
  serial: string | null;
  eth0: EthSettings | null;
  eth1: EthSettings | null;
  coinChuteType: string | null;
  serviceType: string | null;
  freeplay: boolean | null;
  /** Only when the file is larger than 0x1000 (byte at 0x1017). */
  cabinetMode: string | null;
  /** Full BACKUP section as hex; null when absent. Layout undocumented. */
  backupHex: string | null;
  sections: EepromSectionStatus[];
}

const EEPROM_SECTIONS = [
  { name: "STATIC", offset: 0x0000, size: 0x20 },
  { name: "NETWORK_TYPE", offset: 0x00a0, size: 0x10 },
  { name: "ETH0", offset: 0x00b0, size: 0x20 },
  { name: "ETH1", offset: 0x00d0, size: 0x20 },
  { name: "CREDIT", offset: 0x0100, size: 0x40 },
  { name: "BACKUP", offset: 0x0400, size: 0x60 },
] as const;

const REGIONS = ["Japan", "USA", "Export"] as const;

function readU32LE(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function ipAt(buf: Uint8Array, off: number): string {
  return `${buf[off]}.${buf[off + 1]}.${buf[off + 2]}.${buf[off + 3]}`;
}

function asciiAt(buf: Uint8Array, off: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    const c = buf[off + i];
    if (c === 0) break;
    if (c < 0x20 || c > 0x7e) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function parseEth(buf: Uint8Array, offset: number): EthSettings {
  return {
    dhcp: buf[offset + 8],
    ip: ipAt(buf, offset + 12),
    netmask: ipAt(buf, offset + 16),
    otherAddresses: [ipAt(buf, offset + 20), ipAt(buf, offset + 24), ipAt(buf, offset + 28)],
  };
}

/** Decode a linuxloader EEPROM file. Never throws on short or corrupt input. */
export function decodeEeprom(buf: Uint8Array): EepromDecode {
  const sections: EepromSectionStatus[] = EEPROM_SECTIONS.map((s) => {
    const present = buf.length >= s.offset + s.size;
    let crcOk: boolean | null = null;
    let storedCrc: number | null = null;
    let computedCrc: number | null = null;
    let dupOk: boolean | null = null;
    if (present) {
      storedCrc = readU32LE(buf, s.offset);
      computedCrc = lindberghCrc32(buf.subarray(s.offset + 4, s.offset + s.size));
      crcOk = storedCrc === computedCrc;
      const dup = s.offset + 0x200;
      if (buf.length >= dup + s.size) {
        dupOk = true;
        for (let i = 0; i < s.size; i++) {
          if (buf[s.offset + i] !== buf[dup + i]) {
            dupOk = false;
            break;
          }
        }
      }
    }
    return { name: s.name, offset: s.offset, size: s.size, present, crcOk, storedCrc, computedCrc, dupOk };
  });

  const has = (offset: number, size: number) => buf.length >= offset + size;
  const region =
    has(0x0000, 0x20) && buf[0x000e] < REGIONS.length ? REGIONS[buf[0x000e]] : has(0x0000, 0x20) ? `Unknown (${buf[0x000e]})` : null;
  const serial = has(0x0000, 0x20) ? asciiAt(buf, 0x000f, 16) || null : null;
  const eth0 = has(0x00b0, 0x20) ? parseEth(buf, 0x00b0) : null;
  const eth1 = has(0x00d0, 0x20) ? parseEth(buf, 0x00d0) : null;
  const coinChuteType = has(0x0100, 0x40)
    ? buf[0x0100 + 35] === 1
      ? "INDIVIDUAL"
      : buf[0x0100 + 35] === 0
        ? "COMMON"
        : `Unknown (${buf[0x0100 + 35]})`
    : null;
  const serviceType = has(0x0100, 0x40)
    ? buf[0x0100 + 36] === 1
      ? "INDIVIDUAL"
      : buf[0x0100 + 36] === 0
        ? "COMMON"
        : `Unknown (${buf[0x0100 + 36]})`
    : null;
  const freeplay = has(0x0100, 0x40) ? buf[0x0100 + 39] === 1 : null;
  const cabinetMode =
    buf.length > 0x1000
      ? { 0x80: "SATELLITE", 0x81: "SERVER", 0x82: "TV", 0x83: "TERMINAL" }[buf[0x1017]] ??
        `Unknown (0x${buf[0x1017].toString(16).padStart(2, "0")})`
      : null;
  const backupHex = has(0x0400, 0x60) ? toHex(buf.subarray(0x0400, 0x0400 + 0x60)) : null;

  return {
    size: buf.length,
    uninitialized: buf.length < 832,
    region,
    serial,
    eth0,
    eth1,
    coinChuteType,
    serviceType,
    freeplay,
    cabinetMode,
    backupHex,
    sections,
  };
}

// ---------------------------------------------------------------- SRAM

export interface SramDecode {
  size: number;
  /** Raw hex; first 4096 bytes only for files over 64 KiB. */
  hex: string;
  truncated: boolean;
}

/** Board SRAM: raw file, size defined by the game — contents unmapped. */
export function decodeSram(buf: Uint8Array): SramDecode {
  const truncated = buf.length > 65536;
  return {
    size: buf.length,
    hex: toHex(truncated ? buf.subarray(0, 4096) : buf),
    truncated,
  };
}

// ---------------------------------------------------------------- .crd card

/** VF5 card header (cardReader.c cardHeaderVf5): 56 bytes. */
export const VF5_CARD_HEADER: number[] = [
  0x08, 0x00, 0x00, 0x00, 0xe5, 0xe7, 0x55, 0xc5, 0x00, 0x00, 0x54, 0x4d, 0x50, 0x10, 0x07, 0x13,
  0x10, 0x41, 0x89, 0x23, 0x00, 0x26, 0x04, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x95, 0x71, 0x55, 0x40, 0x00, 0x00, 0x00, 0x01, 0xaa, 0xaa, 0xaa, 0xaa, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x70, 0x17,
];

export const CARD_FILE_SIZE = 2048;
export const CARD_HEADER_SIZE = 56;
const CARD_BLOCK_SIZE = 8;

export interface CardDecode {
  size: number;
  /** 2048 bytes with the VF5 header. The header is identical for every new card — no per-card serial lives in it. */
  isVf5: boolean;
  headerHex: string;
  /** Player data after the header (1992 bytes); layout unmapped. */
  dataHex: string;
  /** Indices of the 8-byte data blocks that hold non-zero bytes. */
  nonZeroBlocks: number[];
}

/** Check + summarize a .crd card file (Card_01.crd / Card_02.crd). */
export function decodeCard(buf: Uint8Array): CardDecode {
  const isVf5 =
    buf.length === CARD_FILE_SIZE &&
    VF5_CARD_HEADER.every((b, i) => buf[i] === b);
  const nonZeroBlocks: number[] = [];
  if (buf.length > CARD_HEADER_SIZE) {
    const blocks = Math.floor((buf.length - CARD_HEADER_SIZE) / CARD_BLOCK_SIZE);
    for (let n = 0; n < blocks; n++) {
      const start = CARD_HEADER_SIZE + n * CARD_BLOCK_SIZE;
      let nonZero = false;
      for (let i = 0; i < CARD_BLOCK_SIZE; i++) {
        if (buf[start + i] !== 0) {
          nonZero = true;
          break;
        }
      }
      if (nonZero) nonZeroBlocks.push(n);
    }
  }
  return {
    size: buf.length,
    isVf5,
    headerHex: toHex(buf.subarray(0, Math.min(CARD_HEADER_SIZE, buf.length))),
    dataHex: buf.length > CARD_HEADER_SIZE ? toHex(buf.subarray(CARD_HEADER_SIZE)) : "",
    nonZeroBlocks,
  };
}

// ---------------------------------------------------------------- .lindbergh game file

export interface LindberghGameFile {
  /** Program path as written in the file (absolute or relative to it). */
  programPath: string;
  game: string | null;
}

/** Identify the game from the folder / ELF name (vf5, vf5r, vf5fs). */
export function identifyLindberghGame(pathText: string): string | null {
  const s = pathText.toLowerCase();
  if (s.includes("vf5fs") || s.includes("vf5-fs") || s.includes("vf5_fs")) {
    return "Virtua Fighter 5 Final Showdown";
  }
  if (s.includes("vf5r") || s.includes("vf5-r") || s.includes("vf5_r")) return "Virtua Fighter 5 R";
  if (s.includes("vf5")) return "Virtua Fighter 5";
  return null;
}

/** Parse a .lindbergh text file (holds the program path). */
export function parseLindberghFile(text: string, fileName: string): LindberghGameFile {
  const programPath = text.trim().replace(/^["']|["']$/g, "").trim();
  return { programPath, game: identifyLindberghGame(`${programPath} ${fileName}`) };
}

// ---------------------------------------------------------------- linuxloader.ini

export interface LindberghIni {
  eepromPath: string | null;
  sramPath: string | null;
  cardFile1: string | null;
  cardFile2: string | null;
  idCardFolder: string | null;
}

/**
 * Parse linuxloader.ini for the file paths it may override
 * ([Paths] EEPROM_PATH / SRAM_PATH, [Cards] CARDFILE_01 / CARDFILE_02 /
 * ID_CARDFOLDER). Values may be quoted; # starts a comment.
 */
export function parseLindberghIni(text: string): LindberghIni {
  const out: LindberghIni = {
    eepromPath: null,
    sramPath: null,
    cardFile1: null,
    cardFile2: null,
    idCardFolder: null,
  };
  const keys: Record<string, keyof LindberghIni> = {
    EEPROM_PATH: "eepromPath",
    SRAM_PATH: "sramPath",
    CARDFILE_01: "cardFile1",
    CARDFILE_02: "cardFile2",
    ID_CARDFOLDER: "idCardFolder",
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line || line.startsWith("[") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toUpperCase();
    const field = keys[key];
    if (!field) continue;
    const value = line
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim();
    if (value) out[field] = value;
  }
  return out;
}
