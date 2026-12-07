import { describe, test, expect } from "bun:test";
import {
  decodeVf3Backup,
  decodeVf3Eeprom,
  vf3NvramKind,
  VF3_BACKUP_SIZE,
} from "../src/vf3nvram";

function u32be(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >> 24) & 0xff;
  buf[off + 1] = (v >> 16) & 0xff;
  buf[off + 2] = (v >> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

function u16le(buf: Uint8Array, off: number, v: number): void {
  buf[off] = v & 0xff;
  buf[off + 1] = (v >> 8) & 0xff;
}

/**
 * A synthetic 128 KiB backup planting the reference decode: FREE PLAY
 * (setting 27, credits 1, free_play 1), rounds 3/3, HARDEST, demo sound
 * OFF, energies 180/180, stage select OFF, country EXPORT, team 3v3.
 * The unmapped regions get marker bytes so the raw windows are provable.
 */
function buildFixture(): Uint8Array {
  const b = new Uint8Array(VF3_BACKUP_SIZE).fill(0);
  const A = 0x1e000;
  b[A + 2] = 3; // rounds 1P
  b[A + 3] = 3; // rounds VS
  b[A + 6] = 3; // HARDEST
  b[A + 7] = 1; // demo sound OFF
  u32be(b, A + 8, 180); // energy CPU
  u32be(b, A + 12, 180); // energy VS
  b[A + 0x17] = 1; // stage select OFF
  b[A + 0x1e] = 2; // country EXPORT
  b[A + 0x23] = 0; // team 3v3
  b[A + 0x33] = 27; // coin setting FREE PLAY
  b[A + 0x37] = 1; // credits
  b[A + 0x3b] = 1; // free_play
  for (let i = 0; i < 256; i++) {
    b[0x1a000 + i] = i & 0xff;
    b[0x1c000 + i] = 0xff - (i & 0xff);
  }
  b[0x1e050] = 0xde;
  b[0x1e051] = 0xad;
  b[0x1e052] = 0xbe;
  b[0x1e053] = 0xef;
  return b;
}

describe("vf3NvramKind", () => {
  test("exact sizes tell the files apart; no backup1 for this recomp", () => {
    expect(vf3NvramKind(128)).toBe("eeprom");
    expect(vf3NvramKind(131072)).toBe("backup");
    expect(vf3NvramKind(16384)).toBeNull();
    expect(vf3NvramKind(100)).toBeNull();
  });
});

describe("decodeVf3Backup", () => {
  test("reference decode reads back", () => {
    const d = decodeVf3Backup(buildFixture());
    expect(d.size).toBe(131072);
    expect(d.isBackup).toBe(true);
    expect(d.coinSetting).toBe(27);
    expect(d.freePlay).toBe(true);
    expect(d.credits).toBe(1);
    expect(d.freePlayByte).toBe(1);
    expect(d.rounds1P).toBe(3);
    expect(d.roundsVS).toBe(3);
    expect(d.difficulty).toBe(3);
    expect(d.difficultyName).toBe("HARDEST");
    expect(d.demoSoundOn).toBe(false);
    expect(d.energyCpu).toBe(180);
    expect(d.energyVs).toBe(180);
    expect(d.stageSelect).toBe(1);
    expect(d.stageSelectName).toBe("OFF");
    expect(d.country).toBe(2);
    expect(d.countryName).toBe("EXPORT");
    expect(d.teamMode).toBe(0);
    expect(d.teamModeName).toBe("3v3");
  });

  test("unmapped regions are raw hex windows, never decoded", () => {
    const d = decodeVf3Backup(buildFixture());
    expect(d.nameRegionHex).toHaveLength(512);
    expect(d.nameRegionHex?.startsWith("00010203")).toBe(true);
    expect(d.numberRegionHex).toHaveLength(512);
    expect(d.numberRegionHex?.startsWith("fffefdfc")).toBe(true);
    expect(d.wordsHex).toBe("deadbeef000000000000000000000000");
  });

  test("non-free-play coin settings decode as options", () => {
    const b = buildFixture();
    b[0x1e033] = 5;
    b[0x1e037] = 3;
    b[0x1e03b] = 0;
    const d = decodeVf3Backup(b);
    expect(d.coinSetting).toBe(5);
    expect(d.freePlay).toBe(false);
    expect(d.credits).toBe(3);
    expect(d.freePlayByte).toBe(0);
  });

  test("difficulty / stage / country / team name tables", () => {
    const b = buildFixture();
    b[0x1e006] = 0;
    b[0x1e017] = 2;
    b[0x1e01e] = 0;
    b[0x1e023] = 1;
    const d = decodeVf3Backup(b);
    expect(d.difficultyName).toBe("EASY");
    expect(d.stageSelectName).toBe("VARIABLE");
    expect(d.countryName).toBe("JAPAN");
    expect(d.teamModeName).toBe("1v1");
    const bad = buildFixture();
    bad[0x1e006] = 9;
    bad[0x1e017] = 9;
    const d2 = decodeVf3Backup(bad);
    expect(d2.difficultyName).toBeNull();
    expect(d2.stageSelectName).toBeNull();
  });

  test("energies are big-endian u32s", () => {
    const b = buildFixture();
    u32be(b, 0x1e008, 360);
    u32be(b, 0x1e00c, 400);
    const d = decodeVf3Backup(b);
    expect(d.energyCpu).toBe(360);
    expect(d.energyVs).toBe(400);
  });

  test("short input never throws; fields come back null", () => {
    const d = decodeVf3Backup(new Uint8Array(100));
    expect(d.isBackup).toBe(false);
    expect(d.coinSetting).toBeNull();
    expect(d.rounds1P).toBeNull();
    expect(d.energyCpu).toBeNull();
    expect(d.nameRegionHex).toBeNull();
    expect(d.wordsHex).toBeNull();
  });
});

describe("decodeVf3Eeprom", () => {
  test("128 bytes decode as 64 little-endian cells", () => {
    const b = new Uint8Array(128);
    u16le(b, 0, 0x1234);
    u16le(b, 63 * 2, 0xabcd);
    const d = decodeVf3Eeprom(b);
    expect(d.isEeprom).toBe(true);
    expect(d.size).toBe(128);
    expect(d.cells).toHaveLength(64);
    expect(d.cells[0]).toBe(0x1234);
    expect(d.cells[63]).toBe(0xabcd);
    expect(d.hex).toHaveLength(256);
  });

  test("wrong size is reported, not decoded as an EEPROM", () => {
    expect(decodeVf3Eeprom(new Uint8Array(100)).isEeprom).toBe(false);
  });
});
