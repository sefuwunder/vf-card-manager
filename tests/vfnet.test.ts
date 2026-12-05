import { describe, test, expect } from "bun:test";
import {
  parseVfnetPlayer,
  isVfnetNotFound,
  vfnetPlayerUrl,
  VFNET_GAME_NAMES,
} from "../src/vfnet";

// Synthetic page built from the real template anchors
// (flyinghead/vfnet WebContent/WEB-INF/templates/player.html).
const PLAYER_HTML = `<!DOCTYPE html><html><head><title>VF4: Jack</title></head><body>
<div><span id="cardId">7520857</span></div>
<div><span id="character">Goh</span></div>
<div>Level: <span>12</span></div>
<div>XP Points: <span>2040</span></div>
<div>Wins: <span>34</span></div>
<div>Losses: <span>21</span></div>
<form>
<input type="text" id="ringName" name="ringName" value="Jack" size="20" />
<input type="text" id="clanName" name="clanName" value="AM2" size="20" />
<textarea name="presentation" cols="30" rows="3">Hello world</textarea>
<input type="text" id="emblem1" name="emblem1" value="dragon" />
<input type="text" id="emblem2" name="emblem2" value="tiger" />
<input type="text" id="equip" name="equip" value="belt" />
<input type="checkbox" id="altMove1" name="altMove1" checked="checked" />
<input type="checkbox" id="altMove2" name="altMove2" />
</form>
<div class="matchList"><h2>Match List</h2>
<table><thead><tr><th>Date</th><th>Winner</th><th>Looser</th><th>Chain of Win</th></tr></thead>
<tbody>
<tr><td>13/01/2011</td><td><span>Jack</span></td><td><span>Joe</span></td><td>2</td></tr>
<tr><td>14/01/2011</td><td><span>Joe</span></td><td><span>Jack</span></td><td>1</td></tr>
</tbody></table></div>
</body></html>`;

describe("vfnet player page parser", () => {
  test("parses all rendered fields", () => {
    const p = parseVfnetPlayer(PLAYER_HTML);
    expect(p).not.toBeNull();
    expect(p!.cardId).toBe("7520857");
    expect(p!.character).toBe("Goh");
    expect(p!.ringName).toBe("Jack");
    expect(p!.clanName).toBe("AM2");
    expect(p!.level).toBe(12);
    expect(p!.expPoints).toBe(2040);
    expect(p!.wins).toBe(34);
    expect(p!.losses).toBe(21);
    expect(p!.presentation).toBe("Hello world");
    expect(p!.emblem1).toBe("dragon");
    expect(p!.emblem2).toBe("tiger");
    expect(p!.equip).toBe("belt");
    expect(p!.altMove1).toBe(true);
    expect(p!.altMove2).toBe(false);
    expect(p!.matches).toHaveLength(2);
    expect(p!.matches[0]).toEqual({
      date: "13/01/2011",
      winner: "Jack",
      looser: "Joe",
      chainOfWin: "2",
    });
  });

  test("not-found page returns null, never zeroes", () => {
    const notFound = "<html><body><h1>Player not found</h1></body></html>";
    expect(isVfnetNotFound(notFound)).toBe(true);
    expect(parseVfnetPlayer(notFound)).toBeNull();
    expect(isVfnetNotFound(PLAYER_HTML)).toBe(false);
  });

  test("page without a cardId returns null", () => {
    expect(parseVfnetPlayer("<html><body>Upload your VF4 card file</body></html>")).toBeNull();
  });

  test("player URL and game names", () => {
    expect(vfnetPlayerUrl("7520857")).toBe("https://vfnet.flyca.st/ui/player?id=7520857");
    expect(vfnetPlayerUrl(123)).toBe("https://vfnet.flyca.st/ui/player?id=123");
    expect(VFNET_GAME_NAMES[0]).toBe("VF4 (vanilla)");
    expect(VFNET_GAME_NAMES[1]).toBe("VF4 Evolution");
    expect(VFNET_GAME_NAMES[2]).toBe("VF4 Final Tuned");
  });
});
