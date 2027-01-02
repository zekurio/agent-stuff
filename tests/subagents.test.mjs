import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createAssistantMessageEventStream, getCurrentSystemMessage } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { loadConfig } from "../extensions/subagents/config.ts";
import { registerAgents } from "../extensions/subagents/index.ts";

const config = {
  agents: {
    scout: { prompt: "Map callers", description: "Explore", tools: ["read", "grep", "find", "ls"] },
    docs: { prompt: "Read sources", description: "Search", model: "local/org/id", thinking: "low", tools: ["web_search"] },
  },
  maxConcurrency: 2,
  timeoutMs: 2000,
  maxTurns: 3,
  maxReportChars: 100,
};

test("no file disables registration; invalid roles and limits fail closed", t => {
  const dir = mkdtempSync(join(tmpdir(), "subagent-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(loadConfig(dir), undefined);
  function read(settings) {
    writeFileSync(join(dir, "subagents.json"), JSON.stringify(settings));
    return loadConfig(dir);
  }
  assert.deepEqual(read(config), config);
  for (const change of [{ maxConcurrency: 0 }, { timeoutMs: -1 }, { agents: {} }, { typo: true }]) {
    assert.throws(() => read({ ...config, ...change }), /subagents.json/);
  }
  for (const change of [{ tools: ["bash"] }, { model: "unknown" }, { thinking: "deep" }, { prompt: " " }]) {
    assert.throws(() => read({ ...config, agents: { scout: { ...config.agents.scout, ...change } } }), /scout/);
  }
});

// Exercise Pi's actual agent loop, replacing only the model and the host callbacks.
function harness(respond, overrides = {}) {
  let tool;
  const usage = [], requests = [], updates = [];
  registerAgents({
    registerTool: t => { tool = t; },
    registerCommand() {},
    appendUsage: record => usage.push(record),
  }, { ...config, ...overrides });
  const ctx = {
    cwd: process.cwd(),
    model: { provider: "test", id: "parent" },
    thinkingLevel: "medium",
    tools: [],
    modelRegistry: {
      find(provider, id) {
        const models = ["local/org/id", "local/org/other", "test/gpt-6.1-terra", "test/gpt-6.2-sol"];
        return models.includes(`${provider}/${id}`) ? { provider, id } : undefined;
      },
      streamSimple(model, { messages }, options) {
        const stream = createAssistantMessageEventStream();
        requests.push({ model, messages: [...messages], options });
        const finish = (content, stopReason) => {
          const message = {
            role: "assistant", provider: model.provider, model: model.id, content, stopReason,
            usage: { totalTokens: 42 }, timestamp: Date.now(),
          };
          if (stopReason === "aborted") stream.push({ type: "error", reason: stopReason, error: message });
          else stream.push({ type: "done", reason: stopReason, message });
        };
        respond(messages, options.signal).then(result => {
          if (typeof result === "string") finish([{ type: "text", text: result }], "stop");
          else finish([{ type: "toolCall", id: "call", ...result }], "toolUse");
        }, () => finish([], "aborted"));
        return stream;
      },
    },
  };
  const run = (args, signal) => tool.execute("id", args, signal, update => updates.push(update), ctx);
  return { ctx, run, requests, updates, usage, parameters: tool.parameters };
}

const job = { agent: "scout", task: "Find the package name" };

test("a fresh read-only child returns just the final report and records each turn once", async () => {
  const { run, requests, updates, usage } = harness(async messages => messages.at(-1).role === "user"
    ? { name: "read", arguments: { path: "package.json" } } : "found it");
  const result = await run(job);
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /found it/);
  assert.doesNotMatch(JSON.stringify(result), /devDependencies/);
  assert.equal(requests.length, 2);
  const system = getCurrentSystemMessage(requests[0].messages);
  assert.match(system.content, /Map callers/);
  assert.deepEqual(system.toolsAdded.map(t => t.name).sort(), ["find", "grep", "ls", "read"]);
  assert.equal(requests[0].model.id, "parent");
  assert.equal(requests[0].options.reasoning, "medium");
  assert.match(requests[1].messages.at(-1).content[0].text, /devDependencies/);
  assert.ok(updates.some(u => u.details.runs[0].status === "read"));
  assert.equal(usage.length, 2);
  assert.equal(result.details.runs[0].tokens, 84);
});

test("web role uses only the configured parent tool and exact provider/model", async () => {
  const { run, requests, ctx } = harness(async messages => messages.at(-1).role === "user"
    ? { name: "web_search", arguments: { query: "pi" } } : "done");
  ctx.tools = ["web_search", "bash", "subagent"].map(name => ({ name, parameters: { type: "object" } }));
  const calls = [];
  ctx.executeTool = async (name, args) => {
    calls.push([name, args]);
    return { result: { content: [{ type: "text", text: "hit" }] }, isError: false };
  };
  const result = await run({ agent: "docs", task: "Research pi" });
  assert.equal(result.isError, false);
  assert.deepEqual(requests[0].model, { provider: "local", id: "org/id" });
  assert.equal(requests[0].options.reasoning, "low");
  assert.deepEqual(getCurrentSystemMessage(requests[0].messages).toolsAdded.map(t => t.name), ["web_search"]);
  assert.deepEqual(calls, [["web_search", { query: "pi" }]]);
});

test("a one-off model does not change the role, provider or subsequent jobs", async () => {
  const { run, requests, usage, parameters } = harness(async () => "done");
  const override = { ...job, model: "GPT 6.1 Terra" };
  assert.ok(Value.Check(parameters, job));
  assert.ok(Value.Check(parameters, override));
  assert.ok(Value.Check(parameters, { tasks: [job, override] }));
  assert.ok(!Value.Check(parameters, { ...job, model: " " }));
  const result = await run(override);
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /test\/gpt-6\.1-terra/);
  assert.equal(requests[0].options.reasoning, "medium");
  assert.equal(usage[0].model, "gpt-6.1-terra");
  await run(job);
  assert.equal(requests[1].model.id, "parent");
  for (const model of ["unknown", "local/org/id"]) {
    const rejected = await run({ ...job, model });
    assert.equal(rejected.isError, true);
    assert.match(rejected.content[0].text, /Unknown model/);
  }
  assert.equal(requests.length, 2);
});

