// Sega Lindbergh (linuxloader core) decoders.
// Synthetic EEPROM buffers are built with correct CRCs via the module's
// own CRC — anchored by the independent "123456789" vector below, which
// pins the loader's no-final-XOR variant (0x340BC6D9, not the standard
// CRC-32's 0xCBF43926).

import { describe, test, expect } from "bun:test";
import {
  lindberghCrc32,
  decodeEeprom,
  decodeSram,
  decodeCard,
  VF5_CARD_HEADER,
  gameForDvp,
  dvpFromFileName,
  parseLindberghFile,
  parseLindberghIni,
} from "../src/lindbergh";
import { parseLpl } from "../src/retroarch";

const SECTIONS = [
  { offset: 0x0000, size: 0x20 },
  { offset: 0x00a0, size: 0x10 },
  { offset: 0x00b0, size: 0x20 },
  { offset: 0x00d0, size: 0x20 },
  { offset: 0x0100, size: 0x40 },
  { offset: 0x0400, size: 0x60 },
];

/** Build a synthetic EEPROM: fill data bytes, then write correct CRCs + duplicate copies. */
function buildEeprom(size: number, fill: (buf: Uint8Array) => void): Uint8Array {
  const buf = new Uint8Array(size);
  fill(buf);
  for (const s of SECTIONS) {
    if (size < s.offset + s.size) continue;
    const crc = lindberghCrc32(buf.subarray(s.offset + 4, s.offset + s.size));
    buf[s.offset] = crc & 0xff;
    buf[s.offset + 1] = (crc >> 8) & 0xff;
    buf[s.offset + 2] = (crc >> 16) & 0xff;
    buf[s.offset + 3] = (crc >> 24) & 0xff;
    const dup = s.offset + 0x200;
    if (size >= dup + s.size) buf.set(buf.subarray(s.offset, s.offset + s.size), dup);
  }
  return buf;
}

function fillStandard(buf: Uint8Array): void {
  // STATIC: region Export (2), serial at +15.
  buf[0x000e] = 2;
  const serial = new TextEncoder().encode("A69E-01A12345678");
  buf.set(serial, 0x000f);
  // ETH0: DHCP on, 10.0.0.1 / 255.255.255.0.
  buf[0x00b0 + 8] = 1;
  buf.set([10, 0, 0, 1], 0x00b0 + 12);
  buf.set([255, 255, 255, 0], 0x00b0 + 16);
  // CREDIT: COMMON chute, INDIVIDUAL service, freeplay on.
  buf[0x0100 + 35] = 0;
  buf[0x0100 + 36] = 1;
  buf[0x0100 + 39] = 1;
  // VF5 cabinet mode TV (only read when the file is > 0x1000).
  if (buf.length > 0x1017) buf[0x1017] = 0x82;
}

describe("lindberghCrc32", () => {
  test("loader variant: no final XOR (0x340BC6D9, not standard 0xCBF43926)", () => {
    expect(lindberghCrc32(new TextEncoder().encode("123456789"))).toBe(0x340bc6d9);
    expect(lindberghCrc32(new Uint8Array(0))).toBe(0xffffffff);
  });
});

