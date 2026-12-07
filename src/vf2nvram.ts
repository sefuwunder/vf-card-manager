// Virtua Fighter 2 (mr-finster recomp) NVRAM decoders.
// Pure functions — no I/O. Covered by tests/vf2nvram.test.ts.
//
// Sources (verified against the recomp source, ~/workspace/your_files/
// vf2-recomp-tutorial/src):
// - machine/model2a.cpp: the test-mode settings block in backup RAM
//   (SETTINGS 0x3300, CRC-16 CCITT poly 0x1021 init 0, stored low byte
//   first; tag "VIRTUA FIGHTER 2" at +8, length byte +6 = 0x18; coin byte
//   +0x24, 0x19 = FREE PLAY; the CRC covers SETTINGS+from..SETTINGS+0x2f
//   where `from` is found by scanning 0x1a..0x24) and the GAME ASSIGNMENT
//   block (0x3340-0x335C, own CRC-16 at 0x3302; difficulty sets
//   {width, energy1P, energyVS}; flags byte 0x3351; energies 1P 0x3352 /
//   VS 0x3354, 16-bit little-endian).
// - machine/random_fighter.cpp: the bookkeeping matches-by-fighter table
//   (backup RAM 0x36a4: 12x12, rows of 48 bytes by P1's fighter number,
//   two u16 a column by P2's — the second is the match count), the
//   play-time count after it (0x38e4), and the ranking (backup RAM 0x3100:
//   20 entries of 16 bytes, +0 the time, +4 the initials, +0x0a the
//   fighter without the costume). Fighter numbers (random_fighter.cpp):
//   0 Akira, 1 Jacky, 2 Sarah, 3 Kage, 4 Lau, 5 Jeffry, 6 Pai, 7 Wolf,
//   8 Shun, 9 Dural, 10 Lion, 11 MUE, 12 KOJAC.
// - machine/model2a.cpp + host/main.cpp: the EEPROM is the 93C46's 64
//   cells of 16 bits, saved as the host's raw u16 array (128 bytes);
//   backup RAM is 16 KiB (backup1).
//
// Honest limits, stated here and in the README, not guessed:
// - The matches table's FIRST u16 per column is read as P1's wins
//   against that P2 — the natural reading of a wins/matches pair, but
//   the recomp source names only the second u16 (the match count).
// - Ranking time (+0) and the play-time count (0x38e4) are raw u32s:
//   their units are not documented in the recomp source.
// - Coin-chute / credit counters (coins inserted, games played) are NOT
//   decoded: their offsets are documented in neither the recomp source
//   nor MAME's model2 driver (src/mame/sega/model2.cpp maps backup RAM
//   as one opaque 16 KiB NVRAM device, "backup1"; coin counting is
//   MAME's generic bookkeeping device — pulse counters, not backup-RAM
//   offsets). They are shown raw, never guessed.

export const VF2_BACKUP1_SIZE = 16384;
export const VF2_EEPROM_SIZE = 128;

/** File size tells the two NVRAM files apart; anything else is neither. */
export function vf2NvramKind(size: number): "eeprom" | "backup1" | null {
  if (size === VF2_EEPROM_SIZE) return "eeprom";
  if (size === VF2_BACKUP1_SIZE) return "backup1";
  return null;
}

/** Fighter names by the game's fighter number (0-12). */
export const VF2_FIGHTERS = [
  "Akira",
  "Jacky",
  "Sarah",
  "Kage",
  "Lau",
  "Jeffry",
  "Pai",
  "Wolf",
  "Shun",
  "Dural",
  "Lion",
  "MUE",
  "KOJAC",
] as const;

export function vf2FighterName(n: number): string | null {
  return n >= 0 && n < VF2_FIGHTERS.length ? VF2_FIGHTERS[n] : null;
}