test("parallel jobs can override a pinned model independently, including namespaced IDs", async () => {
  const { run, requests } = harness(async () => "done", {
    agents: { scout: { ...config.agents.scout, model: "local/org/id" } },
  });
  const result = await run({ tasks: [job, { ...job, model: "local/org/other" }, { ...job, model: "org/other" }] });
  assert.equal(result.isError, false);
  assert.deepEqual(result.details.runs.map(r => r.model), ["local/org/id", "local/org/other", "local/org/other"]);
  await assert.rejects(run({ model: "local/org/other", tasks: [job] }), /each job/);
  assert.equal(requests.length, 3);
});

test("parallel calls share capacity and preserve task order, errors and report limits", async () => {
  let active = 0, peak = 0;
  const { run } = harness(async messages => {
    peak = Math.max(peak, ++active);
    const task = messages.at(-1).content[0].text;
    await delay(task === "slow" ? 20 : 2);
    active--;
    return task;
  }, { maxReportChars: 40 });
  const [batch, sibling] = await Promise.all([
    run({ tasks: ["slow", "fast", "x".repeat(60)].map(task => ({ ...job, task })).concat({ agent: "docs", task: "a" }) }),
    run(job),
  ]);
  assert.equal(peak, 2);
  assert.equal(sibling.isError, false);
  assert.equal(batch.isError, true);
  assert.match(batch.content[0].text, /slow.*fast.*x{40}\n\[Report truncated\].*web_search unavailable/s);
  await assert.rejects(run({ ...job, tasks: [job] }), /either/);
});

test("timeouts and cancellation abort active children and remove queued work", async () => {
  const wait = async (_, signal) => delay(500, "late", { signal });
  const { run, requests } = harness(wait, { maxConcurrency: 1, timeoutMs: 25 });
  const parent = new AbortController();
  const pending = run({ tasks: [job, job] }, parent.signal);
  await delay(5);
  parent.abort();
  const result = await pending;
  assert.deepEqual(result.details.runs.map(r => r.status), ["cancelled", "cancelled"]);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].options.signal.aborted);
  const timed = await run(job);
  assert.equal(timed.isError, true);
  assert.match(timed.content[0].text, /Timed out/);
  assert.ok(requests[1].options.signal.aborted);
});

test("tool-only responses stop at the turn limit without leaking raw output", async () => {
  const { run, requests } = harness(async () => ({ name: "read", arguments: { path: "package.json" } }), { maxTurns: 1 });
  const result = await run(job);
  assert.equal(requests.length, 1);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /No report/);
});