describe("decodeEeprom", () => {
  test("decodes region, serial, network, credit, cabinet; all CRCs + duplicates pass", () => {
    const d = decodeEeprom(buildEeprom(0x1100, fillStandard));
    expect(d.size).toBe(0x1100);
    expect(d.uninitialized).toBe(false);
    expect(d.region).toBe("Export");
    expect(d.serial).toBe("A69E-01A12345678");
    expect(d.eth0?.dhcp).toBe(1);
    expect(d.eth0?.ip).toBe("10.0.0.1");
    expect(d.eth0?.netmask).toBe("255.255.255.0");
    expect(d.eth0?.otherAddresses).toEqual(["0.0.0.0", "0.0.0.0", "0.0.0.0"]);
    expect(d.coinChuteType).toBe("COMMON");
    expect(d.serviceType).toBe("INDIVIDUAL");
    expect(d.freeplay).toBe(true);
    expect(d.cabinetMode).toBe("TV");
    expect(d.backupHex).toHaveLength(96 * 2);
    expect(d.sections).toHaveLength(6);
    for (const s of d.sections) {
      expect(s.present).toBe(true);
      expect(s.crcOk).toBe(true);
      expect(s.dupOk).toBe(true);
    }
  });

  test("a bad CRC is reported, never refused — other fields still decode", () => {
    const buf = buildEeprom(0x1100, fillStandard);
    buf[0x00b0 + 12] ^= 0xff; // corrupt one ETH0 data byte, no CRC fix
    const d = decodeEeprom(buf);
    expect(d.sections.find((s) => s.name === "ETH0")?.crcOk).toBe(false);
    expect(d.sections.find((s) => s.name === "STATIC")?.crcOk).toBe(true);
    expect(d.region).toBe("Export");
    expect(d.freeplay).toBe(true);
  });

  test("short files: uninitialized, missing sections null, present ones still decode", () => {
    const d = decodeEeprom(buildEeprom(512, fillStandard));
    expect(d.uninitialized).toBe(true);
    expect(d.region).toBe("Export");
    expect(d.freeplay).toBe(true);
    expect(d.backupHex).toBeNull();
    expect(d.cabinetMode).toBeNull();
    expect(d.sections.find((s) => s.name === "BACKUP")?.present).toBe(false);
    expect(d.sections.find((s) => s.name === "BACKUP")?.crcOk).toBeNull();
  });

  test("tiny file: nothing decodes, nothing throws", () => {
    // Shorter than any section: no field has bytes to read.
    const d = decodeEeprom(new Uint8Array(10));
    expect(d.uninitialized).toBe(true);
    expect(d.region).toBeNull();
    expect(d.serial).toBeNull();
    expect(d.eth0).toBeNull();
    expect(d.freeplay).toBeNull();
    expect(d.sections.every((s) => s.present === false)).toBe(true);
    // A 100-byte file does hold the STATIC section: byte 0 reads as Japan
    // per the enum — the bytes say what they say, flagged uninitialized.
    const d100 = decodeEeprom(new Uint8Array(100));
    expect(d100.uninitialized).toBe(true);
    expect(d100.sections.find((s) => s.name === "STATIC")?.present).toBe(true);
    expect(d100.region).toBe("Japan");
    expect(d100.serial).toBeNull();
    expect(d100.eth0).toBeNull();
    expect(d100.freeplay).toBeNull();
  });

  test("cabinet modes map; a 0x1000-byte file has no cabinet byte", () => {
    for (const [byte, mode] of [
      [0x80, "SATELLITE"],
      [0x81, "SERVER"],
      [0x82, "TV"],
      [0x83, "TERMINAL"],
    ] as const) {
      const buf = buildEeprom(0x1100, (b) => {
        fillStandard(b);
        b[0x1017] = byte;
      });
      expect(decodeEeprom(buf).cabinetMode).toBe(mode);
    }
    const buf = buildEeprom(0x1100, fillStandard);
    buf[0x1017] = 0x00;
    expect(decodeEeprom(buf).cabinetMode).toBe("Unknown (0x00)");
    expect(decodeEeprom(buildEeprom(0x1000, fillStandard)).cabinetMode).toBeNull();
  });

  test("regions map; unknown region byte is reported, not guessed", () => {
    const buf = buildEeprom(0x1100, (b) => {
      fillStandard(b);
      b[0x000e] = 5;
    });
    expect(decodeEeprom(buf).region).toBe("Unknown (5)");
    const jp = buildEeprom(0x1100, (b) => {
      fillStandard(b);
      b[0x000e] = 0;
    });
    expect(decodeEeprom(jp).region).toBe("Japan");
  });
});

