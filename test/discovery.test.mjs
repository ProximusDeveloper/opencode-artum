import assert from "node:assert/strict"
import { test } from "node:test"
import { discovery } from "../dist/discovery.js"

const origin = "https://gateway.example/v1"
function reply(id, keyed = true) {
  return Response.json({ object: "list", data: id ? [{ id }] : [] }, {
    headers: keyed ? { "x-artum-catalog": "key" } : {},
  })
}

function fixture() {
  let cached = { baseURL: origin, models: [{ id: "obsolete/public" }] }
  const source = { key: "fixture-A" }
  const ctx = {
    options: {},
    storage: { get: async () => cached, set: async (_, value) => { cached = value } },
    provider: { reload: async () => {} },
    integration: { connection: {
      active: async () => source.key ? { type: "env", name: "ARTUM_API_KEY" } : undefined,
      resolve: async () => ({ type: "key", key: source.key }),
    } },
  }
  return { source, cached: () => cached, open: () => discovery(ctx, origin, "artum") }
}

test("offline data is scoped to the resolved key, including env key rotation", async (t) => {
  const f = fixture()
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, origin + "/models")
    assert.equal(init.redirect, "error")
    assert.equal(init.headers.authorization, "Bearer fixture-A")
    return reply("go/a")
  })
  const a = f.open()
  assert.deepEqual(a.state.models, [])
  await a.refresh()
  assert.equal(a.state.models[0].id, "go/a")
  assert.ok(!JSON.stringify(f.cached()).includes(f.source.key))
  fetch.mock.mockImplementation(async () => { throw new Error("offline") })
  const restart = f.open()
  await assert.rejects(restart.refresh())
  assert.equal(restart.state.models[0].id, "go/a")
  f.source.key = "fixture-B"
  await assert.rejects(restart.refresh())
  assert.deepEqual(restart.state.models, [])
  f.source.key = undefined
  await restart.refresh()
  assert.equal(restart.state.connection, undefined)
  assert.equal(fetch.mock.callCount(), 3)
})

test("offline startup formats legacy IDs and a name-only refresh updates the same model", async (t) => {
  const f = fixture()
  const id = "claude/claude-opus-5-5"
  const fetch = t.mock.method(globalThis, "fetch", async () => reply(id))
  await f.open().refresh()
  delete f.cached().named
  f.cached().models[0].name = id
  fetch.mock.mockImplementation(async () => { throw new Error("offline") })
  const catalog = f.open()
  await assert.rejects(catalog.refresh())
  assert.equal(catalog.state.models[0].name, "Claude Opus 5.5")
  fetch.mock.mockImplementation(async () => Response.json({
    object: "list", data: [{ id, display_name: "Custom Opus" }],
  }, { headers: { "x-artum-catalog": "key" } }))
  await catalog.refresh()
  assert.equal(catalog.state.models[0].name, "Custom Opus")
  assert.equal(catalog.state.models[0].modelID, id)
  fetch.mock.mockImplementation(async () => { throw new Error("offline") })
  const restart = f.open()
  await assert.rejects(restart.refresh())
  assert.equal(restart.state.models[0].name, "Custom Opus")
})

test("rejection, missing keyed marker and empty grants clear a previously valid list", async (t) => {
  const f = fixture()
  const catalog = f.open()
  const fetch = t.mock.method(globalThis, "fetch")
  for (const response of [new Response("", { status: 401 }), new Response("", { status: 403 }), reply("public", false), reply()]) {
    fetch.mock.mockImplementation(async () => reply("allowed"))
    await catalog.refresh()
    assert.equal(catalog.state.models.length, 1)
    fetch.mock.mockImplementation(async () => response)
    await catalog.refresh()
    assert.deepEqual(catalog.state.models, [])
    assert.deepEqual(f.cached().models, [])
  }
})

test("a late response cannot overwrite a new connection's inventory", async (t) => {
  const f = fixture()
  const catalog = f.open()
  let release, started
  const pending = new Promise((resolve) => { release = resolve })
  const ready = new Promise((resolve) => { started = resolve })
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (init.headers.authorization === "Bearer fixture-B") return reply("go/b")
    started()
    return pending
  })
  const old = catalog.refresh()
  await ready
  f.source.key = "fixture-B"
  await catalog.refresh()
  release(reply("go/a"))
  await old
  assert.equal(catalog.state.models[0].id, "go/b")
  assert.equal(f.cached().models[0].id, "go/b")
})
