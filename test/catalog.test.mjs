import assert from "node:assert/strict"
import { test } from "node:test"
import {
  RESPONSES_PACKAGE,
  STANDARD_CONTEXT,
  STANDARD_OUTPUT,
  normalizeBaseURL,
  parseCatalog,
  toModel,
  toModels,
  usesResponses,
} from "../dist/catalog.js"

test("normalizeBaseURL keeps http(s) gateway URLs and rejects the rest", () => {
  assert.equal(normalizeBaseURL(" https://ai.artum.app/v1/ "), "https://ai.artum.app/v1")
  assert.equal(normalizeBaseURL("http://127.0.0.1:8080/v1?x=1#y"), "http://127.0.0.1:8080/v1")
  assert.equal(normalizeBaseURL("not a url"), undefined)
  assert.equal(normalizeBaseURL("file:///etc/passwd"), undefined)
  assert.equal(normalizeBaseURL("http://gateway.example/v1"), undefined)
  assert.equal(normalizeBaseURL("https://user:pass@gateway.example/v1"), undefined)
  assert.equal(normalizeBaseURL(42), undefined)
})

test("codex routes prefer native Responses, other dual-protocol routes stay on Chat", () => {
  const codex = { id: "codex/gpt-6.2-sol", public_protocols: ["chat_completions", "responses"] }
  const claude = { id: "claude/claude-opus-5-5", public_protocols: ["chat_completions", "responses"] }
  const responsesOnly = { id: "acme/responses-only", public_protocols: ["responses"] }
  const chatOnly = { id: "moonshotai/Kimi-K3", public_protocols: ["chat_completions"] }
  assert.equal(usesResponses(codex), true)
  assert.equal(usesResponses(claude), false)
  assert.equal(usesResponses(responsesOnly), true)
  assert.equal(usesResponses(chatOnly), false)
  assert.equal(toModel(codex).package, RESPONSES_PACKAGE)
  assert.equal(toModel(claude).package, undefined)
})

test("variants come only from advertised efforts, spelled for the selected protocol", () => {
  const efforts = [{ type: "effort", values: ["low", "high"] }]
  const chat = toModel({
    id: "zai/glm-5.3",
    public_protocols: ["chat_completions", "responses"],
    capabilities: { reasoning: true },
    reasoning_options: efforts,
  })
  assert.deepEqual(chat.variants, [
    { id: "low", settings: { reasoningEffort: "low" } },
    { id: "high", settings: { reasoningEffort: "high" } },
  ])
  assert.deepEqual(chat.compatibility, { reasoningField: "reasoning_content" })

  const responses = toModel({
    id: "codex/gpt-6-sol",
    public_protocols: ["chat_completions", "responses"],
    capabilities: { reasoning: true },
    reasoning_options: efforts,
  })
  assert.deepEqual(responses.variants[0], {
    id: "low",
    settings: { reasoningEffort: "low", reasoningSummary: "auto", include: ["reasoning.encrypted_content"] },
  })
  assert.equal(responses.compatibility, undefined)

  const unadvertised = toModel({ id: "go/glm-5.3-flash", capabilities: { reasoning: true } })
  assert.deepEqual(unadvertised.variants, [])

  const flagOmitted = toModel({ id: "acme/flagless", reasoning_options: [{ type: "effort", values: ["high"] }] })
  assert.deepEqual(
    flagOmitted.variants.map((variant) => variant.id),
    ["high"],
  )

  const noReasoning = toModel({
    id: "acme/plain",
    capabilities: { reasoning: false },
    reasoning_options: [{ type: "effort", values: ["none", "high"] }],
  })
  assert.deepEqual(
    noReasoning.variants.map((variant) => variant.id),
    ["none"],
  )
  assert.equal(noReasoning.compatibility, undefined)
})

test("claude chat routes keep OpenCode's default reasoning field", () => {
  const model = toModel({ id: "claude/claude-opus-5-5", capabilities: { reasoning: true } })
  assert.equal(model.compatibility, undefined)
})

test("capabilities follow the catalog, and chat-only codex routes are text-only", () => {
  const vision = toModel({ id: "zai/glm-5.3", capabilities: { tools: true, images: true } })
  assert.deepEqual(vision.capabilities, { tools: true, input: ["text", "image"], output: ["text"] })

  const modalities = toModel({ id: "modal/qwen", input_modalities: ["text", "image"] })
  assert.deepEqual(modalities.capabilities.input, ["text", "image"])

  const noTools = toModel({ id: "acme/no-tools", capabilities: { tools: false } })
  assert.equal(noTools.capabilities.tools, false)

  const codexChat = toModel({
    id: "codex/limited",
    public_protocols: ["chat_completions"],
    capabilities: { images: true },
  })
  assert.deepEqual(codexChat.capabilities.input, ["text"])

  const noTemperature = toModel({ id: "claude/x", supported_sampling_parameters: ["max_tokens", "stop"] })
  assert.equal(noTemperature.capabilities.temperature, false)
  const unknownSampling = toModel({ id: "codex/x" })
  assert.equal("temperature" in unknownSampling.capabilities, false)
})

