import assert from "node:assert/strict";
import test from "node:test";
import { route } from "./modes.ts";

const astra = { provider: "openai", api: "openai-responses", id: "gpt-6.3-astra" };
const input = Object.freeze({ model: astra.id, stream: true });

test("Fast requests priority on both OpenAI and Codex", () => {
  const codex = { ...astra, provider: "openai-codex", api: "openai-codex-responses" };
  for (const model of [astra, codex]) {
    assert.deepEqual(route(input, model, "on"), { ...input, service_tier: "priority" });
    assert.deepEqual(route(input, model, "off"), { ...input, service_tier: "default" });
    assert.equal(route(input, model, "auto"), undefined);
    assert.equal(route(input, model), undefined);
  }
});

test("ignores unrelated requests", () => {
  for (const model of [{ ...astra, provider: "strata" }, { ...astra, api: "openai-decisions" }, { ...astra, id: "future" }]) {
    assert.equal(route({ model: model.id }, model, "on"), undefined);
  }
  assert.equal(route({ model: "different" }, astra, "on"), undefined);
  assert.equal(route(null, astra, "on"), undefined);
});
