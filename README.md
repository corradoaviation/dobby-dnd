# 🧦 Dobby's D&D

A browser-based tabletop RPG powered by an AI Dungeon Master (**Dobby**) with grid tactical combat, Final Fantasy-inspired presentation, character sheets & equipment slots, painted scene art, and a seamless looping soundtrack — zero npm dependencies required.

## Highlights

- **Freeform Hero Creation:** Describe any hero in plain English (up to 4 heroes, or play solo with a **Lone Wolf** bonus) and Dobby generates a balanced sheet with stats, abilities, and a procedural portrait.
- **Tactical Grid Combat + FF Flair:** Server-authoritative D&D rules engine (`public/js/rules.js`) with turn timeline, Limit Break gauge, blue command windows, floating damage numbers, animated effects, and a combat **Item** menu.
- **Character Sheet & Individual Equipment:** Inspect derived stats, attributes, and abilities, and equip/unequip individual gear across 5 slots (**weapon**, **offhand**, **head**, **body**, **accessory**) with live stat updates and FF-style level-up upgrade picks.
- **Journal & Live Table Edits:** Track active Quests and NPCs in the sidebar, prefix any message with `!` for instant director edits (grant loot, heal, spawn a fight), and **Undo** any turn.
- **Multi-Provider DM Brain:** Start instantly with the zero-key **Free Community DM** (free but limited), or plug in a free API key (**OpenRouter**, **Groq**, **Google Gemini**), bring your own key (**xAI Grok**, **OpenAI**, **Anthropic Claude**, or any OpenAI-compatible endpoint), or auto-detect a free local model (**Ollama**, **LM Studio**, **vLLM**) right inside the browser UI — with live token streaming.
- **Art & Looping Soundtrack:** 10 painted scene backdrops, 10 textured battle-map tilesets, 15 monster portraits, WebAudio sound effects, and 5 seamless crossfading RPG music tracks (`tavern`, `exploration`, `battle`, `boss`, `victory`).

## Quick Start (3 Steps)

Requires **Node.js 20+** (no `npm install` needed — zero runtime dependencies).

```bash
# 1. Clone the repository
git clone https://github.com/corradoaviation/dobby-dnd.git
cd dobby-dnd

# 2. Start the game server
npm start

# 3. Open in your browser
# http://localhost:8788
```

Once open, click **⚙ DM** in the top bar to pick your Dungeon Master brain:
- **Free Community DM (zero setup, free but limited):** Pick **Free Community DM** — no API key, no install. It runs on a shared, rate-limited Cloudflare Workers AI proxy with a smaller model (10 requests/min per player, shorter replies), so it is **free but limited**: great for trying the game out, not for full campaigns.
- **Free Cloud Tier (30 seconds, no credit card):** Pick **OpenRouter** (`:free` models), **Groq**, or **Google Gemini** and click **Get a free key →** right inside the modal.
- **Free & Offline Local Model:** Run **Ollama**, **LM Studio**, or **vLLM** on your machine and click **🔍 Detect Local Models**.
- **Bring Your Own Key (BYOK):** Supports **xAI (Grok)**, **OpenAI**, **Anthropic (Claude)**, or any **Custom OpenAI-Compatible** URL.

Click **⚡ Test Connection** and **Save Settings** — your API key is stored locally in `data/dm-settings.json` (gitignored) and takes effect immediately without restarting the server.

## Supported DM Providers

| Provider | Tier | Default Model |
|----------|------|---------------|
| Free Community DM | Free · Limited (no key, rate-limited) | `@cf/meta/llama-3.1-8b-instruct-fast` |
| Local vLLM | Local / Free | `qwen3.8-27b-vision` |
| Ollama | Local / Free | `llama3.1:8b` |
| LM Studio | Local / Free | `local-model` |
| OpenRouter | Free Tier | `meta-llama/llama-3.3-70b-instruct:free` |
| Groq | Free Tier | `llama-3.3-70b-versatile` |
| Google Gemini | Free Tier | `gemini-2.5-flash` |
| xAI (Grok) | BYOK | `grok-3-mini` |
| OpenAI | BYOK | `gpt-4.1-mini` |
| Anthropic (Claude) | BYOK | `claude-3-5-haiku-latest` |
| Custom OpenAI-Compatible | BYOK | User-defined |

The **Free Community DM** is an optional shared demo proxy (see [`worker/README.md`](worker/README.md) for how it works and how to self-host your own). It is free but limited.

## Configuration (Optional)

Copy `.env.example` to `.env` if you want to customize server port, LAN access (`ALLOW_CIDRS`), optional table passcode (`DM_PASSCODE`), or default environment-level model settings. Runtime settings saved via **⚙ DM** override environment defaults and live in `data/dm-settings.json`.

## Project Layout

```
server.js             HTTP server, static files, authoritative JSON + SSE API
lib/settings.js       Multi-provider catalog, runtime config store, local model detection
lib/llm.js            OpenAI-compatible & native Anthropic chat + SSE streaming client
lib/dm.js             DM prompts, live streaming turns, strict rules enforcement
lib/effects.js        Structured state mutations (loot, quests, NPCs, XP, encounters)
lib/store.js          Campaign JSON persistence (data/campaigns/)
public/index.html     Single-page UI
public/css/style.css  Dark RPG + FF blue window styling
public/js/rules.js    Shared deterministic D&D combat & equipment engine
public/js/ui.js       DOM panels, Character Sheet, Level-Up, and DM Settings modals
public/js/render.js   Canvas tactical battle board & textured tilesets
public/js/anim.js     Turn & combat animation beats
public/js/audio.js    WebAudio SFX + crossfading looping soundtrack
public/js/main.js     Client state & event flow
```

## Tests

```bash
node scripts/balance.mjs        # Monte-Carlo encounter balance (no LLM calls)
node scripts/smoke.mjs          # End-to-end API smoke test against the active DM
```
