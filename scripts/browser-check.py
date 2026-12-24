#!/usr/bin/env python3
"""browser-check.py — drive the real game in headless Chromium and report page errors.

    /home/matthewcorrado/.openclaw/run/venv/bin/python scripts/browser-check.py

Creates a throwaway campaign, summons a hero, starts the story, pushes until a
battle begins, plays it with real mouse clicks on the canvas, then resumes from
the campaign list and deletes the throwaway save. Screenshots land in logs/shots/.
"""
import asyncio
import json
import os
import sys
import time
import traceback

from playwright.async_api import async_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8788")
SHOTS = os.environ.get("SHOTS", "logs/shots")

PLAN_JS = """
async () => {
  const R = await import('/js/rules.js');
  const st = window.__dobbyDnd?.state;
  if (!st) return { ready: false, reason: 'no state' };
  const cb = st.campaign?.combat;
  if (!cb) return { ready: false, reason: 'no combat' };
  if (cb.over) return { ready: false, reason: 'over' };
  if (st.busy || st.pending || st.animating) return { ready: false, reason: 'locked' };
  const me = R.currentUnit(cb);
  if (!me || me.side !== 'party' || !me.alive) return { ready: false, reason: 'not my turn' };
  const b = st.board;
  const rect = b.canvas.getBoundingClientRect();
  const cellPx = (x, y) => ({ x: rect.left + b.ox + (x + 0.5) * b.cell, y: rect.top + b.oy + (y + 0.5) * b.cell });
  const foes = cb.units.filter((u) => u.alive && u.side === 'enemy');
  if (!foes.length) return { ready: false, reason: 'no foes' };
  const tgt = foes.slice().sort((a, c) => R.chebyshev(me, a) - R.chebyshev(me, c))[0];
  if ((me.conditions || []).some((c) => c.name === 'stunned')) return { ready: true, kind: 'end', reason: 'stunned' };
  if (me.acted) return { ready: true, kind: 'end' };
  const reach = (a) => R.chebyshev(me, tgt) <= (a.range ?? 1) + (a.aoe ? a.aoe.size : 0);
  const limit = me.abilities.find((a) => a.kind === 'limit' && (me.limit || 0) >= 100 && a.damage);
  if (limit && reach(limit)) return { ready: true, kind: 'limit', name: limit.name, px: cellPx(tgt.x, tgt.y) };
  const ab = me.abilities.find((a) => a.kind !== 'limit' && a.kind !== 'heal' && a.kind !== 'buff'
    && (a.usesLeft == null || a.usesLeft > 0) && a.damage);
  if (ab && reach(ab)) return { ready: true, kind: 'attack', name: ab.name, px: cellPx(tgt.x, tgt.y) };
  const map = R.reachable(cb, me);
  let best = null;
  for (const [k, info] of map) {
    const [x, y] = k.split(',').map(Number);
    const d = R.chebyshev({ x, y }, tgt);
    if (!best || d < best.d || (d === best.d && info.cost < best.cost)) best = { x, y, d, cost: info.cost };
  }
  if (!best) return { ready: true, kind: 'end' };
  return { ready: true, kind: 'move', px: cellPx(best.x, best.y) };
}
"""

STATE_JS = "() => { const s = window.__dobbyDnd?.state; return s ? { busy: s.busy, pending: s.pending, animating: s.animating } : null; }"

problems = []
notes = []


