# Free Community DM proxy (`dobby-dnd-free-dm`)

An optional, zero-key **demo** Dungeon Master for Dobby's D&D. It is a small Cloudflare Worker that exposes an
OpenAI-compatible API (`POST /v1/chat/completions`, `GET /v1/models`, `GET /health`) backed by
**Cloudflare Workers AI** on the free tier, so players can try the game without installing a local model or
creating an API key.

**It is free, but limited:**

- Smaller model: `@cf/meta/llama-3.1-8b-instruct-fast` (fine for trying the game, weaker than a full DM).
- Rate limit: **10 requests per minute per IP** (HTTP `429` beyond that).
- Output capped at **512 tokens** per reply; request bodies over **32 KB** are rejected (`413`).
- It shares the Workers AI free daily allowance of the account that hosts it, so it can run out on busy days.

For full campaigns, switch to **Ollama**, **LM Studio**, local **vLLM**, or a free BYOK key
(**OpenRouter**, **Groq**, **Google Gemini**) in **⚙ DM**.

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Status, model, and limits |
| GET | `/v1/models` | OpenAI-style model list |
| POST | `/v1/chat/completions` | Chat completions, `stream: true` or `false` (OpenAI-compatible SSE) |

## Self-host your own

Anyone can run their own copy on their own Cloudflare account (Workers free plan includes a daily Workers AI allowance):

```bash
cd worker
npx wrangler login
npx wrangler deploy
```

Then in Dobby's D&D open **⚙ DM → Custom OpenAI-Compatible** and set the Base URL to
`https://dobby-dnd-free-dm.<your-subdomain>.workers.dev/v1` with model `@cf/meta/llama-3.1-8b-instruct-fast`
(no API key needed). Or change the community provider's `defaultBaseUrl` in `lib/settings.js`.
