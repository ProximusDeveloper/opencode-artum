// Maps the Artum gateway's public `/v1/models` catalog onto OpenCode V2 model definitions.
// Pure functions only: no network, no host APIs, so the mapping is unit-testable.

/**
 * OpenCode's native runtimes. Config resolves the portal's `aisdk:@ai-sdk/openai` model override to the native OpenAI
 * package, which sends what the gateway's Codex routes accept (`store: false`, developer instructions, encrypted
 * reasoning); a plugin must name it directly because plugin definitions skip that config resolution.
 */
export const CHAT_PACKAGE = "@opencode/ai/providers/openai-compatible"
export const RESPONSES_PACKAGE = "@opencode/ai/providers/openai"

/** One entry of the gateway's anonymous catalog. Unknown fields are ignored. */
export interface CatalogEntry {
  readonly id: string
  readonly public_protocols?: readonly string[]
  readonly capabilities?: {
    readonly tools?: boolean
    readonly reasoning?: boolean
    readonly images?: boolean
    readonly streaming?: boolean
  }
  readonly context_length?: number
  readonly max_output_length?: number
  readonly input_modalities?: readonly string[]
  readonly reasoning_options?: readonly { readonly type?: string; readonly values?: readonly string[] }[]
  readonly supported_sampling_parameters?: readonly string[]
}

/** The subset of OpenCode's `Model.Info` this plugin sets; merged over `Model.Info.default`. */
export interface ModelOverlay {
  readonly id: string
  readonly modelID: string
  readonly name: string
  readonly package?: string
  readonly capabilities: {
    readonly tools: boolean
    readonly input: string[]
    readonly output: string[]
    readonly temperature?: boolean
  }
  readonly compatibility?: { readonly reasoningField: string }
  readonly variants: { readonly id: string; readonly settings: Record<string, unknown> }[]
  readonly limit?: { readonly context: number; readonly output: number }
}

const ENCRYPTED_REASONING = ["reasoning.encrypted_content"]

/**
 * OpenCode sends the model's output limit as `max_tokens`, and the gateway reserves budget for that many output
 * tokens per request. A published maximum (Kimi K3 advertises its whole 1M window) would hold a large reserve for
 * every step, so the advertised limit is capped here; 64K matches the gateway's other coding routes.
 */
export const OUTPUT_CAP = 65_536
/** OpenCode's output limit for models that publish none. */
const DEFAULT_OUTPUT = 32_000

/** An http(s) gateway URL without query, hash or trailing slashes; undefined for anything else. Works on Node 20. */
export function normalizeBaseURL(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "")
}

/** Accepts only a well-formed `{ object: "list", data: [...] }` body; returns entries with a usable string ID. */
export function parseCatalog(body: unknown): CatalogEntry[] {
  if (typeof body !== "object" || body === null) throw new Error("catalog is not an object")
  if ((body as { object?: unknown }).object !== "list") throw new Error("catalog is not a list")
  const data = (body as { data?: unknown }).data
  if (!Array.isArray(data)) throw new Error("catalog has no data array")
  return data.filter(
    (entry): entry is CatalogEntry =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { id?: unknown }).id === "string" &&
      (entry as { id: string }).id.trim() !== "",
  )
}

/**
 * Codex routes use native Responses whenever offered (Chat is a limited text-only conversion there); other routes use
 * Responses only when they do not offer Chat Completions. Mirrors the portal generator.
 */
export function usesResponses(entry: CatalogEntry): boolean {
  const protocols = entry.public_protocols ?? ["chat_completions"]
  if (!protocols.includes("responses")) return false
  return entry.id.startsWith("codex/") || !protocols.includes("chat_completions")
}

function efforts(entry: CatalogEntry): string[] {
  const option = entry.reasoning_options?.find((item) => item.type === "effort")
  return (option?.values ?? []).filter((value): value is string => typeof value === "string" && value !== "")
}

export function toModel(entry: CatalogEntry): ModelOverlay {
  const responses = usesResponses(entry)
  const codexChatOnly = entry.id.startsWith("codex/") && !responses
  const images =
    !codexChatOnly && (entry.capabilities?.images === true || (entry.input_modalities ?? []).includes("image"))
  // Only an explicit `false` disables reasoning; an omitted flag defers to the advertised efforts.
  const reasoning = entry.capabilities?.reasoning !== false
  // The gateway rejects efforts outside a route's profile, so only advertised values become variants. A model
  // without reasoning keeps only an explicit "none".
  const values = efforts(entry).filter((effort) => reasoning || effort === "none")
  const variants = values.map((effort) => ({
    id: effort,
    settings: responses
      ? { reasoningEffort: effort, reasoningSummary: "auto", include: ENCRYPTED_REASONING }
      : { reasoningEffort: effort },
  }))
  const sampling = entry.supported_sampling_parameters
  const context = entry.context_length
  // Chat routes replay reasoning as `reasoning_content`, as in the owner-validated configuration; Claude routes are
  // left on OpenCode's default there, and Responses routes replay encrypted reasoning instead.
  const reasoningField = !responses && reasoning && !entry.id.startsWith("claude/")
  return {
    id: entry.id,
    modelID: entry.id,
    // The gateway's route ID, as the portal shows it: unique across routes that serve the same upstream model.
    name: entry.id,
    ...(responses ? { package: RESPONSES_PACKAGE } : {}),
    capabilities: {
      tools: entry.capabilities?.tools !== false,
      input: images ? ["text", "image"] : ["text"],
      output: ["text"],
      ...(sampling ? { temperature: sampling.includes("temperature") } : {}),
    },
    ...(reasoningField ? { compatibility: { reasoningField: "reasoning_content" } } : {}),
    variants,
    // Only a published context window is used; otherwise OpenCode keeps its defaults (200K context, 32K output).
    // The output limit also leaves at least half the window for the prompt.
    ...(isPositive(context)
      ? {
          limit: {
            context,
            output: Math.max(
              1,
              Math.min(
                isPositive(entry.max_output_length) ? entry.max_output_length : DEFAULT_OUTPUT,
                OUTPUT_CAP,
                Math.floor(context / 2),
              ),
            ),
          },
        }
      : {}),
  }
}

function isPositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

export function toModels(entries: readonly CatalogEntry[]): ModelOverlay[] {
  const seen = new Set<string>()
  return entries
    .filter((entry) => !seen.has(entry.id) && seen.add(entry.id))
    .map(toModel)
    .toSorted((a, b) => a.id.localeCompare(b.id))
}
