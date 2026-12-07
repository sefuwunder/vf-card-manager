# VF Card Manager

A personal Virtua Fighter access card manager — one card per character, with
a match log, RetroAchievements sync, RetroArch import, Sega Lindbergh
(linuxloader core) import, mr-finster recomp tracking, Flycast VF.Net sync,
VFMania import, Cloudflare KV cloud save, and JSON export.

Bun + zero dependencies + SQLite. Single-page UI, no external CSS/JS CDNs,
no fake or demo data — it starts empty.

## Setup

```sh
bun server.ts
```

No install step — there are no npm dependencies. Open
<http://127.0.0.1:3047>. Data lives in `vf-card-manager.db` next to
`server.ts` (gitignored).

## What it does

### Personal VF access cards

One card per character: ring name, rank, accent colour, notes. Rank follows
the ladder 10th Kyu → 1st Kyu → 1st Dan → 10th Dan → Master; after Master,
pick a title from the tree your win rate puts you in:

- **< 70% wins:** Defender → Enforcer → Sentinel → Protector → Guardian → Paladin → Liberator
- **70–80%:** Hunter → Raider → Barbarian → Assassin → Slayer → Berserker → Destroyer
- **> 80%:** Warrior → Veteran → Gladiator → Vindicator → Avenger → Vanquisher → Conqueror

The W/L record, win rate and current streak are derived from the match log.

Each card gets a serial number at creation — VF-0001, VF-0002, … — from a
dedicated counter. The number shows on both card views, in the card switcher
and read-only in the edit form, and travels with the cloud save. A deleted
card's number is retired and never re-issued. Cards created before serials
existed are backfilled in creation order on next start.

Each card can carry an avatar portrait and background card art (JPG, PNG,
WebP or GIF, up to 8 MiB each). The avatar replaces the monogram; the art
fills both card views as a background. Pictures are stored as files under
`data/card-images/` (gitignored) and persist across restarts.

A display toggle switches between the landscape access-card view and a
baseball-card view at true trading-card proportions (2.5″ × 3.5″, 5:7): a
collector front with art, avatar, name plate, rank and record strip, and a
flip-to-back with the career record table broken down by source, scouting
notes, issue date and a barcode drawn from the serial number.

Each card also carries five profile fields — 🌍 country, 🍜 favorite food,
✨ astrological sign (a 12-sign zodiac picker), 💬 quote, 🎯 hobby — in the
New/Edit form, on the access-card face, and on both baseball-card faces.
They travel in the Cloudflare save, and older saves without them restore as
blank. Cards created from a VFMania profile take its region as the country
and its bio as the quote.

### Match log

Log a win or loss per card, tagged with a source: VF1/VF2/VF3/VF4 recomp,
RetroArch, arcade, console, or Flycast VF.Net.

### RetroAchievements

Enter your RA username + web API key (RA Settings → Keys) in the app. The
key is stored in local SQLite only and is never returned by any GET endpoint
(presence-only). Sync is server-side (`z=<username>&y=<api key>` — RA's only
auth transport) and pulls per-game progress, hardcore/softcore completion,
recent VF unlocks and total points.

Default games (verified IDs):

| Game | RA ID |
| --- | --- |
| Virtua Fighter (32X) | 14304 |
| Virtua Fighter 2 (Genesis) | 92 |
| Virtua Fighter 3tb (Dreamcast) | 4539 |
| Virtua Fighter Remix (Saturn) | 22577 |
| Virtua Fighter Kids (Saturn) | 10723 |
| Virtua Fighter 2 (Saturn) | 14565 |

All six default IDs are verified against retroachievements.org (VF2 Saturn's
14565 confirmed 2026-12-05). The app ships a "Find a missing game ID" tool:
with your key saved, it calls `API_GetGameList.php` for a console and lists
Virtua Fighter matches — use it for any game not in the default list. Games
are fully configurable (add/remove by ID). Existing installs pick up new
defaults automatically on next start (seed backfill by game ID).

### RetroArch import

