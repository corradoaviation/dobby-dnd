#!/usr/bin/env python3
"""anim-gallery.py — play every battle animation in a real browser and screenshot it.

    /home/matthewcorrado/.openclaw/run/venv/bin/python scripts/anim-gallery.py

No game server state is touched: a synthetic battle is built in the page with the
shared rules module, each engine event is played on the real board, and a frame is
captured mid-effect. Frames land in logs/gallery/, contact sheets in logs/gallery/sheet-*.png.
"""
import asyncio
import json
import os
import sys

from playwright.async_api import async_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8788")
OUT = os.environ.get("OUT", "logs/gallery")

SETUP_JS = r"""
async () => {
  const R = await import('/js/rules.js');
  const A = await import('/js/anim.js');
  const st = window.__dobbyDnd.state;
  document.body.classList.remove('mode-campaigns', 'mode-create');
  document.body.classList.add('mode-play', 'in-combat');
  document.getElementById('combat-windows').style.display = 'none';
  document.getElementById('chat-bar').style.display = 'none';
  A.setSpeed(1);

  const rawParty = [
    { id: 'ch_bryn', name: 'Bryn Ironjaw', race: 'Dwarf', class: 'Fighter', level: 2, hitDie: 10, maxHp: 22, ac: 16, speed: 6,
      stats: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 10 },
      portrait: { skin: '#d9a47c', hair: '#7a3a1a', primary: '#7a2f2f', accent: '#e8c66a', feature: 'beard', build: 'heavy', weapon: 'axe' },
      abilities: [{ name: 'Cleave', kind: 'melee', range: 1, attackBonus: 5, damage: '1d10+3', damageType: 'slashing', anim: 'slash_heavy', targetType: 'enemy' }] },
    { id: 'ch_ves', name: 'Vesper Quill', race: 'Elf', class: 'Wizard', level: 2, hitDie: 6, maxHp: 14, ac: 13, speed: 6,
      stats: { str: 8, dex: 14, con: 12, int: 17, wis: 12, cha: 11 },
      portrait: { skin: '#e8c8b0', hair: '#d8d8e8', primary: '#3b3b8a', accent: '#c86aff', feature: 'hood', build: 'light', weapon: 'staff' },
      abilities: [{ name: 'Ember Lance', kind: 'spell', range: 6, damage: '2d6', damageType: 'fire', save: { ability: 'dex', dc: 13 }, anim: 'fire', targetType: 'enemy' }] },
  ];
  const party = rawParty.map((c, i) => R.normalizeCharacter(c, i));
  const encounter = { theme: 'ruins', map: { w: 16, h: 11 }, enemies: [
    { name: 'Goblin Cutthroat', ai: 'melee', count: 2, sprite: 'goblin' },
    { name: 'Skeleton Archer', ai: 'ranged', count: 1, sprite: 'skeleton' },
    { name: 'Cultist Hexer', ai: 'caster', count: 1, sprite: 'cultist' },
    { name: 'Ogre Brute', ai: 'boss', count: 1, sprite: 'ogre', isBoss: true },
  ] };
  const combat = R.createCombat({ party, encounter, seed: 7 });

  const [h0, h1, ...foes] = combat.units.map((u) => u.id);
  const [e0, e1, e2] = foes;
  const pos = (id) => { const u = combat.units.find((x) => x.id === id); return { x: u.x, y: u.y }; };
  const hp = (id) => combat.units.find((x) => x.id === id).hp;
  const cast = (unit, ability, anim, kind, targets, extra = {}) => ({
    type: 'cast', unit, ability, anim, kind, targets,
    center: targets.length ? pos(targets[0]) : pos(unit), ...extra,
  });
  const near = (id) => { const p = pos(id); return [{ x: p.x, y: p.y }, { x: p.x + 1, y: p.y }, { x: p.x + 2, y: p.y }, { x: p.x + 3, y: p.y - 1 }]; };

  const S = [];
  const add = (name, events, at) => S.push({ name, events, at });

  add('turn-start', [{ type: 'turn_start', unit: h0 }], [300]);
  add('turn-start-enemy', [{ type: 'turn_start', unit: e0 }], [300]);
  add('round-start', [{ type: 'round_start', round: 3 }], [350]);
  add('move', [{ type: 'move', unit: h0, path: near(h0) }], [230]);
  add('slash', [cast(h0, 'Quick Cut', 'slash', 'melee', [e0])], [430]);
  add('slash-heavy', [cast(h0, 'Cleave', 'slash_heavy', 'melee', [e0])], [440]);
  add('pierce', [cast(h0, 'Harpoon Thrust', 'pierce', 'melee', [e0])], [420]);
  add('blunt', [cast(h0, 'Skull Cracker', 'blunt', 'melee', [e0])], [440]);
  add('arrow', [cast(h1, 'Long Shot', 'arrow', 'ranged', [e1])], [330]);
  add('fire', [cast(h1, 'Ember Lance', 'fire', 'spell', [e0, e1], { aoe: { shape: 'radius', size: 1 } })], [330, 580]);
  add('ice', [cast(h1, 'Rime Shards', 'ice', 'spell', [e0, e1])], [340, 560]);
  add('lightning', [cast(h1, 'Chain Spark', 'lightning', 'spell', [e0, e1, e2])], [330]);
  add('arcane', [cast(h1, 'Hex Bolt', 'arcane', 'spell', [e2])], [420]);
  add('heal', [cast(h1, 'Mend', 'heal', 'heal', [h0]), { type: 'heal', target: h0, amount: 8, hp: hp(h0) + 8 }], [520]);
  add('shield', [cast(h1, 'Ward', 'shield', 'buff', [h0])], [430]);
  add('curse', [cast(h1, 'Wither', 'curse', 'spell', [e0]), { type: 'condition', target: e0, condition: 'slowed', duration: 2 }], [460]);
  add('smite', [cast(h0, 'Judgement', 'smite', 'spell', [e2])], [580]);
  add('limit', [cast(h0, 'Final Beacon', 'smite', 'limit', [e0, e1, e2], { aoe: { shape: 'radius', size: 1 } })], [260, 980]);
  add('attack-roll', [{ type: 'attack_roll', attacker: h0, target: e0, natural: 15, bonus: 5, total: 20, ac: 13, crit: false, hit: true }], [200]);
  add('critical', [{ type: 'attack_roll', attacker: h0, target: e0, natural: 20, bonus: 5, total: 25, ac: 13, crit: true, hit: true },
                   { type: 'damage', target: e0, amount: 16, hp: Math.max(1, hp(e0) - 16), crit: true }], [520]);
  add('damage', [{ type: 'damage', target: e0, amount: 6, hp: Math.max(1, hp(e0) - 6), crit: false }], [120]);
  add('save', [{ type: 'save', target: e1, ability: 'dex', dc: 13, natural: 7, total: 8, success: false }], [200]);
  add('miss', [{ type: 'miss', attacker: e0, target: h0 }], [200]);
  add('block', [{ type: 'block', target: h0 }], [150]);
  add('guard', [{ type: 'guard', unit: h0 }], [200]);
  add('buff', [{ type: 'buff', target: h0, ac: 2, duration: 2 }], [200]);
  add('condition', [{ type: 'condition', target: e0, condition: 'poisoned', duration: 3 }], [150]);
  add('stunned', [{ type: 'skip', unit: e0, reason: 'stunned' }], [260]);
  add('death', [{ type: 'death', unit: e0 }], [300]);
  add('flee-failed', [{ type: 'flee_failed', unit: h1 }], [200]);
  add('victory', [{ type: 'combat_end', outcome: 'victory', reward: { xp: 240 } }], [500]);
  add('defeat', [{ type: 'combat_end', outcome: 'defeat' }], [500]);
  add('escaped', [{ type: 'combat_end', outcome: 'fled' }], [500]);

  window.__gal = {
    scenarios: S,
    play: (name) => {
      const s = S.find((x) => x.name === name);
      st.board.setCombat(combat);
      st.board.start();
      window.__galRun = A.playEvents(s.events, st.board, {});
      return s.at.length;
    },
  };
  st.board.setCombat(combat);
  st.board.start();
  return { units: combat.units.map((u) => ({ id: u.id, name: u.name, side: u.side, x: u.x, y: u.y })), scenarios: S.map((s) => ({ name: s.name, at: s.at })) };
}
"""


