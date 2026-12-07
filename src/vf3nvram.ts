// Virtua Fighter 3tb (mr-finster recomp) NVRAM decoders.
// Pure functions — no I/O. Covered by tests/vf3nvram.test.ts.
//
// Sources (verified against the recomp source, src/machine/profile.cpp,
// model3.h, src/host/main.cpp): the files live in data/vf3tb/ — `backup`
// is exactly 131,072 bytes and `eeprom` is 128 bytes (the 93C46's 64
// cells). There are no backup1 files for this recomp.
//
// ONLY the coin and game-assignment bytes in `backup` are decoded:
//   coin setting 0x1E033 (1-27, 27 = FREE PLAY), credits 0x1E037,
//   free_play byte 0x1E03B; game assignments at 0x1E000: rounds 1P +2,
//   rounds VS +3, difficulty +6 (0-3 EASY/NORMAL/HARD/HARDEST), demo
//   sound +7 (0=ON, 1=OFF), energies as big-endian u32 at +8 (CPU) and
//   +12 (VS), stage select +0x17 (0=CHALLENGER, 1=OFF, 2=VARIABLE,
//   3=FULL), country +0x1E (0=JAPAN, 1=USA, 2=EXPORT, 3=ASIA), team mode
//   +0x23 (0=3v3, 1=1v1).
//
// Everything else is shown as raw hex, never guessed: the name-like
// region at 0x1a000, the number-like region at 0x1c000, the words at
// 0x1E050, the EEPROM cell meanings, and the coin counters are all
// unmapped in the recomp source.

export const VF3_BACKUP_SIZE = 131072;
export const VF3_EEPROM_SIZE = 128;

/** File size tells the two NVRAM files apart; anything else is neither. */
export function vf3NvramKind(size: number): "eeprom" | "backup" | null {
  if (size === VF3_EEPROM_SIZE) return "eeprom";
  if (size === VF3_BACKUP_SIZE) return "backup";
  return null;
}

export const VF3_DIFFICULTIES = ["EASY", "NORMAL", "HARD", "HARDEST"] as const;
export const VF3_STAGE_SELECTS = ["CHALLENGER", "OFF", "VARIABLE", "FULL"] as const;
export const VF3_COUNTRIES = ["JAPAN", "USA", "EXPORT", "ASIA"] as const;
export const VF3_TEAM_MODES = ["3v3", "1v1"] as const;

