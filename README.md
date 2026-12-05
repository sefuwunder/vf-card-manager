# VF Card Manager

A personal Virtua Fighter access card manager — one card per character, with
a match log, RetroAchievements sync, RetroArch import, mr-finster recomp
tracking, Flycast VF.Net sync, VFMania import, Cloudflare KV cloud save, and
JSON export.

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

### mr-finster recomps

Record which of his VF recomps are installed (name, version, path, notes).
Upload a recomp's `settings.ini` to parse `tutorial_lesson`,
`tutorial_fighter` and `tutorial_done_<fighter>`, or its `log.txt` for
session info (line count, tutorial/renderer mentions).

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
win/loss record — none is shown or invented.**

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

### JSON export

Per card, a VF.NET-compatible field set: name, favorite characters, online
rank, world stage rank, playtime (seconds + human), wins, losses, win rate.

## Honest limits

- RA sync needs your own RA web API key. RA's site blocks some automated
  fetches; the API itself is used here, not the site.
- VF.Net sync needs a card registered on vfnet.flyca.st first (upload the
  `.card` there once). This app never parses `.card` contents.
- VFMania has no W/L record.
- Cloud push/pull was not verified against a live Cloudflare account in the
  lab (egress blocked) — the first real sync is yours to verify.
- VF2 (Saturn) has no confirmed RetroAchievements game ID — see above.

## Tests

```sh
bun test
```

Covers the rank ladder and title-tree boundaries, the VanillaAccessCode
vectors (from flyinghead/vfnet's own test), the VFMania parser against saved
samples of the salveX page in both locales (`tests/fixtures/`), the vfnet
player-page parser against the real template anchors, the KV key/payload
shape, and the RetroArch/recomp parsers.

## Files

- `server.ts` — Bun.serve, API routes, static UI (port 3047, 127.0.0.1)
- `public/index.html` — single-page UI (inline CSS/JS, no CDN)
- `src/ranks.ts` — rank ladder, title trees, derived match stats
- `src/vanilla.ts` — VanillaAccessCode port
- `src/vfmania.ts` — VFMania profile parser
- `src/vfnet.ts` — vfnet player-page parser
- `src/retroarch.ts` — `.lpl` / `.lrtl` parsers
- `src/recomp.ts` — `settings.ini` / `log.txt` parsers
- `src/ra.ts` — RetroAchievements API client
- `src/cloudflare.ts` — Workers KV client (direct + Worker) + Worker snippet
- `src/db.ts` — SQLite schema
- `tests/` — bun test suite + VFMania fixtures
