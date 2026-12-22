import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_BASE_URL,
  discoverModels,
  mapStrataModel,
  normalizeUrls,
  PLACEHOLDER_API_KEY,
  readConfig,
  type Fetch,
} from "./strata.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("readConfig defaults to localhost Strata with placeholder key", () => {
  const result = readConfig({});
  assert.equal(result.ok, true);
  assert.deepEqual(result.config, {
    baseUrl: DEFAULT_BASE_URL,
    healthUrl: "http://127.0.0.1:8080/health",
    apiKey: PLACEHOLDER_API_KEY,
    hasExplicitApiKey: false,
  });
});

test("readConfig prefers STRATA_BASE_URL over STRATA_URL and normalizes /v1", () => {
  const fromUrl = readConfig({
    STRATA_URL: "http://127.0.0.1:9000/",
    STRATA_API_KEY: "secret-key",
  });
  assert.equal(fromUrl.ok, true);
  assert.equal(fromUrl.config.baseUrl, "http://127.0.0.1:9000/v1");
  assert.equal(fromUrl.config.healthUrl, "http://127.0.0.1:9000/health");
  assert.equal(fromUrl.config.apiKey, "secret-key");
  assert.equal(fromUrl.config.hasExplicitApiKey, true);

  const fromBase = readConfig({
    STRATA_BASE_URL: "https://strata.local/proxy/v1/",
    STRATA_URL: "http://127.0.0.1:9000",
  });
  assert.equal(fromBase.ok, true);
  assert.equal(fromBase.config.baseUrl, "https://strata.local/proxy/v1");
  assert.equal(fromBase.config.healthUrl, "https://strata.local/proxy/health");
});

test("readConfig rejects non-http URLs", () => {
  const result = readConfig({ STRATA_BASE_URL: "ftp://127.0.0.1:8080/v1" });
  assert.equal(result.ok, false);
  assert.match(result.reason, /STRATA_BASE_URL/);
  assert.equal(normalizeUrls("not a url"), undefined);
});

test("discoverModels maps live Qwen4 payload with vision and effort levels", async () => {
  const requested: { url: string; auth: string | null }[] = [];
  const fetchImpl: Fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requested.push({ url, auth: headers.get("authorization") });
    if (url.endsWith("/v1/models")) {
      return jsonResponse({
        object: "list",
        data: [
          {
            id: "qwen4-35b-a3b-compact",
            object: "model",
            status: { value: "loaded" },
            max_model_len: 131072,
            limit: { context: 131072, output: 131064 },
            meta: { n_ctx: 131072 },
            architecture: {
              input_modalities: ["text", "image"],
              output_modalities: ["text"],
            },
          },
          {
            id: "unloaded-model",
            status: { value: "unloaded" },
          },
        ],
      });
    }
    if (url.endsWith("/health")) {
      return jsonResponse({
        status: "ok",
        model: "qwen4-35b-a3b-compact",
        family: "qwen4",
        images: true,
        max_context: 131072,
        loaded: true,
      });
    }
    return new Response("not found", { status: 404 });
  };

  const config = readConfig({});
  assert.equal(config.ok, true);
  const result = await discoverModels(config.config, { fetchImpl });

  assert.equal(result.reachable, true);
  assert.equal(result.defaultModelId, "qwen4-35b-a3b-compact");
  assert.equal(result.models.length, 1);

  const model = result.models[0]!;
  assert.equal(model.id, "qwen4-35b-a3b-compact");
  assert.equal(model.name, "Qwen4-35B-A3B (Strata, local)");
  assert.equal(model.contextWindow, 131072);
  assert.equal(model.maxTokens, 16384);
  assert.deepEqual(model.input, ["text", "image"]);
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.thinkingLevelMap, {
    off: "none",
    minimal: null,
    low: "low",
    medium: null,
    high: "high",
    xhigh: "xhigh",
  });
  assert.deepEqual(model.compat, {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: true,
    supportsUsageInStreaming: true,
    supportsStrictMode: false,
    maxTokensField: "max_tokens",
  });
  assert.equal(requested.every((entry) => entry.auth === null), true);
});

test("discoverModels sends Authorization header when STRATA_API_KEY is set", async () => {
  const authHeaders: (string | null)[] = [];
  const fetchImpl: Fetch = async (input, init) => {
    authHeaders.push(new Headers(init?.headers).get("authorization"));
    if (String(input).endsWith("/v1/models")) {
      return jsonResponse({ data: [{ id: "custom-model", context_length: 65536 }] });
    }
    return new Response("unavailable", { status: 503 });
  };

  const config = readConfig({ STRATA_API_KEY: "my-token" });
  assert.equal(config.ok, true);
  const result = await discoverModels(config.config, { fetchImpl });

  assert.equal(result.reachable, true);
  assert.equal(result.models.length, 1);
  assert.equal(result.models[0]!.name, "custom-model (Strata, local)");
  assert.equal(result.models[0]!.contextWindow, 65536);
  assert.equal(result.models[0]!.maxTokens, 8192);
  assert.deepEqual(authHeaders, ["Bearer my-token", "Bearer my-token"]);
});

test("discoverModels fails closed cleanly when Strata is stopped or errors", async () => {
  const config = readConfig({});
  assert.equal(config.ok, true);

  const networkError: Fetch = async () => {
    throw new TypeError("fetch failed: ECONNREFUSED");
  };
  const stopped = await discoverModels(config.config, { fetchImpl: networkError });
  assert.deepEqual(stopped, {
    models: [],
    defaultModelId: undefined,
    reachable: false,
  });

  const httpError: Fetch = async () => new Response("server error", { status: 503 });
  const failing = await discoverModels(config.config, { fetchImpl: httpError });
  assert.deepEqual(failing, {
    models: [],
    defaultModelId: undefined,
    reachable: false,
  });

  const malformed: Fetch = async () => new Response("not json", { status: 200 });
  const badJson = await discoverModels(config.config, { fetchImpl: malformed });
  assert.deepEqual(badJson, {
    models: [],
    defaultModelId: undefined,
    reachable: false,
  });
});

test("mapStrataModel configures family-specific reasoning and caps", () => {
  const inkling = mapStrataModel({ id: "inkling-2-mini", context_length: 32768 });
  assert.equal(inkling.reasoning, false);
  assert.equal(inkling.compat.supportsReasoningEffort, false);
  assert.equal(inkling.thinkingLevelMap, undefined);
  assert.equal(inkling.maxTokens, 4096);

  const hy4 = mapStrataModel({
    id: "hy4-flash",
    limit: { context: 65536, output: 2048 },
  });
  assert.equal(hy4.reasoning, true);
  assert.equal(hy4.maxTokens, 2048);
  assert.deepEqual(hy4.thinkingLevelMap, {
    off: "none",
    minimal: null,
    low: null,
    medium: null,
    high: "high",
    max: "max",
  });

  const ling = mapStrataModel({ id: "ling-3.2-air" }, { images: true });
  assert.equal(ling.reasoning, true);
  assert.deepEqual(ling.input, ["text", "image"]);
  assert.deepEqual(ling.thinkingLevelMap, {
    off: "none",
    minimal: null,
    low: null,
    medium: "medium",
    high: null,
  });
});