function u32be(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function u16le(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

// ---------------------------------------------------------------- backup

const ASSIGN_AT = 0x1e000;
const NAME_REGION_AT = 0x1a000;
const NUMBER_REGION_AT = 0x1c000;
const WORDS_AT = 0x1e050;
/** Raw windows shown for the unmapped regions (bytes each). */
export const VF3_RAW_WINDOW = 256;
export const VF3_WORDS_WINDOW = 16;

export interface Vf3BackupDecode {
  size: number;
  isBackup: boolean;
  /** Coin setting byte at 0x1E033 (1-27); null on a short file. */
  coinSetting: number | null;
  /** Coin setting 27. */
  freePlay: boolean;
  /** Credits byte at 0x1E037; null on a short file. */
  credits: number | null;
  /** Raw free_play byte at 0x1E03B; null on a short file. */
  freePlayByte: number | null;
  /** Rounds to win, 1P (+2); null on a short file. */
  rounds1P: number | null;
  /** Rounds to win, VS (+3); null on a short file. */
  roundsVS: number | null;
  difficulty: number | null;
  difficultyName: string | null;
  /** Demo sound byte +7: 0 = ON, 1 = OFF. True means the demo sound plays. */
  demoSoundOn: boolean | null;
  /** CPU energy, big-endian u32 at +8. */
  energyCpu: number | null;
  /** VS energy, big-endian u32 at +12. */
  energyVs: number | null;
  stageSelect: number | null;
  stageSelectName: string | null;
  country: number | null;
  countryName: string | null;
  teamMode: number | null;
  teamModeName: string | null;
  /** Raw hex windows over the unmapped regions — never decoded. */
  nameRegionHex: string | null;
  numberRegionHex: string | null;
  wordsHex: string | null;
}

/** Decode a VF3tb `backup` file. Never throws on short or corrupt input. */
export function decodeVf3Backup(buf: Uint8Array): Vf3BackupDecode {
  const has = (off: number, len: number) => buf.length >= off + len;
  const byteAt = (off: number): number | null => (has(off, 1) ? buf[off] : null);
  const difficulty = byteAt(ASSIGN_AT + 6);
  const stageSelect = byteAt(ASSIGN_AT + 0x17);
  const country = byteAt(ASSIGN_AT + 0x1e);
  const teamMode = byteAt(ASSIGN_AT + 0x23);
  const demoSound = byteAt(ASSIGN_AT + 7);
  const coinSetting = byteAt(ASSIGN_AT + 0x33);
  return {
    size: buf.length,
    isBackup: buf.length === VF3_BACKUP_SIZE,
    coinSetting,
    freePlay: coinSetting === 27,
    credits: byteAt(ASSIGN_AT + 0x37),
    freePlayByte: byteAt(ASSIGN_AT + 0x3b),
    rounds1P: byteAt(ASSIGN_AT + 2),
    roundsVS: byteAt(ASSIGN_AT + 3),
    difficulty,
    difficultyName:
      difficulty !== null && difficulty >= 0 && difficulty < VF3_DIFFICULTIES.length
        ? VF3_DIFFICULTIES[difficulty]
        : null,
    demoSoundOn: demoSound === null ? null : demoSound === 0,
    energyCpu: has(ASSIGN_AT + 8, 4) ? u32be(buf, ASSIGN_AT + 8) : null,
    energyVs: has(ASSIGN_AT + 12, 4) ? u32be(buf, ASSIGN_AT + 12) : null,
    stageSelect,
    stageSelectName:
      stageSelect !== null && stageSelect >= 0 && stageSelect < VF3_STAGE_SELECTS.length
        ? VF3_STAGE_SELECTS[stageSelect]
        : null,
    country,
    countryName:
      country !== null && country >= 0 && country < VF3_COUNTRIES.length
        ? VF3_COUNTRIES[country]
        : null,
    teamMode,
    teamModeName:
      teamMode !== null && teamMode >= 0 && teamMode < VF3_TEAM_MODES.length
        ? VF3_TEAM_MODES[teamMode]
        : null,
    nameRegionHex: has(NAME_REGION_AT, VF3_RAW_WINDOW)
      ? toHex(buf.subarray(NAME_REGION_AT, NAME_REGION_AT + VF3_RAW_WINDOW))
      : null,
    numberRegionHex: has(NUMBER_REGION_AT, VF3_RAW_WINDOW)
      ? toHex(buf.subarray(NUMBER_REGION_AT, NUMBER_REGION_AT + VF3_RAW_WINDOW))
      : null,
    wordsHex: has(WORDS_AT, VF3_WORDS_WINDOW)
      ? toHex(buf.subarray(WORDS_AT, WORDS_AT + VF3_WORDS_WINDOW))
      : null,
  };
}

// ---------------------------------------------------------------- EEPROM

export interface Vf3EepromDecode {
  size: number;
  isEeprom: boolean;
  /** 64 cells, u16 little-endian — the file is the host's raw cell array. */
  cells: number[];
  hex: string;
}

/** Decode a VF3tb 93C46 EEPROM file (128 bytes). Never throws. */
export function decodeVf3Eeprom(buf: Uint8Array): Vf3EepromDecode {
  const cells: number[] = [];
  for (let i = 0; i < 64; i++) {
    const off = i * 2;
    cells.push(buf.length >= off + 2 ? u16le(buf, off) : 0);
  }
  return {
    size: buf.length,
    isEeprom: buf.length === VF3_EEPROM_SIZE,
    cells,
    hex: toHex(buf),
  };
}
