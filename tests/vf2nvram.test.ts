import { describe, test, expect } from "bun:test";
import {
  crc16Ccitt,
  decodeVf2Backup,
  decodeVf2Eeprom,
  vf2NvramKind,
  vf2FighterName,
  VF2_BACKUP1_SIZE,
} from "../src/vf2nvram";

function u16le(buf: Uint8Array, off: number, v: number): void {
  buf[off] = v & 0xff;
  buf[off + 1] = (v >> 8) & 0xff;
}

function u32le(buf: Uint8Array, off: number, v: number): void {
  buf[off] = v & 0xff;
  buf[off + 1] = (v >> 8) & 0xff;
  buf[off + 2] = (v >> 16) & 0xff;
  buf[off + 3] = (v >> 24) & 0xff;
}

/**
 * A synthetic backup1: a cold board (0xFF) with a valid settings block,
 * a valid game-assignment block, two matches-table cells, a play-time
 * count and two ranking entries, signed with the module's CRC — the CRC
 * algorithm itself is pinned by the independent "123456789" vector below.
 */
function buildFixture(): Uint8Array {
  const b = new Uint8Array(VF2_BACKUP1_SIZE).fill(0xff);
  // Settings block at 0x3300.
  b[0x3300 + 6] = 0x18;
  b[0x3300 + 7] = 0;
  b.set(new TextEncoder().encode("VIRTUA FIGHTER 2"), 0x3300 + 8);
  for (let i = 0x18; i <= 0x24; i++) b[0x3300 + i] = 0; // counter area
  b[0x3300 + 0x24] = 0x19; // FREE PLAY
  b[0x3300 + 0x25] = 0x01;
  b[0x3300 + 0x2a] = 0x07;
  u16le(b, 0x3300, crc16Ccitt(b, 0x3300 + 0x1a, 0x3300 + 0x2f));
  // Game assignment at 0x3340.
  b[0x3340] = 3; // match count 1P
  b[0x3341] = 3; // match count VS
  b[0x3342] = 3; // HARDEST
  b[0x3351] = 0x01 | 0x40; // advertise sound OFF, version 2.1
  b[0x334f] = 13; // ring width x100
  u16le(b, 0x3352, 128); // energy 1P
  u16le(b, 0x3354, 160); // energy VS
  u16le(b, 0x3302, crc16Ccitt(b, 0x3340, 0x335d));
  // Matches table at 0x36a4: Akira(0) vs Jacky(1) 5 wins / 9 matches,
  // Lion(10) vs Akira(0) 2 wins / 2 matches.
  u16le(b, 0x36a4 + 0 * 48 + 1 * 4, 5);
  u16le(b, 0x36a4 + 0 * 48 + 1 * 4 + 2, 9);
  u16le(b, 0x36a4 + 10 * 48 + 0 * 4, 2);
  u16le(b, 0x36a4 + 10 * 48 + 0 * 4 + 2, 2);
  // Play-time count at 0x38e4.
  u32le(b, 0x38e4, 123456);
  // Ranking at 0x3100: entry 0 (Akira, ABC), entry 1 (MUE, XYZ).
  u32le(b, 0x3100, 74565);
  b.set(new TextEncoder().encode("ABC"), 0x3100 + 4);
  b[0x3100 + 0x0a] = 0;
  u32le(b, 0x3110, 999);
  b.set(new TextEncoder().encode("XYZ"), 0x3110 + 4);
  b[0x3110 + 0x0a] = 11;
  return b;
}

describe("crc16Ccitt", () => {
  test("CRC-16/XMODEM vector: '123456789' is 0x31C3", () => {
    expect(crc16Ccitt(new TextEncoder().encode("123456789"))).toBe(0x31c3);
    expect(crc16Ccitt(new Uint8Array(0))).toBe(0);
  });
});

describe("vf2NvramKind", () => {
  test("exact sizes tell the files apart", () => {
    expect(vf2NvramKind(128)).toBe("eeprom");
    expect(vf2NvramKind(16384)).toBe("backup1");
    expect(vf2NvramKind(100)).toBeNull();
    expect(vf2NvramKind(0)).toBeNull();
  });
});

describe("vf2FighterName", () => {
  test("game fighter numbers 0-12", () => {
    expect(vf2FighterName(0)).toBe("Akira");
    expect(vf2FighterName(1)).toBe("Jacky");
    expect(vf2FighterName(9)).toBe("Dural");
    expect(vf2FighterName(10)).toBe("Lion");
    expect(vf2FighterName(11)).toBe("MUE");
    expect(vf2FighterName(12)).toBe("KOJAC");
    expect(vf2FighterName(13)).toBeNull();
  });
});