test("limits follow the 272K/128K standard profile, lowered to smaller published limits", () => {
  const standard = { context: STANDARD_CONTEXT, output: STANDARD_OUTPUT }
  assert.deepEqual(standard, { context: 272_000, output: 128_000 })
  assert.deepEqual(toModel({ id: "claude/x" }).limit, standard)
  assert.deepEqual(toModel({ id: "kimi", context_length: 1_048_576, max_output_length: 1_048_576 }).limit, standard)
  assert.deepEqual(toModel({ id: "modal/a", context_length: 256_000, max_output_length: 65_536 }).limit, {
    context: 256_000,
    output: 65_536,
  })
  assert.deepEqual(toModel({ id: "small", context_length: 8_000, max_output_length: 16_000 }).limit, {
    context: 8_000,
    output: 8_000,
  })
  assert.deepEqual(toModel({ id: "bad", context_length: 0, max_output_length: -5 }).limit, standard)
  assert.deepEqual(toModel({ id: "fraction", context_length: 100_000.7 }).limit, { context: 100_000, output: 100_000 })
})

test("only Go DeepSeek gets 380K by default, overrides affect listed IDs only", () => {
  const go = { id: "go/deepseek-v4.1-flash", context_length: 384_000 }
  assert.equal(toModel(go).limit.context, 380_000)
  assert.equal(toModel({ ...go, context_length: 200_000 }).limit.context, 200_000)
  assert.equal(toModel({ ...go, id: "cmd/deepseek-v4.1-flash" }).limit.context, 272_000)
  const models = toModels([go], { [go.id]: { context: 500_000, output: 80_000 }, missing: { context: 999 } })
  assert.equal(models.length, 1)
  assert.deepEqual(models[0].limit, { context: 500_000, output: 80_000 })
})

test("parseCatalog rejects malformed bodies and skips unusable entries", () => {
  assert.throws(() => parseCatalog(null))
  assert.throws(() => parseCatalog({ object: "list" }))
  assert.throws(() => parseCatalog({ object: "error", data: [] }))
  assert.throws(() => parseCatalog({ data: [{ id: "a/b" }] }))
  const entries = parseCatalog({
    object: "list",
    data: [{ id: "a/b" }, { id: "" }, { id: 7 }, null, "x", { id: "  " }],
  })
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["a/b"],
  )
})

test("the server can rename any model without changing its identity, limits or wire settings", () => {
  const entry = { id: "codex/gpt-6.3-astra", public_protocols: ["responses"] }
  const automatic = toModel(entry)
  assert.deepEqual(toModel({ ...entry, display_name: "  Editorial Pro  " }), { ...automatic, name: "Editorial Pro" })
  for (const display_name of [null, 42, "  ", "bad\nlabel"]) {
    assert.deepEqual(toModel({ ...entry, display_name }), automatic)
  }
})

test("catalogs without display_name get readable labels, not rewritten IDs", () => {
  for (const [id, name] of [
    ["claude/claude-opus-5-5", "Claude Opus 5.5"],
    ["claude/claude-fable-5-2", "Claude Fable 5.2"],
    ["codex/gpt-6.3-astra", "GPT-6.3 Astra"],
    ["codex/gpt-6.2-sol", "GPT-6.2 Sol"],
    ["go/deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
    ["go/glm-5.3", "GLM-5.3"],
    ["modal/glm-5.3-flash-uncensored", "GLM-5.3 Flash Uncensored"],
    ["custom/nested/variant-5-2", "Variant 5 2"],
    ["go/---", "go/---"],
  ]) {
    const model = toModel({ id })
    assert.deepEqual([model.id, model.modelID, model.name], [id, id, name])
  }
})

test("toModels de-duplicates and sorts by route ID even with identical labels", () => {
  const models = toModels([{ id: "z/m" }, { id: "a/m" }, { id: "z/m" }])
  assert.deepEqual(
    models.map((model) => [model.id, model.modelID, model.name]),
    [
      ["a/m", "a/m", "M"],
      ["z/m", "z/m", "M"],
    ],
  )
})