/** CRC-16/CCITT: poly 0x1021, init 0, MSB-first — as model2a.cpp computes it. */
export function crc16Ccitt(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i] << 8;
    for (let k = 0; k < 8; k++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function u16le(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

function u32le(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function asciiAt(buf: Uint8Array, off: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    const c = buf[off + i];
    if (c < 0x20 || c > 0x7e) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

// ---------------------------------------------------------------- backup1

const SETTINGS = 0x3300;
const SETTINGS_END = SETTINGS + 0x30;
const ASSIGN = SETTINGS + 0x40;
const ASSIGN_END = SETTINGS + 0x5d;
const ASSIGN_CRC = SETTINGS + 2;
const MATCHES_AT = 0x36a4;
const PLAY_TIME_AT = 0x38e4;
const RANK_AT = 0x3100;
const RANK_N = 20;

export const VF2_DIFFICULTIES = ["EASY", "NORMAL", "HARD", "HARDEST"] as const;
/** {ring width (x100), energy 1P, energy VS} per difficulty, model2a.cpp. */
export const VF2_DIFFICULTY_SETS = [
  { width: 16, energy1P: 176, energyVS: 220 },
  { width: 15, energy1P: 160, energyVS: 200 },
  { width: 14, energy1P: 144, energyVS: 180 },
  { width: 13, energy1P: 128, energyVS: 160 },
] as const;

export interface Vf2SettingsBlock {
  /** Tag + length + a matching CRC; false on a bad CRC or a short file. */
  valid: boolean;
  /** Where the CRC'd bytes start (0x1a-0x24); 0 when invalid. */
  from: number;
  /** Coin byte at +0x24; null when the settings are invalid. */
  coinSetting: number | null;
  /** Coin byte 0x19. */
  freePlay: boolean;
  storedCrc: number | null;
}

export interface Vf2Assignment {
  /** Requires valid settings plus a matching assignment CRC. */
  valid: boolean;
  matchCount1P: number | null;
  matchCountVS: number | null;
  difficulty: number | null;
  difficultyName: string | null;
  /** The bit set means OFF for these two. */
  advertiseSound: boolean | null;
  continues: boolean | null;
  /** Bit 0x40: the VERSION 2.1 switch. */
  version21: boolean | null;
  /** Bit 0x20: VS FINISH on. */
  vsFinish: boolean | null;
  /** Ring width in hundreds (0x334f). */
  ringWidth: number | null;
  energy1P: number | null;
  energyVS: number | null;
  /** What the difficulty set prescribes; null when difficulty is unknown. */
  expectedEnergy1P: number | null;
  expectedEnergyVS: number | null;
  expectedWidth: number | null;
  storedCrc: number | null;
}

export interface Vf2MatchCell {
  /** First u16 per column — read as P1's wins vs that P2 (see header). */
  wins: number;
  /** Second u16 per column — the match count. */
  matches: number;
}

export interface Vf2RankingEntry {
  /** Raw u32 at +0; the time's units are not documented. */
  timeRaw: number;
  initials: string;
  fighter: number;
  fighterName: string | null;
  /** True when the 16 bytes are all 0x00 or all 0xFF (no entry stored). */
  empty: boolean;
  rawHex: string;
}

export interface Vf2BackupDecode {
  size: number;
  isBackup1: boolean;
  settings: Vf2SettingsBlock;
  assignment: Vf2Assignment;
  /** 12 rows (P1 fighter 0-11) x 12 columns (P2 fighter 0-11). */
  matchesByFighter: Vf2MatchCell[][];
  /** Raw u32 at 0x38e4; units not documented. Null on a short file. */
  playTimeRaw: number | null;
  ranking: Vf2RankingEntry[];
}

/** Where the settings CRC'd bytes start (0 when the settings aren't valid). */
function settingsFrom(buf: Uint8Array): number {
  if (buf.length < SETTINGS_END) return 0;
  if (asciiAt(buf, SETTINGS + 8, 16) !== "VIRTUA FIGHTER 2") return 0;
  if (buf[SETTINGS + 6] !== 0x18 || buf[SETTINGS + 7] !== 0) return 0;
  const stored = u16le(buf, SETTINGS);
  for (let from = 0x1a; from <= 0x24; from++) {
    if (crc16Ccitt(buf, SETTINGS + from, SETTINGS + 0x2f) === stored) return from;
  }
  return 0;
}

/** Decode a VF2 backup1 file. Never throws on short or corrupt input. */
export function decodeVf2Backup(buf: Uint8Array): Vf2BackupDecode {
  const isBackup1 = buf.length === VF2_BACKUP1_SIZE;
  const from = settingsFrom(buf);
  const settingsValid = from !== 0;
  const coinSetting = settingsValid ? buf[SETTINGS + 0x24] : null;
  const settings: Vf2SettingsBlock = {
    valid: settingsValid,
    from,
    coinSetting,
    freePlay: coinSetting === 0x19,
    storedCrc: buf.length >= SETTINGS + 2 ? u16le(buf, SETTINGS) : null,
  };

  const assignStored =
    buf.length >= ASSIGN_CRC + 2 ? u16le(buf, ASSIGN_CRC) : null;
  const assignCrcOk =
    settingsValid &&
    buf.length >= ASSIGN_END &&
    assignStored === crc16Ccitt(buf, ASSIGN, ASSIGN_END);
  const difficulty =
    assignCrcOk && buf.length > SETTINGS + 0x42 ? buf[SETTINGS + 0x42] : null;
  const diffSet =
    difficulty !== null && difficulty >= 0 && difficulty < VF2_DIFFICULTY_SETS.length
      ? VF2_DIFFICULTY_SETS[difficulty]
      : null;
  const flags = assignCrcOk && buf.length > SETTINGS + 0x51 ? buf[SETTINGS + 0x51] : null;
  const assignment: Vf2Assignment = {
    valid: assignCrcOk,
    matchCount1P: assignCrcOk ? buf[SETTINGS + 0x40] : null,
    matchCountVS: assignCrcOk ? buf[SETTINGS + 0x41] : null,
    difficulty,
    difficultyName:
      difficulty !== null && difficulty >= 0 && difficulty < VF2_DIFFICULTIES.length
        ? VF2_DIFFICULTIES[difficulty]
        : null,
    // ADVERTISE SOUND and CONTINUE are on while their bit is clear.
    advertiseSound: flags === null ? null : (flags & 0x01) === 0,
    continues: flags === null ? null : (flags & 0x02) === 0,
    version21: flags === null ? null : (flags & 0x40) !== 0,
    vsFinish: flags === null ? null : (flags & 0x20) !== 0,
    ringWidth: assignCrcOk ? buf[SETTINGS + 0x4f] : null,
    energy1P: assignCrcOk ? u16le(buf, SETTINGS + 0x52) : null,
    energyVS: assignCrcOk ? u16le(buf, SETTINGS + 0x54) : null,
    expectedEnergy1P: diffSet ? diffSet.energy1P : null,
    expectedEnergyVS: diffSet ? diffSet.energyVS : null,
    expectedWidth: diffSet ? diffSet.width : null,
    storedCrc: assignStored,
  };

  const matchesByFighter: Vf2MatchCell[][] = [];
  for (let r = 0; r < 12; r++) {
    const row: Vf2MatchCell[] = [];
    for (let c = 0; c < 12; c++) {
      const off = MATCHES_AT + r * 48 + c * 4;
      if (buf.length >= off + 4) {
        row.push({ wins: u16le(buf, off), matches: u16le(buf, off + 2) });
      } else {
        row.push({ wins: 0, matches: 0 });
      }
    }
    matchesByFighter.push(row);
  }

  const playTimeRaw = buf.length >= PLAY_TIME_AT + 4 ? u32le(buf, PLAY_TIME_AT) : null;

  const ranking: Vf2RankingEntry[] = [];
  for (let i = 0; i < RANK_N; i++) {
    const off = RANK_AT + i * 16;
    if (buf.length < off + 16) {
      ranking.push({
        timeRaw: 0,
        initials: "",
        fighter: 0,
        fighterName: null,
        empty: true,
        rawHex: "",
      });
      continue;
    }
    const entry = buf.subarray(off, off + 16);
    const allFF = entry.every((b) => b === 0xff);
    const allZero = entry.every((b) => b === 0);
    const fighter = buf[off + 0x0a];
    ranking.push({
      timeRaw: u32le(buf, off),
      initials: asciiAt(buf, off + 4, 3),
      fighter,
      fighterName: vf2FighterName(fighter),
      empty: allFF || allZero,
      rawHex: toHex(entry),
    });
  }

  return { size: buf.length, isBackup1, settings, assignment, matchesByFighter, playTimeRaw, ranking };
}

// ---------------------------------------------------------------- EEPROM

export interface Vf2EepromDecode {
  size: number;
  isEeprom: boolean;
  /** 64 cells, u16 little-endian — the file is the host's raw cell array. */
  cells: number[];
  hex: string;
}

/** Decode a VF2 93C46 EEPROM file (128 bytes). Never throws. */
export function decodeVf2Eeprom(buf: Uint8Array): Vf2EepromDecode {
  const cells: number[] = [];
  for (let i = 0; i < 64; i++) {
    const off = i * 2;
    cells.push(buf.length >= off + 2 ? u16le(buf, off) : 0);
  }
  return {
    size: buf.length,
    isEeprom: buf.length === VF2_EEPROM_SIZE,
    cells,
    hex: toHex(buf),
  };
}