Upload `.lpl` playlist files and `.lrtl` runtime logs. Virtua Fighter entries
only — everything else is reported as skipped. Playtime and last played are
imported; link a record to a card to count its playtime on that card.
Entries from the `linuxloader` core (Sega Lindbergh) are tagged as such.
A `.lrtl` carries no game label or core info, so its label comes from the
file name: full titles ("Virtua Fighter 2 (USA)") pass as-is, and short
game ids are recognised too — vf/vf1 → Virtua Fighter, vf2, vf3, vf3tb,
vf4, vf4tuned → Virtua Fighter 4 Tuned (Naomi — not Lindbergh), vf5 →
Virtua Fighter 5, vf5r → VF5 R, vf5fs → VF5 Final Showdown
(case-insensitive, with region/revision suffixes, e.g. "VF5 (USA)",
"vf5fs-rev-a"). The vf5 family is tagged as Lindbergh. "Virtua Fighter 4
Tuned" is the name the file itself carries (vf4tuned.lrtl).

**Remembered locations + refresh.** The browser file picker cannot supply
a file's full path, so the app remembers where each file lives another way:
set the RetroArch **playlists folder** and **logs folder** in the RetroArch
Import section (defaults: `~/.config/retroarch/playlists` and
`~/.config/retroarch/logs` under the server process home), or paste a file
location (a full path, or a folder) on the import form — that wins over the
folders. The location is stored only when the file is actually there, and
is shown shortened in each row (full path on hover). **Refresh** on a row,
or **Refresh all**, re-reads the file from disk: a `.lrtl` updates its
playtime and last played in place (label stays), a `.lpl` re-runs the
whole-file replace (card links are kept by matching on label), and a
linked card's playtime total is recomputed. A record with no remembered
location, or whose file is gone, is reported as skipped — never an error,
never a delete. Records imported before this change have no location: set
the folders, then re-import once, and refresh works from then on. A
remembered location is a local filesystem path: it never travels in a
cloud save, and a cloud pull restores playtime rows without locations.

### Sega Lindbergh (linuxloader core)

Import Virtua Fighter 5 files from the RetroArch `linuxloader` core, verified
against the loader's own source (lindbergh-loader/linuxloader) and the
libretro docs:

- **EEPROM** — `saves/linuxloader/DVP-XXXX.eeprom.bin` (RetroArch) or
  `eeprom.bin` in the game folder (standalone loader). Decoded per the
  loader's `eepromSettings.c`: region (Japan/USA/Export), serial, ETH0/ETH1
  network settings, coin chute / service type, freeplay, and the VF5 cabinet
  mode byte (0x1017, only when the file is over 0x1000 bytes). Every section
  is CRC-checked (CRC32, poly 0xEDB88320, init 0xFFFFFFFF, no final XOR) and
  its duplicate copy at +0x200 compared; a bad CRC is reported, never a
  reason to refuse the import. The BACKUP section (0x0400, written by the
  game) has no documented layout and is shown as raw hex.
- **SRAM** — `saves/linuxloader/DVP-XXXX.sram.bin` or `sram.bin`. Board save
  RAM, size defined by the game — stored as size + raw hex, contents
  unmapped.
- **Player card** — `Card_01.crd` / `Card_02.crd` (game folder or
  `ID_CARDFOLDER`). Exactly 2048 bytes: a 56-byte VF5 header, then player
  data in 8-byte blocks. The header is verified byte-for-byte; the header is
  identical for every new card, so the card is registered by file name (like
  the Flycast `.card` registry) and the data blocks are listed as raw hex,
  never guessed.
- **Playlist** — `Sega - Lindbergh.lpl`: Lindbergh entries (core path
  containing `linuxloader`, or db name `Sega - Lindbergh.lpl`) are imported
  as RetroArch records with the Lindbergh tag; `.lrtl` runtime logs are
  core-agnostic and go through RetroArch Import.
- **Game files** — `.lindbergh` text files (hold the program path; the game
  is identified from the folder/ELF name: vf5, vf5r, vf5fs) and
  `linuxloader.ini` (non-default `EEPROM_PATH` / `SRAM_PATH` /
  `CARDFILE_01` / `CARDFILE_02` / `ID_CARDFOLDER`).

