import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import openaiFastModels from "../extensions/openai-fast-models/index.ts";

const base = "gpt-6.2-sol";
const fast = `${base}-fast`;
const ultra = `${base}-ultrafast`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-fast-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "models_cache.json"), JSON.stringify({
    fetched_at: new Date().toISOString(),
    models: [
      { slug: base, visibility: "list", service_tiers: [{ id: "priority" }, { id: "ultrafast" }] },
      { slug: "gpt-6-astra", visibility: "hide", service_tiers: [{ id: "ultrafast" }] },
      { slug: "gpt-6-sol", visibility: "list", service_tiers: [] },
    ],
  }));
  return dir;
}

test("Codex picker excludes hidden models and unlisted tiers, and selects through Pi", async t => {
  const dir = fixture(t);
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
  });
  const models = [base, "gpt-6-sol", "gpt-6-astra"].map(id => ({ id, provider: "openai-codex" }));
  let picker, chosen;
  openaiFastModels({
    on() {},
    registerVirtualModel(model) { if (model.provider === "openai-codex") models.push(model); },
    registerCommand(_, { handler }) { picker = handler; },
    async setModel(model) { chosen = model; return true; },
  });
  assert.ok(!models.some(m => m.id === "gpt-6-astra-ultrafast"));
  await picker("", {
    isIdle: () => true,
    modelRegistry: { getAvailable: () => models },
    ui: { select(_, rows) {
      assert.deepEqual(rows, ["gpt-6-sol", base, fast, ultra].map(id => `openai-codex/${id}`).sort());
      return `openai-codex/${fast}`;
    } },
  });
  assert.equal(chosen.id, fast);
});

test("Pi routes, resumes and switches tiers with live model overrides and offline responses", t => {
  const dir = fixture(t);
  const session = join(dir, "session.jsonl");

  const probe = join(dir, "probe.mjs");
  writeFileSync(probe, `import { writeFileSync } from 'node:fs';
  export default pi => {
    pi.on('before_provider_request', ({ payload }, ctx) => {
      const { id, contextWindow, maxTokens } = ctx.model;
      if (!ctx.modelRegistry.find('openai', payload.model).baseUrl.startsWith('http://127.0.0.1:')) process.exit(2);
      writeFileSync('request.json', JSON.stringify([id, contextWindow, maxTokens, payload.model, payload.service_tier, pi.getThinkingLevel()]));
    });
  }`);
  const mock = join(dir, "mock.mjs");
  writeFileSync(mock, `import { createServer } from 'node:http';
  import { writeFileSync } from 'node:fs';
  const server = createServer((req, res) => {
    req.resume();
    const response = { id: 'resp_test', status: 'completed', output: [],
      usage: { input_tokens: 1000, output_tokens: 100, total_tokens: 1100 },
      service_tier: process.env.MOCK_TIER || undefined };
    const events = ['response.created', 'response.completed'].map(type =>
      'event: ' + type + '\\ndata: ' + JSON.stringify({ type, response }) + '\\n\\n');
    res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/event-stream' });
    res.end(events.join(''));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  writeFileSync('models.json', JSON.stringify({ providers: { openai: {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    modelOverrides: { '${base}': { contextWindow: 123456, maxTokens: 12345 } },
  } } }));`);
  function run(id, expectedTier, reported = "", resume = false) {
    execFileSync(process.execPath, ["--import", mock,
      resolve("node_modules/@earendil-works/pi-coding-agent/dist/cli.js"),
      "--offline", "--no-extensions", "--no-skills", "--no-tools", "--session", session,
      "-e", resolve("extensions/openai-fast-models/index.ts"), "-e", probe,
      ...(resume ? [] : ["--model", `openai/${id}`, "--thinking", "high"]), "-p", "test",
    ], { cwd: dir, timeout: 15000, encoding: "utf8", env: {
      PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, PI_CODING_AGENT_DIR: dir,
      OPENAI_API_KEY: "mock", MOCK_TIER: reported,
    } });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "request.json"))), [id, 123456, 12345, base, expectedTier, "high"]);
    const entries = readFileSync(session, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const message = entries.findLast(e => e.message?.role === "assistant").message;
    assert.equal(message.model, base);
    assert.equal(message.thinkingLevel, "high");
    assert.equal(message.stopReason, "stop", message.errorMessage);
    assert.ok(message.usage.cost.total > 0);
    return message.usage.cost.total;
  }
  const normal = run(base, null);
  assert.equal(run(fast, "priority"), normal * 2);
  assert.equal(run(fast, "priority", "priority", true), normal * 2);
  assert.equal(run(fast, "priority", "default"), normal);
  const multiplier = Date.now() < Date.parse("2027-03-01T08:00:00Z") ? 3 : 6;
  assert.equal(run(ultra, "ultrafast"), normal * multiplier);
  assert.equal(run(base, null), normal);
});
