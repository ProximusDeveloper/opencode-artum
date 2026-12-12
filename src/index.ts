// Type-only imports: the package has no runtime dependencies, so installing it downloads only this plugin.
import type { Model, Plugin, Provider } from "@opencode/plugin"
import { CHAT_PACKAGE, normalizeBaseURL, type ModelOverlay } from "./catalog.js"
import { discovery } from "./discovery.js"

const PLUGIN_ID = "artum"
const PROVIDER_ID = "artum"
const INTEGRATION_ID = "artum"
const NAME = "Artum AI"
const ENV_KEY = "ARTUM_API_KEY"
const DEFAULT_BASE_URL = "https://ai.artum.app/v1"
/**
 * Title and transient generate requests carry no output limit, and the gateway's Claude routes require one. A small
 * explicit limit keeps them valid; the agent loop and compaction already send theirs.
 */
const AUXILIARY_MAX_TOKENS = 4_096

/** OpenCode's `Model.Info.default`, spelled out so the plugin needs no runtime import. */
function modelInfo(overlay: ModelOverlay): Model.Info {
  return {
    providerID: PROVIDER_ID,
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    ...overlay,
  } as unknown as Model.Info
}

const plugin: Plugin.Plugin = {
  id: PLUGIN_ID,
  async setup(ctx) {
    const baseURL = normalizeBaseURL(ctx.options.baseURL ?? DEFAULT_BASE_URL)
    if (!baseURL) throw new Error("Artum requires HTTPS or a loopback gateway URL")

    const catalog = discovery(ctx, baseURL, INTEGRATION_ID)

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
        models: catalog.state.models.map(modelInfo),
        sourceConnection: catalog.state.connection,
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

    return catalog.start()
  },
}

export default plugin
