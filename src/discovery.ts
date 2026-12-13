import { createHash } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { modelName, parseCatalog, toModels, type ModelOverlay } from "./catalog.js"
import { createRefresh } from "./refresh.js"

const REFRESH_MS = 30 * 60 * 1000
const CACHE = "catalog"

interface Snapshot {
  models: ModelOverlay[]
  connection?: Awaited<ReturnType<Plugin.Context["integration"]["connection"]["active"]>>
}

/** Never publish a public list as the inventory of a newly connected key. */
export function discovery(ctx: Plugin.Context, baseURL: string, integrationID: string) {
  const state: Snapshot = { models: [] }
  const stop = new AbortController()
  let epoch = 0
  let pending: AbortController | undefined
  let binding: string | undefined
  let reconcile: ReturnType<typeof createRefresh> | undefined
  let dirty = false

  async function resolve() {
    const connection = await ctx.integration.connection.active(integrationID)
    if (!connection) return
    const credential = await ctx.integration.connection.resolve(connection)
    if (credential?.type !== "key" || !credential.key) return
    const digest = createHash("sha256").update(JSON.stringify([baseURL, credential.key, ctx.options.limits])).digest("hex")
    return { connection, key: credential.key, digest, binding: JSON.stringify([connection, digest]) }
  }

  async function publish() {
    try {
      await ctx.provider.reload()
      dirty = false
    } catch (error) {
      dirty = true
      throw error
    }
  }

  async function refresh() {
    const current = ++epoch
    pending?.abort()
    const request = new AbortController()
    pending = request
    const stale = () => current !== epoch || stop.signal.aborted
    const active = await resolve().catch(() => undefined)
    if (stale()) return
    if (binding !== active?.binding || dirty) {
      binding = active?.binding
      state.connection = active?.connection
      state.models = []
      reconcile = undefined
      await publish()
    }
    if (!active || stale()) return
    const { digest } = active
    if (!reconcile) {
      const cached = await ctx.storage.get(CACHE).catch(() => undefined) as { digest?: string; models?: ModelOverlay[]; named?: boolean } | undefined
      if (stale()) return
      if (cached?.digest === digest && Array.isArray(cached.models)) {
        // 0.2.0 stored only technical IDs in the name field, including for offline startup.
        state.models = cached.named ? cached.models : cached.models.map((m) => ({ ...m, name: modelName(m) }))
        await publish()
      }
      if (stale()) return
      reconcile = createRefresh(state, {
        publish,
        store: (models) => ctx.storage.set(CACHE, JSON.parse(JSON.stringify({ digest, models, named: true }))),
      })
    }
    const timeout = setTimeout(() => request.abort(), 15_000)
    try {
      const response = await fetch(`${baseURL}/models`, {
        headers: { accept: "application/json", authorization: `Bearer ${active.key}` },
        signal: request.signal,
        redirect: "error",
        cache: "no-store",
      })
      if (stale()) return
      const rejected = response.status === 401 || response.status === 403
      if (!rejected && !response.ok) throw new Error("catalog unavailable")
      // Older gateways and proxies stripping Authorization return a public 200.
      const keyed = response.headers.get("x-artum-catalog") === "key"
      const models = rejected || !keyed ? [] : toModels(parseCatalog(await response.json()), ctx.options.limits)
      if (stale() || (await resolve())?.binding !== active.binding || stale()) return
      await reconcile(models)
    } finally {
      clearTimeout(timeout)
    }
  }

  function start() {
    // Error messages from the host, HTTP stack or JSON parser can include private data.
    const report = () => console.warn("[artum] model catalog refresh failed")
    const update = () => void refresh().catch(report)
    async function watch() {
      const events = ctx.event.subscribe({ types: ["credential.switched", "credential.updated", "integration.updated"], signal: stop.signal })
      for await (const event of events) {
        if (stop.signal.aborted) return
        if (!("integrationID" in event.data) || event.data.integrationID === integrationID) update()
      }
    }
    void watch().catch(() => { if (!stop.signal.aborted) report() })
    update()
    const timer = setInterval(update, REFRESH_MS)
    return () => {
      clearInterval(timer)
      stop.abort()
      pending?.abort()
    }
  }
  return { state, refresh, start }
}