async def settle(page, timeout=240):
    """Wait until no LLM call, no in-flight action and no animation is running."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = await page.evaluate(STATE_JS)
        if st and not st["busy"] and not st["pending"] and not st["animating"]:
            return True
        await asyncio.sleep(0.35)
    print("  ! settle timed out")
    return False


async def run(page):
    await page.goto(BASE)
    await page.wait_for_selector("#campaign-list")
    await page.screenshot(path=f"{SHOTS}/01-campaigns.png")
    print("campaigns view ok")

    await page.fill("#new-campaign-name", "Browser Check")
    await page.click("#btn-new-campaign")
    await page.wait_for_function("() => document.body.classList.contains('mode-create')")
    print("creation view ok")

    await page.fill(
        "#hero-desc",
        "a grumpy lighthouse keeper with a harpoon and a grudge against the sea, who swears constantly but never abandons anyone",
    )
    await page.click("#btn-summon")
    await page.wait_for_selector(".sheet", timeout=180_000)
    sheet = await page.evaluate(
        "() => { const s = document.querySelector('.sheet'); return { name: s.querySelector('h3')?.textContent, abilities: s.querySelectorAll('.ability-item').length, portrait: !!s.querySelector('canvas.portrait') }; }"
    )
    print("hero sheet:", json.dumps(sheet))
    await page.screenshot(path=f"{SHOTS}/02-hero-sheet.png")

    await page.click("button:has-text('Keep this hero')")
    await page.wait_for_selector(".roster-item")
    print("hero added to roster")

    await page.fill("#campaign-hint", "stormy coast, sea monsters, low magic")
    await page.click("#btn-start")
    await page.wait_for_function("() => document.body.classList.contains('mode-play')", timeout=180_000)
    await settle(page)
    story = await page.evaluate(
        "() => ({ title: document.querySelector('#scene-card .title')?.textContent, log: document.querySelectorAll('#log .entry').length, choices: document.querySelectorAll('#choices button').length, party: document.querySelectorAll('#party .hero-card').length })"
    )
    print("story view:", json.dumps(story))
    await page.screenshot(path=f"{SHOTS}/03-story.png")

    # push until a battle starts
    prompts = [
        "I kick the nearest door off its hinges and attack whatever is inside.",
        "I find the nearest living thing that wants a fight and I give it one.",
        "I draw my weapon and charge straight at the biggest threat I can see.",
        "I start a fight. Something out here has to be hostile.",
    ]
    in_combat = False
    for i, msg in enumerate(prompts):
        await page.fill("#chat-input", msg)
        await page.press("#chat-input", "Enter")
        await asyncio.sleep(0.6)
        await settle(page)
        in_combat = await page.evaluate("() => document.body.classList.contains('in-combat')")
        log_n = await page.evaluate("() => document.querySelectorAll('#log .entry').length")
        print(f"  chat {i + 1}: in_combat={in_combat} log={log_n}")
        if in_combat:
            break
    if not in_combat:
        raise RuntimeError("no battle started after 4 aggressive prompts")

    await page.screenshot(path=f"{SHOTS}/04-combat-start.png")
    geo = await page.evaluate(
        """() => {
          const b = window.__dobbyDnd.state.board; const c = b.combat;
          const win = document.querySelector('#action-window').getBoundingClientRect();
          const end = [...document.querySelectorAll('#action-window button')].find((x) => x.textContent.includes('End turn')).getBoundingClientRect();
          const cv = b.canvas.getBoundingClientRect();
          return { title: c.title, theme: c.theme, w: c.w, h: c.h, cell: b.cell, ox: b.ox, oy: b.oy,
                   cssW: b.cssW, cssH: b.cssH, canvas: [Math.round(cv.width), Math.round(cv.height)],
                   fits: b.cell * c.w <= b.cssW && b.cell * c.h <= b.cssH && b.ox >= 0 && b.oy >= 0,
                   endTurnVisible: end.top >= win.top && end.bottom <= win.bottom + 0.5,
                   units: c.units.map((u) => ({ n: u.name, s: u.side, hp: u.hp + '/' + u.maxHp })) };
        }"""
    )
    print("combat:", json.dumps(geo))
    if not geo["fits"]:
        problems.append(f"board does not fit its pane: {geo}")
    if not geo["endTurnVisible"]:
        problems.append("End turn button is not visible without scrolling")

    seen = {"attack": 0, "move": 0, "limit": 0, "end": 0}
    for step in range(120):
        info = await page.evaluate(PLAN_JS)
        if not info.get("ready"):
            if info.get("reason") in ("no combat", "over"):
                break
            await asyncio.sleep(0.4)
            continue
        kind = info["kind"]
        seen[kind] = seen.get(kind, 0) + 1
        if kind == "end":
            await page.locator("#action-window button", has_text="End turn").click()
            await settle(page)
        else:
            if kind == "limit":
                await page.locator("#action-window .ability-btn.limit").click()
                await asyncio.sleep(0.15)
            await page.mouse.click(info["px"]["x"], info["px"]["y"])
            if seen["attack"] + seen["move"] + seen["limit"] == 1:
                await asyncio.sleep(0.3)
                await page.screenshot(path=f"{SHOTS}/05-first-action.png")
            await settle(page)
        if step == 6:
            await page.screenshot(path=f"{SHOTS}/06-combat-mid.png")
        if not await page.evaluate("() => document.body.classList.contains('in-combat')"):
            break
    print("combat actions:", json.dumps(seen))

    await settle(page)
    await page.wait_for_function("() => !document.body.classList.contains('in-combat')", timeout=180_000)
    await settle(page)
    after = await page.evaluate(
        "() => ({ log: document.querySelectorAll('#log .entry').length, party: [...document.querySelectorAll('#party .hero-card .sub')].map((e) => e.textContent).slice(0, 3), choices: document.querySelectorAll('#choices button').length })"
    )
    print("aftermath:", json.dumps(after))
    await page.screenshot(path=f"{SHOTS}/07-aftermath.png")

    # save / resume round trip through the campaign list
    await page.click("#btn-campaigns")
    await page.wait_for_selector(".camp-card")
    cards = await page.evaluate("() => [...document.querySelectorAll('.camp-card h3')].map((e) => e.textContent)")
    print("campaign list:", json.dumps(cards))
    await page.locator(".camp-card", has_text="Browser Check").locator("button", has_text="Resume").first.click()
    await page.wait_for_function("() => document.body.classList.contains('mode-play')")
    resumed = await page.evaluate(
        "() => ({ log: document.querySelectorAll('#log .entry').length, scene: document.querySelector('#scene-card .title')?.textContent })"
    )
    print("resumed:", json.dumps(resumed))
    if resumed["log"] != after["log"]:
        problems.append(f"resume lost log entries: {after['log']} -> {resumed['log']}")
    await page.screenshot(path=f"{SHOTS}/08-resume.png")

    # clean up the throwaway campaign
    await page.click("#btn-campaigns")
    await page.wait_for_selector(".camp-card")
    await page.locator(".camp-card", has_text="Browser Check").locator("button", has_text="Delete").first.click()
    await asyncio.sleep(1.5)
    left = await page.evaluate("() => [...document.querySelectorAll('.camp-card h3')].map((e) => e.textContent)")
    print("campaigns left:", json.dumps(left))
    if "Browser Check" in left:
        problems.append("throwaway campaign was not deleted")


async def main():
    os.makedirs(SHOTS, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
        page.on("console", lambda m: problems.append(f"console.error: {m.text}") if m.type == "error" else None)

        def on_reqfail(r):
            err = r.failure or ""
            if "ERR_ABORTED" in err:
                return  # an in-flight poll cancelled by navigation or teardown, not a bug
            problems.append(f"requestfailed: {r.url} ({err})")

        page.on("requestfailed", on_reqfail)

        async def on_dialog(d):
            notes.append(f"dialog {d.type}: {d.message[:100]}")
            await d.accept()

        page.on("dialog", lambda d: asyncio.create_task(on_dialog(d)))

        failed = None
        try:
            await run(page)
        except Exception as err:  # keep the evidence, then fail loudly
            failed = err
            try:
                await page.screenshot(path=f"{SHOTS}/99-failure.png")
            except Exception:
                pass
        await browser.close()

    print("\nnotes:", json.dumps(notes))
    hard = [p for p in problems if not p.startswith("console.error: Failed to load resource")]
    soft = [p for p in problems if p.startswith("console.error: Failed to load resource")]
    print(f"page problems: {len(hard)}")
    for p in hard:
        print("  ", p)
    print(f"ignored resource errors: {len(soft)}")
    for p in soft[:5]:
        print("  ", p)
    if failed:
        print("\nFAILED:", type(failed).__name__, failed)
        traceback.print_exception(failed)
        return 1
    return 1 if hard else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