Games are identified by DVP code: VF5 DVP-0008, Rev A DVP-0008A, Rev B
DVP-0008B, Rev E DVP-0008E, Export DVP-0043, Final Showdown Rev A DVP-5019A,
FS Rev B DVP-5020, VF5 R DVP-5004, R Rev D DVP-5004D, R Rev G DVP-5004G.
Other Lindbergh DVPs are reported as non-VF and not stored. The core has no
save states and no memory monitoring, so there is no RetroAchievements
support for Lindbergh and none is wired in.

### mr-finster recomps

Record which of his VF recomps are installed (name, version, path, notes).
Upload a recomp's `settings.ini` to parse it with the same key=value scan
the recomp uses (lowercase `[a-z0-9_]` keys; `pad_mapping` lines kept one
per pad, everything else last-wins): settings version, online name/fighter,
ROMs folder, language, 3D renderer (0 CPU, 1 GPU, 2 Auto), fullscreen,
volume/music/effects, and tutorial progress from the
`tutorial_done_<fighter>` bitmasks (lessons 1–12), plus an expandable
listing of every parsed setting. Importing a settings.ini marks the recomp
installed. Upload its `log.txt` for session info (line count,
tutorial/renderer mentions).

Per recomp, NVRAM import (match results still come only from the match log):

- **VF2** — `eeprom` (128 bytes, the 93C46's 64 cells, raw dump) or
  `backup1` (16,384 bytes), told apart by exact size. The backup decodes
  the test-mode settings block at 0x3300 (CRC-16 CCITT poly 0x1021 init 0,
  stored low byte first, tag "VIRTUA FIGHTER 2", coin byte +0x24 with 0x19
  = FREE PLAY), the game-assignment block at 0x3340–0x335C (own CRC at
  0x3302; rounds to win, difficulty with its energy/width set, advertise
  sound / continue / version 2.1 / VS finish flags, energies 1P/VS), the
  matches-by-fighter table at 0x36A4 (12×12, rows of 48 bytes, two u16 per
  P2 column — the second is the match count), the play-time count at
  0x38E4, and the ranking at 0x3100 (20 × 16 bytes: time, initials,
  fighter). A bad CRC fails that block only; the rest still decodes.
- **VF3tb** — `eeprom` (128 bytes, raw 64-cell dump) or `backup` (131,072
  bytes), told apart by exact size; there are no backup1 files for this
  recomp. Only the coin and game-assignment bytes are decoded: coin
  setting at 0x1E033 (1–27, 27 = FREE PLAY), credits at 0x1E037, free_play
  at 0x1E03B, and at 0x1E000 rounds 1P/VS, difficulty (EASY/NORMAL/HARD/
  HARDEST), demo sound (0=ON, 1=OFF), energies as big-endian u32 (CPU +8,
  VS +12), stage select (+0x17), country (+0x1E), team mode (+0x23). The
  name-like region at 0x1a000, the number-like region at 0x1c000 and the
  words at 0x1E050 are shown as raw hex windows, never decoded.

### Flycast VF.Net

Flycast v2.2+ emulates the NAOMI VF4 RFID card reader and talks to the VF.Net
server at <https://vfnet.flyca.st> (flyinghead/vfnet, a Java revival of Sega's
VF4 vf.net server).

- Register a `.card` file by **name + size only**. A real `.card` is 128
  bytes; the binary is never uploaded or parsed by this app.
- Enter the VF.Net player ID from your player page URL (after uploading the
  `.card` on the vfnet website once). Vanilla VF4 player IDs are MD5-based
  access codes — the app has a calculator (port of flyinghead's
  `VanillaAccessCode.makeCode`, vectors verified in tests).
- "Sync from VF.Net" fetches the live player page server-side (the server has
  no JSON API and sends no CORS headers) and shows ring name, character,
  level, XP, wins/losses and recent matches, with a link to the live page and
  one-click "create personal card from this profile".
- If the card isn't registered on the server, the app says so plainly instead
  of showing zeroes.

### VFMania

Paste a username or profile URL (any locale, e.g.
`https://vfmania.com/ko/players/salveX`). The app fetches the public VF5
R.E.V.O. player card server-side and shows main/sub character, in-game ID,
controller, play schedule, region, rank + level, bio, happy/angry-when lines
and YouTube link. Re-import refreshes; Disconnect removes. A bad username
shows VFMania's real 404 as a plain message. **VFMania cards carry no
win/loss record — none is shown or invented.** "Create personal card" maps
the profile's region to the card's country and its bio (tagline) to the
card's quote.

