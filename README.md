# Dobby's D&D

A browser-based D&D-style game where Dobby is the Dungeon Master. Tactical grid
combat with Final Fantasy presentation: turn timeline, limit gauge and Limit
Break, damage numbers, blue menus, and an animation for every strike, dodge,
block and spell.

## How it plays

1. **New campaign** — name it.
2. **Summon heroes** — describe who you want to be in your own words. Dobby writes
   the sheet (race, class, stats, abilities, portrait). Keep it or roll again.
   Up to 4 heroes; a solo hero gets a Lone Wolf edge.
3. **Begin** — optionally say what kind of story you want. Dobby writes the
   opening scene and generates everything from there: no two campaigns match.
4. **Play** — type anything in the chat box: "I kick the door in", "I talk to
   the ferryman", "what do I see?" You are talking to the OpenClaw agent
   `dobby-dm`. Start a line with `!` to change the game on the fly: rename a
   hero, grant an item, retcon a scene, or start a fight. Undo reverts the last
   table change.
5. **Battle** — D&D mechanics (initiative, AC, saving throws, real dice) on a
   grid. Click a blue square to move, pick an ability then a target (or just
   click an enemy to use your basic attack), Guard, Flee, End turn.
   The limit gauge fills as you deal and take damage; at 100% the Limit Break
   lights up at the top of your ability list.
6. **Save** — everything lives on the server. Close the tab, come back later,
   resume from any browser. Export/Import moves a campaign as a file.

## Run it

```bash
cd projects/dobby-dnd
./start.sh            # http://127.0.0.1:8788
```

`start.sh` loads `.env` if present. See `.env.example` for every setting.

Story chat goes to the isolated OpenClaw agent `dobby-dm`. Character sheets and
fallback narration still use the local vLLM model at `http://localhost:8000/v1`
(`qwen3.8-27b-vision`, thinking disabled). If OpenClaw is down, the local model
takes the table.

## Sharing it

The live setup listens on every interface and only accepts loopback, LAN
(`192.168.0.0/24`) and tailnet (`100.64.0.0/10`) clients:

- This machine: `http://127.0.0.1:8788`
- LAN: `http://192.168.0.105:8788`
- Tailnet: `http://100.102.45.47:8788`

It runs as the `dobby-dnd.service` systemd user unit, so it survives reboots:
`systemctl --user status dobby-dnd`.

| Mode | HOST | Notes |
|------|------|-------|
| This machine only | `127.0.0.1` | default |
| Tailnet (current) | `127.0.0.1,<tailnet-ip>` | tailnet members only; no passcode needed |
| LAN | `0.0.0.0` | anyone on the Wi-Fi can reach it — set `DM_PASSCODE` |
| Public internet | `0.0.0.0` behind a reverse proxy with TLS | passcode + low `DM_RATE_MAX`; the DM endpoint costs GPU |

The traffic is plain HTTP (encrypted by WireGuard on the tailnet). For a real
HTTPS certificate, enable HTTPS for the tailnet in the Tailscale admin console
and run `sudo tailscale serve --bg --https=8788 http://127.0.0.1:8788`.

## Layout

```
server.js            static files + authoritative JSON API (the server owns the rules)
lib/dm.js            DM prompts, JSON parsing, encounter balancing
lib/llm.js           model access (local / openai / anthropic) with repair + retry
lib/store.js         campaign saves (data/campaigns/<id>.json)
lib/rules-bridge.js  server-side import of the shared rules module
public/js/rules.js   the rules engine — shared by server and browser
public/js/render.js  battle board (canvas): tiles, tokens, highlights, fx
public/js/anim.js    one handler per engine event — every event is a visible beat
public/js/ui.js      DOM panels
public/js/main.js    state + flow
public/js/portrait.js procedural hero portraits and monster sprites
public/js/audio.js   WebAudio sound effects (no assets)
```

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | status + DM provider |
| GET/POST | `/api/campaigns` | list / create |
| POST | `/api/import` | import an exported save |
| GET/DELETE | `/api/campaigns/:id` | load (`?since=version` → 204) / delete |
| GET | `/api/campaigns/:id/export` | download save |
| POST | `/api/campaigns/:id/character` | generate a hero preview (not saved) |
| POST/DELETE | `/api/campaigns/:id/party[/:chId]` | add / remove a hero |
| POST | `/api/campaigns/:id/start` | write the opening scene |
| POST | `/api/campaigns/:id/chat` | say something to Dobby |
| POST | `/api/campaigns/:id/check` | roll the pending skill check |
| POST | `/api/campaigns/:id/action` | combat action (move/ability/guard/flee/endTurn) |
| POST | `/api/campaigns/:id/combat/end` | resolve a finished battle |
| POST | `/api/campaigns/:id/rest` | make camp |

DM endpoints are rate limited per IP. Pass the passcode as `x-passcode` or
`?passcode=` when `DM_PASSCODE` is set.

## Tests

```bash
node scripts/smoke.mjs          # end-to-end API run against the real DM model
node scripts/balance.mjs        # Monte-Carlo encounter balance, no model calls
python scripts/browser-check.py # real browser: create → play → battle → resume (needs playwright)
python scripts/anim-gallery.py  # plays every battle animation and screenshots it
```

## Durable service

`deploy/dobby-dnd.service` is the systemd user unit (installed and enabled).
To reinstall after editing it:

```bash
cp deploy/dobby-dnd.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user restart dobby-dnd
```

Logs: `logs/server.log`. Saves: `data/campaigns/`.
