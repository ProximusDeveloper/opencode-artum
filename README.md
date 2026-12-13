# opencode-artum

Artum AI provider for [OpenCode](https://opencode.ai). Install the plugin, paste your Artum API key, pick a model.
No `opencode.json` editing.

## Install

**OpenCode app (no terminal).** Paste this into any OpenCode chat:

> Add the plugin `opencode-artum@latest` to my global OpenCode config.

**Terminal.**

```sh
opencode plugin add opencode-artum@latest
```

Then connect your key and choose a model:

1. Run `/connect` and select **Artum AI**.
2. Paste the API key from your [Artum dashboard](https://ai.artum.app).
3. Run `/models` and pick any `artum/…` model.

Never paste the key into a chat message: chat messages are sent to the model.

## What it does

- Adds **Artum AI** to `/connect` with an API-key prompt. The key is stored by OpenCode itself, like any other provider.
- Reads the active connection from OpenCode and sends its Bearer key to `https://ai.artum.app/v1/models`.
  Refreshes on connection changes and every 30 minutes. The offline cache stores model settings and a
  key-specific SHA-256 digest, not the key. A rejected credential clears the list.
- Shows the gateway's `display_name` in the picker. On older catalogs it formats the public ID:
  `claude/claude-opus-5-5` becomes **Claude Opus 5.5**. Selectors, requests and limit overrides still use
  the original ID, even if two models share a name.
- Picks the right wire protocol per model: native Responses for `codex/…` routes, Chat Completions for the rest, with
  the reasoning levels each route supports as model variants.
- Defaults to 272,000 context and 128,000 output, respecting smaller published values.
  `go/deepseek-v4.1-flash` allows up to 380,000 context when advertised.
- Updates itself: with `@latest`, OpenCode checks for a new version on startup and every 24 hours.

The anonymous catalog is for browsing. The plugin lists only granted models. A model can be temporarily
unavailable, or a grant may change before the next refresh. The gateway checks access again on every request.

## Options

The key can also come from the `ARTUM_API_KEY` environment variable of the OpenCode server. To point the plugin at a
different gateway, pass `baseURL` only if you trust it with your key. Use HTTPS (HTTP only for loopback).
The gateway must mark authenticated catalogs with `X-Artum-Catalog: key`. Override individual client budgets
with `limits`, keyed by exact catalog ID without the `artum/` prefix:

```jsonc
{
  "plugins": [{
    "package": "opencode-artum@latest",
    "options": {
      "baseURL": "https://ai.artum.app/v1",
      "limits": { "codex/gpt-6.3-astra": { "context": 200000, "output": 32000 } }
    }
  }]
}
```

Overrides survive refresh, cannot add models or increase server limits, and may spend your package faster.
Codex output is a planning budget only. If you added an `artum` provider by hand in `opencode.json`, remove that block so the plugin's catalog is
used.

## Requirements

OpenCode V2 (tested with 2.5.1).

## Development

```sh
npm install
npm test        # builds and runs the catalog mapping tests
```

## License

MIT