describe("decodeSram", () => {
  test("raw size + hex; large files truncated honestly", () => {
    const small = decodeSram(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(small.size).toBe(4);
    expect(small.hex).toBe("deadbeef");
    expect(small.truncated).toBe(false);
    const big = decodeSram(new Uint8Array(70000));
    expect(big.size).toBe(70000);
    expect(big.truncated).toBe(true);
    expect(big.hex).toHaveLength(4096 * 2);
  });
});

describe("decodeCard (.crd)", () => {
  function buildCard(): Uint8Array {
    const buf = new Uint8Array(2048);
    buf.set(VF5_CARD_HEADER, 0);
    return buf;
  }
  test("VF5 header + 2048 bytes verifies; fresh card has no data blocks", () => {
    const d = decodeCard(buildCard());
    expect(d.isVf5).toBe(true);
    expect(d.size).toBe(2048);
    expect(d.nonZeroBlocks).toEqual([]);
    expect(d.dataHex).toHaveLength(1992 * 2);
  });
  test("non-zero 8-byte blocks are listed by index", () => {
    const buf = buildCard();
    buf[56 + 3 * 8] = 0x42;
    buf[56 + 100 * 8 + 7] = 0x01;
    expect(decodeCard(buf).nonZeroBlocks).toEqual([3, 100]);
  });
  test("wrong size or wrong header byte fails verification", () => {
    expect(decodeCard(new Uint8Array(2047)).isVf5).toBe(false);
    const buf = buildCard();
    buf[4] ^= 0xff;
    expect(decodeCard(buf).isVf5).toBe(false);
  });
});

describe("DVP table", () => {
  test("all VF5 DVPs map; non-VF DVPs do not", () => {
    expect(gameForDvp("DVP-0008")).toBe("Virtua Fighter 5");
    expect(gameForDvp("DVP-0008A")).toBe("Virtua Fighter 5 Rev A");
    expect(gameForDvp("DVP-0008B")).toBe("Virtua Fighter 5 Rev B");
    expect(gameForDvp("DVP-0008E")).toBe("Virtua Fighter 5 Rev E (Public C)");
    expect(gameForDvp("DVP-0043")).toBe("Virtua Fighter 5 Export");
    expect(gameForDvp("DVP-5019A")).toBe("Virtua Fighter 5 Final Showdown Rev A");
    expect(gameForDvp("DVP-5020")).toBe("Virtua Fighter 5 Final Showdown Rev B");
    expect(gameForDvp("DVP-5004")).toBe("Virtua Fighter 5 R");
    expect(gameForDvp("DVP-5004D")).toBe("Virtua Fighter 5 R Rev D");
    expect(gameForDvp("DVP-5004G")).toBe("Virtua Fighter 5 R Rev G");
    expect(gameForDvp("DVP-0015")).toBeNull(); // OutRun 2 SP SDX
    expect(gameForDvp("DVP-XXXX")).toBeNull();
  });
  test("DVP extracted from save file names; bare names give null", () => {
    expect(dvpFromFileName("DVP-0008.eeprom.bin")).toBe("DVP-0008");
    expect(dvpFromFileName("DVP-5020.sram.bin")).toBe("DVP-5020");
    expect(dvpFromFileName("eeprom.bin")).toBeNull();
    expect(dvpFromFileName("sram.bin")).toBeNull();
  });
});

describe("parseLindberghFile (.lindbergh)", () => {
  test("program path kept; game identified from folder/ELF name", () => {
    expect(parseLindberghFile("/games/vf5fs/vf5.elf\n", "vf5fs.lindbergh")).toEqual({
      programPath: "/games/vf5fs/vf5.elf",
      game: "Virtua Fighter 5 Final Showdown",
    });
    expect(parseLindberghFile("vf5r.elf", "vf5r.lindbergh").game).toBe("Virtua Fighter 5 R");
    expect(parseLindberghFile("/games/vf5/vf5.elf", "vf5.lindbergh").game).toBe("Virtua Fighter 5");
    expect(parseLindberghFile("/games/outrun2/or2.elf", "or2.lindbergh").game).toBeNull();
    expect(parseLindberghFile('"./vf5.elf"', "vf5.lindbergh").programPath).toBe("./vf5.elf");
  });
});

describe("parseLindberghIni (linuxloader.ini)", () => {
  test("quoted values, comments, missing keys", () => {
    const ini = parseLindberghIni(
      [
        "# linuxloader.ini",
        "[Paths]",
        'EEPROM_PATH = "custom/eeprom.bin"',
        "SRAM_PATH = sram.bin",
        "",
        "[Cards]",
        "CARDFILE_01 = Card_01.crd",
        "# CARDFILE_02 is commented out",
        "ID_CARDFOLDER = /cards",
      ].join("\n"),
    );
    expect(ini).toEqual({
      eepromPath: "custom/eeprom.bin",
      sramPath: "sram.bin",
      cardFile1: "Card_01.crd",
      cardFile2: null,
      idCardFolder: "/cards",
    });
  });
});

describe("Lindbergh playlist tagging", () => {
  test("parseLpl flags linuxloader entries; other cores stay untagged", () => {
    const lpl = JSON.stringify({
      version: "1.4.0",
      items: [
        {
          path: "/games/vf5/vf5.elf",
          label: "Virtua Fighter 5",
          core_path: "/cores/linuxloader_libretro.so",
          core_name: "Sega - Lindbergh (linuxloader)",
          db_name: "Sega - Lindbergh.lpl",
        },
        {
          path: "/roms/Virtua Fighter 2 (USA).bin",
          label: "Virtua Fighter 2",
          core_path: "/cores/genesis_plus_gx_libretro.so",
          core_name: "Genesis Plus GX",
          db_name: "Sega - Mega Drive - Genesis.lpl",
        },
        {
          path: "/games/or2/or2.elf",
          label: "OutRun 2",
          core_path: "/cores/linuxloader_libretro.so",
          core_name: "Sega - Lindbergh (linuxloader)",
          db_name: "Sega - Lindbergh.lpl",
        },
      ],
    });
    const { records, skipped } = parseLpl(lpl, "Sega - Lindbergh.lpl");
    expect(records).toHaveLength(2);
    expect(skipped).toBe(1); // OutRun 2 is not a VF entry
    expect(records[0].isLindbergh).toBe(true);
    expect(records[1].isLindbergh).toBe(false);
  });
});