### Cloud save (Cloudflare Workers KV, free tier)

One key, `vf-card-manager-save-v1`, holding all cards + match log as JSON.
Two transports to the same KV storage:

- **Direct KV REST API** — Account ID + Namespace ID + API token (Workers KV
  Storage Read/Edit scope). `PUT/GET/DELETE
  https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces/{namespace}/values/{key}`,
  Bearer auth.
- **Your own Worker** — deploy the copy-paste snippet from the UI (bind a KV
  namespace as `VF_CARDS`, optional `SYNC_KEY` secret), then paste the Worker
  URL.

Push / Pull (two-step confirm — pull replaces all local cards and matches) /
Delete cloud value only (local cards untouched). Credentials live in local
SQLite only and are never shown again. 15s timeouts, honest 401/403/404
messages. Free-tier limits: 100k reads/day, 1k writes/day, 1k deletes/day,
1k lists/day, 1GB storage, 25 MiB max value, 1 write/sec per key.

A push also carries scaled-down copies of your card pictures — avatar up to
256px, card art up to 640px, re-encoded as small JPEGs in the browser — so a
pull on another device restores the artwork instead of blank monograms. The
push/pull messages report how many pictures went up or came down. Animated
GIFs (and animated WebP) stay animated through the whole process: animation
is detected from the image bytes (GIF frame count, WebP animation chunks)
and animated images travel in their original form, never re-encoded to JPEG.
The server re-verifies animation from the decoded bytes before accepting or
restoring any picture over the still-image cap (animated up to the same 8 MiB
upload ceiling). Full-resolution originals stay on the device that uploaded
them, and older cloud saves without pictures still restore fine.

**Hosted-app interop.** The hosted version writes version 2 saves with
exactly five top-level fields (`version`, `app`, `exportedAt`, `cards`,
`matches`) and camelCase cards/matches with pictures inline on each card
(`avatar`/`art` as `{ mimeType, dataBase64 }`). This repo now writes that
same shape, so a repo push restores in the hosted app and vice versa. Pull
accepts any numeric version when the app matches (the hosted validator is
equally lenient) and maps hosted rows back to the repo's shapes
(`ringName` → `ring_name`, `trackingNumber` → `VF-0001`,
`favoriteFood` → `favorite_food`, `astrologicalSign` → `astro_sign`,
`color` → `accent`, `opponentCharacter` → `opponent`,
`playedAt` → `played_at`); missing `vfnetCards`/`vfmaniaLinks`/`playtime`
default to empty. The repo also keeps those three lists (plus each card's
title and playtime) as extra keys in what it pushes, so a repo round-trip
loses nothing — the hosted reader ignores keys it doesn't know. One edge:
a hosted card with no tracking number restores fine but its inline
pictures can't be matched back and are skipped.

### JSON export

Per card, a VF.NET-compatible field set: name, tracking number, favorite
characters, online rank, world stage rank, playtime (seconds + human), wins,
losses, win rate, plus the five profile fields (country, favorite food,
astrological sign, quote, hobby).

## Honest limits

- RA sync needs your own RA web API key. RA's site blocks some automated
  fetches; the API itself is used here, not the site.
- VF.Net sync needs a card registered on vfnet.flyca.st first (upload the
  `.card` there once). This app never parses `.card` contents.
- VFMania has no W/L record.
- Lindbergh SRAM and .crd player-data blocks are unmapped — shown raw, never
  guessed. The linuxloader core has no save states or RetroAchievements
  support.
- Cloud push/pull was not verified against a live Cloudflare account in the
  lab (egress blocked) — the first real sync is yours to verify.
- VF2 backup1: coin-chute / credit counters (coins inserted, games played)
  are not decoded — their offsets are documented in neither the recomp
  source nor MAME's Model 2 driver (which maps backup RAM as one opaque
  16 KiB NVRAM device; coin counting is MAME's generic bookkeeping device,
  not backup-RAM offsets). The matches table's first u16 per column is read
  as P1's wins against that P2 — the natural reading of a wins/matches pair,
  but the recomp source names only the second u16 (the match count).
  Ranking times and the play-time count are raw values; their units are not
  documented. An uninitialized board reads 65535 per matches-table cell.
