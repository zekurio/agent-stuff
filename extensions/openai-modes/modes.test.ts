import assert from "node:assert/strict";
import test from "node:test";
import { receipt, requirement, route, supports } from "./modes.ts";

const sol = { provider: "openai", api: "openai-responses", id: "gpt-6.2-sol" };
const input = { model: sol.id, stream: true, access_programs: { other: "keep" } };

test("routing is opt-in and leaves unrelated options and the original payload intact", () => {
  assert.equal(route(input, sol, {}), undefined);
  assert.equal(route(input, sol, { fast: "auto", daybreak: "auto" }), undefined);
  assert.deepEqual(route(input, sol, { fast: "on", daybreak: "on" }), {
    ...input,
    service_tier: "fast",
    access_programs: { other: "keep", cyber: "daybreak_blue" },
  });
  assert.deepEqual(input.access_programs, { other: "keep" });
  assert.deepEqual(route(input, sol, { fast: "off", daybreak: "off" }), {
    ...input,
    service_tier: "default",
    access_programs: { other: "keep", cyber: "standard" },
  });
});

test("uses priority for the subscription adapter and ignores unrelated requests", () => {
  const subscription = { ...sol, provider: "openai-codex", api: "openai-codex-responses" };
  assert.deepEqual(route(input, subscription, { fast: "on" }), { ...input, service_tier: "priority" });
  for (const model of [{ ...sol, provider: "strata" }, { ...sol, api: "openai-decisions" }, { ...sol, id: "future" }]) {
    assert.equal(route({ model: model.id }, model, { fast: "on", daybreak: "on" }), undefined);
  }
  assert.equal(route({ model: "different" }, sol, { fast: "on" }), undefined);
  assert.equal(route(null, sol, { fast: "on" }), undefined);
});

test("distinguishes model requirements from the program requested", () => {
  assert.match(requirement(sol.id), /requires Red/);
  assert.equal(requirement("gpt-6-sol"), "Blue");
  assert.equal(supports({ ...sol, id: "gpt-4o" }, "daybreak"), false);
  const cyber = { ...sol, id: "gpt-6.2-cyber" };
  assert.match(requirement(cyber.id), /model approval/);
  assert.deepEqual(route({ model: cyber.id }, cyber, { daybreak: "on", fast: "on" }), {
    model: cyber.id,
    access_programs: { cyber: "daybreak_red" },
  });
});

test("only reports the modes returned by a completed response", () => {
  const type = "response.completed";
  assert.equal(receipt({ type: "response.created", response: { service_tier: "fast" } }), undefined);
  assert.equal(receipt({ type, response: {} }), undefined);
  assert.equal(receipt({ type, response: { service_tier: "default" } }), "standard speed");
  assert.equal(receipt({ type, response: { service_tier: "priority", access_programs: { cyber: "daybreak_blue" } } }),
    "Fast · Daybreak Blue");
});