describe("decodeVf2Backup", () => {
  test("signed fixture decodes: settings, assignment, matches, play time, ranking", () => {
    const d = decodeVf2Backup(buildFixture());
    expect(d.size).toBe(16384);
    expect(d.isBackup1).toBe(true);
    expect(d.settings.valid).toBe(true);
    expect(d.settings.from).toBe(0x1a);
    expect(d.settings.coinSetting).toBe(0x19);
    expect(d.settings.freePlay).toBe(true);

    expect(d.assignment.valid).toBe(true);
    expect(d.assignment.matchCount1P).toBe(3);
    expect(d.assignment.matchCountVS).toBe(3);
    expect(d.assignment.difficulty).toBe(3);
    expect(d.assignment.difficultyName).toBe("HARDEST");
    expect(d.assignment.advertiseSound).toBe(false); // bit set: OFF
    expect(d.assignment.continues).toBe(true);
    expect(d.assignment.version21).toBe(true);
    expect(d.assignment.vsFinish).toBe(false);
    expect(d.assignment.ringWidth).toBe(13);
    expect(d.assignment.energy1P).toBe(128);
    expect(d.assignment.energyVS).toBe(160);
    expect(d.assignment.expectedEnergy1P).toBe(128);
    expect(d.assignment.expectedEnergyVS).toBe(160);
    expect(d.assignment.expectedWidth).toBe(13);

    expect(d.matchesByFighter[0][1]).toEqual({ wins: 5, matches: 9 });
    expect(d.matchesByFighter[10][0]).toEqual({ wins: 2, matches: 2 });
    expect(d.matchesByFighter[0][0]).toEqual({ wins: 0xffff, matches: 0xffff }); // untouched cold cells
    expect(d.playTimeRaw).toBe(123456);

    expect(d.ranking).toHaveLength(20);
    expect(d.ranking[0]).toMatchObject({
      timeRaw: 74565,
      initials: "ABC",
      fighter: 0,
      fighterName: "Akira",
      empty: false,
    });
    expect(d.ranking[1]).toMatchObject({
      timeRaw: 999,
      initials: "XYZ",
      fighter: 11,
      fighterName: "MUE",
      empty: false,
    });
    expect(d.ranking[2].empty).toBe(true); // untouched cold entry
  });

  test("a flipped byte in the settings block fails the CRC — settings and assignment invalid", () => {
    const b = buildFixture();
    b[0x3325] ^= 0x01;
    const d = decodeVf2Backup(b);
    expect(d.settings.valid).toBe(false);
    expect(d.settings.from).toBe(0);
    expect(d.settings.coinSetting).toBeNull();
    expect(d.assignment.valid).toBe(false);
    expect(d.assignment.matchCount1P).toBeNull();
    // The matches table and ranking are not CRC'd, so they still decode.
    expect(d.matchesByFighter[0][1]).toEqual({ wins: 5, matches: 9 });
    expect(d.ranking[0].initials).toBe("ABC");
  });

  test("a flipped byte in the assignment block fails its CRC only", () => {
    const b = buildFixture();
    b[0x3341] ^= 0x01;
    const d = decodeVf2Backup(b);
    expect(d.settings.valid).toBe(true);
    expect(d.assignment.valid).toBe(false);
    expect(d.assignment.difficulty).toBeNull();
  });

  test("a wrong tag fails the settings block", () => {
    const b = buildFixture();
    b[0x3300 + 8] = 0x58; // 'X'
    expect(decodeVf2Backup(b).settings.valid).toBe(false);
  });

  test("short input never throws; fields come back invalid/empty", () => {
    const d = decodeVf2Backup(new Uint8Array(100));
    expect(d.isBackup1).toBe(false);
    expect(d.settings.valid).toBe(false);
    expect(d.assignment.valid).toBe(false);
    expect(d.playTimeRaw).toBeNull();
    expect(d.ranking).toHaveLength(20);
  });
});

describe("decodeVf2Eeprom", () => {
  test("128 bytes decode as 64 little-endian cells", () => {
    const b = new Uint8Array(128);
    u16le(b, 0, 0x1234);
    u16le(b, 63 * 2, 0xabcd);
    const d = decodeVf2Eeprom(b);
    expect(d.isEeprom).toBe(true);
    expect(d.size).toBe(128);
    expect(d.cells).toHaveLength(64);
    expect(d.cells[0]).toBe(0x1234);
    expect(d.cells[63]).toBe(0xabcd);
    expect(d.cells[1]).toBe(0);
    expect(d.hex).toHaveLength(256);
  });

  test("wrong size is reported, not decoded as an EEPROM", () => {
    expect(decodeVf2Eeprom(new Uint8Array(100)).isEeprom).toBe(false);
    expect(decodeVf2Eeprom(new Uint8Array(0)).cells).toHaveLength(64);
  });
});
