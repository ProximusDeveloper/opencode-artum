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
- Loads the model list from the public `https://ai.artum.app/v1/models` catalog, keeps the last list for offline
  starts, and refreshes it every 30 minutes.
- Picks the right wire protocol per model: native Responses for `codex/…` routes, Chat Completions for the rest, with
  the reasoning levels each route supports as model variants.
- Applies Artum's standard client profile: 256K context and 128K output, lowered to any smaller limit a route
  publishes.
- Updates itself: with `@latest`, OpenCode checks for a new version on startup and every 24 hours.

The catalog lists every published model. If your key is not granted a model, requests to it fail with a 403 from the
gateway.

## Options

The key can also come from the `ARTUM_API_KEY` environment variable of the OpenCode server. To point the plugin at a
different gateway, pass `baseURL`:

```jsonc
{
  "plugins": [{ "package": "opencode-artum@latest", "options": { "baseURL": "https://ai.artum.app/v1" } }],
}
```

If you previously added an `artum` provider by hand in `opencode.json`, remove that block so the plugin's catalog is
used.

## Requirements

OpenCode 2.x.

## Development

```sh
npm install
npm test        # builds and runs the catalog mapping tests
```

## License

MIT