- VF3tb backup: only the coin and game-assignment bytes are decoded. The
  name-like region at 0x1a000, the number-like region at 0x1c000, the words
  at 0x1E050, the EEPROM cell meanings and the coin counters are unmapped
  and shown raw.

## Tests

```sh
bun test
```

Covers the rank ladder and title-tree boundaries, the VanillaAccessCode
vectors (from flyinghead/vfnet's own test), the VFMania parser against saved
samples of the salveX page in both locales (`tests/fixtures/`), the vfnet
player-page parser against the real template anchors, the KV key/payload
shape, the RetroArch/recomp parsers, tracking-number assignment / non-reuse /
backfill ordering, and GIF/WebP/PNG animation detection plus upload and
cloud-image validation against hand-built fixtures. The Lindbergh tests build
synthetic EEPROM buffers with correct CRCs (anchored by the loader's
no-final-XOR CRC32 vector) plus bad-CRC, short-file and cabinet-mode cases,
a synthetic 2048-byte .crd with the VF5 header, and synthetic .lpl /
.lindbergh / linuxloader.ini inputs. The card-profile tests cover the five
fields, the zodiac validation and the old-save blank defaults; the recomp
tests cover the settings.ini scan (pad_mapping preserved, duplicates kept,
last-wins, legacy tutorial_done); the VF2 NVRAM tests build a synthetic
16,384-byte backup1 signed with correct CRCs (anchored by the CRC-16/XMODEM
"123456789" → 0x31C3 vector) plus bad-CRC, bad-tag and short-file cases and
a 128-byte EEPROM; the VF3tb NVRAM tests build a synthetic 128 KiB backup
planting the reference decode (FREE PLAY, 3/3 rounds, HARDEST, demo sound
OFF, 180/180 energies, stage select OFF, country EXPORT, team 3v3) plus a
128-byte EEPROM.

## Styling

The UI in `public/index.html` mirrors the hosted version's styling: light/dark
palettes via `prefers-color-scheme` (`--bg`, `--surface`, `--surface-alt`,
`--text`, `--dim`, `--border`, `--accent`, `--gold`, `--loss`), mono-first
typography (system sans only for large ring names), a 768px column, section
cards with an aggregate strip (RetroArch playtime / matches logged / RA
points) and a two-column Data Sources grid at 1024px+. The access card and
baseball front keep their fixed dark-navy palettes and the baseball back its
cream palette in both themes. The card accent is picked from the six hosted
swatches; a card whose accent is a legacy colour outside the six keeps its
colour (the form falls back to it on edit rather than blanking it).

## Files

- `server.ts` — Bun.serve, API routes, static UI (port 3047, 127.0.0.1)
- `public/index.html` — single-page UI (inline CSS/JS, no CDN)
- `src/ranks.ts` — rank ladder, title trees, derived match stats
- `src/vanilla.ts` — VanillaAccessCode port
- `src/vfmania.ts` — VFMania profile parser
- `src/vfnet.ts` — vfnet player-page parser
- `src/retroarch.ts` — `.lpl` / `.lrtl` parsers (Lindbergh entries tagged)
- `src/lindbergh.ts` — linuxloader EEPROM / SRAM / .crd / .lindbergh / linuxloader.ini decoders
- `src/recomp.ts` — `settings.ini` / `log.txt` parsers
- `src/cards.ts` — the five card profile fields + zodiac validation
- `src/vf2nvram.ts` — VF2 `backup1` / `eeprom` decoders (settings + assignment CRCs, matches table, ranking)
- `src/vf3nvram.ts` — VF3tb `backup` / `eeprom` decoders (coin + game assignments only)
- `src/ra.ts` — RetroAchievements API client
- `src/cloudflare.ts` — Workers KV client (direct + Worker) + Worker snippet
- `src/db.ts` — SQLite schema, serial-number counter + backfill
- `src/images.ts` — image upload validation, GIF/WebP/PNG animation detection, cloud-image validation
- `tests/` — bun test suite + VFMania fixtures