def sheets(shots, per=12, cols=3, tw=420, th=236):
    from PIL import Image, ImageDraw

    out = []
    for i in range(0, len(shots), per):
        chunk = shots[i : i + per]
        rows = (len(chunk) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * tw, rows * (th + 18)), (10, 12, 18))
        d = ImageDraw.Draw(sheet)
        for j, (label, path) in enumerate(chunk):
            im = Image.open(path).convert("RGB").resize((tw, th))
            x = (j % cols) * tw
            y = (j // cols) * (th + 18)
            sheet.paste(im, (x, y + 18))
            d.text((x + 6, y + 3), label, fill=(232, 198, 106))
        p = os.path.join(OUT, f"sheet-{i // per + 1}.png")
        sheet.save(p)
        out.append(p)
    return out


async def main():
    os.makedirs(OUT, exist_ok=True)
    problems = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
        page.on("console", lambda m: problems.append(f"console.error: {m.text}") if m.type == "error" else None)
        await page.goto(BASE)
        await page.wait_for_function("() => !!window.__dobbyDnd")
        info = await page.evaluate(SETUP_JS)
        print("units:", json.dumps(info["units"]))
        box = page.locator("#board-box")
        shots = []
        for sc in info["scenarios"]:
            for k, delay in enumerate(sc["at"]):
                await page.evaluate("(n) => window.__gal.play(n)", sc["name"])
                await asyncio.sleep(delay / 1000)
                label = f"{sc['name']} @{delay}ms"
                path = os.path.join(OUT, f"{sc['name']}-{k}.png")
                await box.screenshot(path=path)
                shots.append((label, path))
                await page.evaluate("() => window.__galRun")
        await browser.close()

    for pth in sheets(shots):
        print("sheet:", pth)
    print(f"frames: {len(shots)}  page problems: {len(problems)}")
    for p in problems:
        print("  ", p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
