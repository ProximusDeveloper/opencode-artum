// Type-only imports: the package has no runtime dependencies, so installing it downloads only this plugin.
import type { Model, Plugin, Provider } from "@opencode/plugin"
import { CHAT_PACKAGE, parseCatalog, toModels, type ModelOverlay } from "./catalog.js"

const PLUGIN_ID = "artum"
const PROVIDER_ID = "artum"
const INTEGRATION_ID = "artum"
const NAME = "Artum AI"
const ENV_KEY = "ARTUM_API_KEY"
const DEFAULT_BASE_URL = "https://ai.artum.app/v1"
const STORAGE_KEY = "catalog"
const REFRESH_MS = 30 * 60 * 1000
const FETCH_TIMEOUT_MS = 15_000
/**
 * Title and transient generate requests carry no output limit, and the gateway's Claude routes require one. A small
 * explicit limit keeps them valid; the agent loop and compaction already send theirs.
 */
const AUXILIARY_MAX_TOKENS = 4_096

interface StoredCatalog {
  readonly baseURL: string
  readonly models: ModelOverlay[]
}

/** OpenCode's `Model.Info.default`, spelled out so the plugin needs no runtime import. */
function modelInfo(overlay: ModelOverlay): Model.Info {
  return {
    providerID: PROVIDER_ID,
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: 200_000, output: 32_000 },
    ...overlay,
  } as unknown as Model.Info
}

const plugin: Plugin.Plugin = {
  id: PLUGIN_ID,
  async setup(ctx) {
    const baseURL = normalizeBaseURL(ctx.options.baseURL) ?? DEFAULT_BASE_URL

    // The last successful catalog is kept, so models stay listed while the gateway is unreachable or on startup.
    const cached = (await ctx.storage.get(STORAGE_KEY).catch(() => undefined)) as StoredCatalog | undefined
    const state = { models: cached?.baseURL === baseURL && Array.isArray(cached.models) ? cached.models : [] }

    // `/connect` lists Artum AI with an API-key prompt; ARTUM_API_KEY on the OpenCode server works too.
    await ctx.integration.transform((editor) => {
      editor.update(INTEGRATION_ID, (integration) => {
        integration.name = NAME
      })
      editor.method.update({ integrationID: INTEGRATION_ID, method: { type: "key", label: `${NAME} API key` } })
      editor.method.update({ integrationID: INTEGRATION_ID, method: { type: "env", names: [ENV_KEY] } })
    })

    // The provider becomes available once a key is connected; the saved key is sent as `Authorization: Bearer`.
    await ctx.provider.transform((editor) => {
      editor.add({
        info: {
          id: PROVIDER_ID,
          name: NAME,
          activation: "auto",
          integrationID: INTEGRATION_ID,
          package: CHAT_PACKAGE,
          // `provider` names this provider to the runtime package, as config-defined providers do.
          settings: { baseURL, provider: PROVIDER_ID },
        } as unknown as Provider.Info,
        models: state.models.map(modelInfo),
      })
    })

    for (const kind of ["title", "generate"] as const) {
      await ctx.session.hook(
        kind,
        (event) => {
          event.options.maxTokens ??= AUXILIARY_MAX_TOKENS
        },
        { providerID: PROVIDER_ID },
      )
    }

    const refresh = async () => {
      const models = await fetchModels(baseURL)
      if (JSON.stringify(models) === JSON.stringify(state.models)) return
      state.models = models
      await ctx.storage.set(STORAGE_KEY, JSON.parse(JSON.stringify({ baseURL, models })))
      await ctx.provider.reload()
    }

    // Startup never waits on the network: the catalog loads in the background and refreshes periodically.
    const report = (error: unknown) => console.warn(`[${PLUGIN_ID}] model catalog refresh failed: ${describe(error)}`)
    void refresh().catch(report)
    const timer = setInterval(() => void refresh().catch(report), REFRESH_MS)
    return () => clearInterval(timer)
  },
}

export default plugin

async function fetchModels(baseURL: string): Promise<ModelOverlay[]> {
  const response = await fetch(`${baseURL}/models`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`GET /models returned HTTP ${response.status}`)
  return toModels(parseCatalog(await response.json()))
}

function normalizeBaseURL(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const url = URL.parse(value.trim())
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return undefined
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "")
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
