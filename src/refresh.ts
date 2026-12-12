import type { ModelOverlay } from "./catalog.js"

export interface RefreshSteps {
  /** Loads the current catalog; a rejection leaves everything as it was. */
  readonly load: () => Promise<ModelOverlay[]>
  /** Republishes the provider after `models` changed. */
  readonly publish: () => Promise<void>
  /** Persists the catalog for the next start. */
  readonly store: (models: ModelOverlay[]) => Promise<void>
}

/**
 * Returns a refresh that keeps `state.models` as the published list. Each step is marked done only after it succeeds,
 * so a failed publish or store is retried on the next refresh even when the catalog has not changed.
 */
export function createRefresh(state: { models: ModelOverlay[] }, steps: RefreshSteps) {
  const done = { published: JSON.stringify(state.models), stored: JSON.stringify(state.models) }
  return async () => {
    const models = await steps.load()
    const next = JSON.stringify(models)
    if (next !== done.published) {
      state.models = models
      await steps.publish()
      done.published = next
    }
    if (next !== done.stored) {
      await steps.store(models)
      done.stored = next
    }
  }
}
