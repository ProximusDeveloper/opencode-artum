import assert from "node:assert/strict"
import { test } from "node:test"
import { createRefresh } from "../dist/refresh.js"

const model = (id) => ({ id, modelID: id, name: id, capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [] })

function harness(initial, catalogs, fail = {}) {
  const state = { models: initial }
  const calls = { publish: 0, store: [] }
  const queue = [...catalogs]
  const refresh = createRefresh(state, {
    load: async () => {
      const next = queue.shift()
      if (next instanceof Error) throw next
      return next
    },
    publish: async () => {
      calls.publish++
      if (fail.publish?.()) throw new Error("reload failed")
    },
    store: async (models) => {
      if (fail.store?.()) throw new Error("storage failed")
      calls.store.push(models.map((m) => m.id))
    },
  })
  return { state, calls, refresh }
}

test("an unchanged catalog publishes and stores nothing", async () => {
  const h = harness([model("a")], [[model("a")]])
  await h.refresh()
  assert.deepEqual(h.calls, { publish: 0, store: [] })
})

test("a load failure keeps the cached models", async () => {
  const h = harness([model("a")], [new Error("offline")])
  await assert.rejects(h.refresh())
  assert.deepEqual(
    h.state.models.map((m) => m.id),
    ["a"],
  )
  assert.equal(h.calls.publish, 0)
})

test("a failed publish is retried when the next catalog is the same", async () => {
  let failing = true
  const h = harness([], [[model("a")], [model("a")]], { publish: () => failing })
  await assert.rejects(h.refresh())
  failing = false
  await h.refresh()
  assert.equal(h.calls.publish, 2)
  assert.deepEqual(h.calls.store, [["a"]])
})

test("a failed store is retried when the next catalog is the same", async () => {
  let failing = true
  const h = harness([], [[model("a")], [model("a")]], { store: () => failing })
  await assert.rejects(h.refresh())
  failing = false
  await h.refresh()
  assert.equal(h.calls.publish, 1)
  assert.deepEqual(h.calls.store, [["a"]])
})
