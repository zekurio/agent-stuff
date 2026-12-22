/**
 * Client and model mapping for a local Strata inference server.
 *
 * Keeps runtime dependencies at zero (plain fetch) so Pi loads the extension
 * directly from the Nix store and unit tests run with `node --test` without
 * node_modules.
 */

export const PROVIDER_ID = "strata";
export const PROVIDER_NAME = "Strata (local)";
export const DEFAULT_BASE_URL = "http://127.0.0.1:8080/v1";
export const PLACEHOLDER_API_KEY = "strata-local";
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 1_500;
export const DEFAULT_CONTEXT_WINDOW = 32_768;
export const MIN_OUTPUT_CAP = 4_096;

export interface StrataConfig {
  /** OpenAI-compatible base URL, always ending in `/v1`. */
  baseUrl: string;
  /** Server health endpoint derived from `baseUrl`. */
  healthUrl: string;
  /** Real key from STRATA_API_KEY, or the local placeholder. */
  apiKey: string;
  /** True only when STRATA_API_KEY was set explicitly. */
  hasExplicitApiKey: boolean;
}

export type ConfigResult =
  | { ok: true; config: StrataConfig }
  | { ok: false; reason: string };

export function readConfig(
  env: Record<string, string | undefined>,
): ConfigResult {
  const rawBaseUrl = env.STRATA_BASE_URL?.trim();
  const rawUrl = env.STRATA_URL?.trim();
  const sourceName = rawBaseUrl ? "STRATA_BASE_URL" : "STRATA_URL";
  const candidate = rawBaseUrl || rawUrl || DEFAULT_BASE_URL;

  const urls = normalizeUrls(candidate);
  if (!urls) {
    return {
      ok: false,
      reason: `${sourceName} must be an http(s) URL, got "${candidate}"`,
    };
  }

  const explicitKey = env.STRATA_API_KEY?.trim() || undefined;
  return {
    ok: true,
    config: {
      baseUrl: urls.baseUrl,
      healthUrl: urls.healthUrl,
      apiKey: explicitKey ?? PLACEHOLDER_API_KEY,
      hasExplicitApiKey: explicitKey !== undefined,
    },
  };
}

export function normalizeUrls(
  rawUrl: string,
): { baseUrl: string; healthUrl: string } | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  const hasV1Suffix = /(?:^|\/)v1$/i.test(normalizedPath);
  const rootPath = hasV1Suffix
    ? normalizedPath.replace(/\/v1$/i, "")
    : normalizedPath;
  const apiPath = hasV1Suffix ? normalizedPath : `${rootPath}/v1`;

  const origin = parsed.origin;
  return {
    baseUrl: `${origin}${apiPath}`,
    healthUrl: `${origin}${rootPath}/health`,
  };
}

export interface StrataHealth {
  status?: string;
  model?: string;
  family?: string;
  images?: boolean;
  max_context?: number;
  loaded?: boolean;
}

export interface StrataModelEntry {
  id?: unknown;
  status?: { value?: unknown };
  max_model_len?: unknown;
  context_length?: unknown;
  max_context_length?: unknown;
  limit?: { context?: unknown; output?: unknown };
  meta?: {
    n_ctx?: unknown;
    llamaswap?: { max_output_tokens?: unknown };
  };
  architecture?: {
    input_modalities?: unknown;
    output_modalities?: unknown;
  };
}

export type ThinkingLevelKey =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type StrataThinkingLevelMap = Partial<
  Record<ThinkingLevelKey, string | null>
>;

export interface StrataCompat {
  supportsStore: false;
  supportsDeveloperRole: false;
  supportsReasoningEffort: boolean;
  supportsUsageInStreaming: true;
  supportsStrictMode: false;
  maxTokensField: "max_tokens";
}

export interface StrataChatModel {
  type: "chat";
  id: string;
  name: string;
  api: "openai-completions";
  reasoning: boolean;
  thinkingLevelMap?: StrataThinkingLevelMap;
  input: ("text" | "image")[];
  cost: { input: 0; output: 0; cacheRead: 0; cacheWrite: 0 };
  contextWindow: number;
  maxTokens: number;
  compat: StrataCompat;
}

export interface DiscoveryResult {
  models: StrataChatModel[];
  defaultModelId: string | undefined;
  reachable: boolean;
}

export type Fetch = typeof fetch;

export interface DiscoverOptions {
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: Fetch | undefined;
}

/**
 * Discovers currently loaded Strata models from `/v1/models` (and `/health`
 * when available). Fails closed to an empty model list if Strata is stopped,
 * unreachable, times out, or returns invalid data.
 */
export async function discoverModels(
  config: StrataConfig,
  options: DiscoverOptions = {},
): Promise<DiscoveryResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (config.hasExplicitApiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const signal = combineSignal(options.signal, timeoutMs);
  const [modelsPayload, healthPayload] = await Promise.all([
    fetchJson(`${config.baseUrl}/models`, headers, signal, fetchImpl),
    fetchJson(config.healthUrl, headers, signal, fetchImpl),
  ]);

  if (!isRecord(modelsPayload) || !Array.isArray(modelsPayload.data)) {
    return { models: [], defaultModelId: undefined, reachable: false };
  }

  const health = parseHealth(healthPayload);
  const rawEntries = modelsPayload.data.filter(isRecord) as StrataModelEntry[];
  const seen = new Set<string>();
  const loadedEntries: StrataModelEntry[] = [];

  for (const entry of rawEntries) {
    if (typeof entry.id !== "string") continue;
    const id = entry.id.trim();
    if (!id || seen.has(id)) continue;
    if (!isLoadedEntry(entry)) continue;
    seen.add(id);
    loadedEntries.push({ ...entry, id });
  }

  if (loadedEntries.length === 0) {
    return { models: [], defaultModelId: undefined, reachable: true };
  }

  const singleModel = loadedEntries.length === 1;
  const models = loadedEntries.map((entry) => {
    const id = entry.id as string;
    const matchedHealth =
      health && (health.model === id || (!health.model && singleModel) || singleModel)
        ? health
        : undefined;
    return mapStrataModel(entry, matchedHealth);
  });

  const defaultModelId =
    health?.model && models.some((model) => model.id === health.model)
      ? health.model
      : models[0]?.id;

  return { models, defaultModelId, reachable: true };
}

export function mapStrataModel(
  entry: StrataModelEntry,
  health?: StrataHealth,
): StrataChatModel {
  const id = String(entry.id).trim();
  const family = detectFamily(id, health?.family);
  const contextWindow = resolveContextWindow(entry, health);
  const maxTokens = resolveMaxTokens(entry, contextWindow);
  const input = resolveInputModalities(entry, health);
  const thinking = resolveThinking(family);

  return {
    type: "chat",
    id,
    name: displayName(id, family),
    api: "openai-completions",
    reasoning: thinking.reasoning,
    ...(thinking.thinkingLevelMap
      ? { thinkingLevelMap: thinking.thinkingLevelMap }
      : {}),
    input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens,
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: thinking.supportsReasoningEffort,
      supportsUsageInStreaming: true,
      supportsStrictMode: false,
      maxTokensField: "max_tokens",
    },
  };
}

type StrataFamily =
  | "hy4"
  | "inkling"
  | "qwen4"
  | "ling32"
  | "nemochonk"
  | "glimmer"
  | "qwen36"
  | "ornith"
  | "qwen38"
  | "unknown";

function detectFamily(id: string, healthFamily?: string): StrataFamily {
  const f = healthFamily?.trim().toLowerCase() ?? "";
  const m = id.toLowerCase();

  if (f === "hy4" || m.startsWith("hy4-flash")) return "hy4";
  if (f === "inkling" || m.startsWith("inkling-2-mini")) return "inkling";
  if (f === "qwen4" || m.startsWith("qwen4")) return "qwen4";
  if (f === "ling32" || f === "ling-3.2" || m.startsWith("ling-3.2") || m.startsWith("ling32")) {
    return "ling32";
  }
  if (f === "nemochonk" || m.startsWith("nemochonk")) return "nemochonk";
  if (f === "glimmer" || m.startsWith("muse-glimmer") || m.startsWith("glimmer")) {
    return "glimmer";
  }
  if (f === "qwen36" || f === "qwen3.6" || m.startsWith("qwen3.6") || m.startsWith("qwen36")) {
    return "qwen36";
  }
  if (f === "ornith" || m.startsWith("ornith-1.5")) return "ornith";
  if (f === "qwen38" || f === "qwen3.8" || m.startsWith("qwen3.8") || m.startsWith("qwen38")) {
    return "qwen38";
  }
  return "unknown";
}

function displayName(id: string, family: StrataFamily): string {
  switch (family) {
    case "hy4":
      return "Tencent Hy4-Flash (Strata, local)";
    case "inkling":
      return "Inkling-2-Mini (Strata, local)";
    case "qwen4":
      return "Qwen4-35B-A3B (Strata, local)";
    case "ling32":
      return "Ling-3.2-Air (Strata, local)";
    case "nemochonk":
      return "NemoChonk-Nano-95B-A7B (Strata, local)";
    case "glimmer":
      return "Meta Muse-Glimmer 1.5 30B (Strata, local)";
    case "qwen36":
      return "Qwen3.6-35B-A3B (Strata, local)";
    case "ornith":
      return "Ornith-1.5-35B-A3B (Strata, local)";
    case "qwen38":
      return "Qwen3.8-Flash-Next (Strata, local)";
    case "unknown":
      return `${id} (Strata, local)`;
  }
}

function resolveThinking(family: StrataFamily): {
  reasoning: boolean;
  supportsReasoningEffort: boolean;
  thinkingLevelMap?: StrataThinkingLevelMap;
} {
  switch (family) {
    case "inkling":
      return { reasoning: false, supportsReasoningEffort: false };
    case "qwen4":
      // Qwen4 supports off/low/high/xhigh; Strata maps "none" to off.
      return {
        reasoning: true,
        supportsReasoningEffort: true,
        thinkingLevelMap: {
          off: "none",
          minimal: null,
          low: "low",
          medium: null,
          high: "high",
          xhigh: "xhigh",
        },
      };
    case "hy4":
      return {
        reasoning: true,
        supportsReasoningEffort: true,
        thinkingLevelMap: {
          off: "none",
          minimal: null,
          low: null,
          medium: null,
          high: "high",
          max: "max",
        },
      };
    case "nemochonk":
      return {
        reasoning: true,
        supportsReasoningEffort: true,
        thinkingLevelMap: {
          off: "none",
          minimal: null,
          low: "low",
          medium: null,
          high: "high",
          max: "max",
        },
      };
    case "ling32":
      // Ling-3.2-Air has binary off/on thinking.
      return {
        reasoning: true,
        supportsReasoningEffort: true,
        thinkingLevelMap: {
          off: "none",
          minimal: null,
          low: null,
          medium: "medium",
          high: null,
        },
      };
    default:
      return {
        reasoning: true,
        supportsReasoningEffort: true,
        thinkingLevelMap: { off: "none" },
      };
  }
}

function resolveContextWindow(
  entry: StrataModelEntry,
  health?: StrataHealth,
): number {
  const candidates = [
    entry.meta?.n_ctx,
    entry.limit?.context,
    entry.context_length,
    entry.max_context_length,
    entry.max_model_len,
    health?.max_context,
  ];
  for (const value of candidates) {
    const parsed = positiveInt(value);
    if (parsed !== undefined) return parsed;
  }
  return DEFAULT_CONTEXT_WINDOW;
}

function resolveMaxTokens(
  entry: StrataModelEntry,
  contextWindow: number,
): number {
  // Matches Strata's tested Pi output cap: 4,096 at 32K, scaling as 1/8 of the
  // window (16,384 at 128K) so a single reply or compaction summary fits
  // comfortably without asking for the whole window.
  const target = Math.min(
    contextWindow,
    Math.max(MIN_OUTPUT_CAP, Math.floor(contextWindow / 8)),
  );
  const reported =
    positiveInt(entry.limit?.output) ??
    positiveInt(entry.meta?.llamaswap?.max_output_tokens);
  if (reported !== undefined && reported < target) {
    return reported;
  }
  return target;
}

function resolveInputModalities(
  entry: StrataModelEntry,
  health?: StrataHealth,
): ("text" | "image")[] {
  const modalities = entry.architecture?.input_modalities;
  if (Array.isArray(modalities)) {
    const hasImage = modalities.some(
      (item) => typeof item === "string" && item.toLowerCase() === "image",
    );
    return hasImage ? ["text", "image"] : ["text"];
  }
  return health?.images === true ? ["text", "image"] : ["text"];
}

function isLoadedEntry(entry: StrataModelEntry): boolean {
  const status = entry.status?.value;
  if (typeof status !== "string") return true;
  const normalized = status.trim().toLowerCase();
  return normalized !== "unloaded" && normalized !== "failed";
}

function parseHealth(payload: unknown): StrataHealth | undefined {
  if (!isRecord(payload)) return undefined;
  const health: StrataHealth = {};
  if (typeof payload.status === "string") health.status = payload.status;
  if (typeof payload.model === "string" && payload.model.trim()) {
    health.model = payload.model.trim();
  }
  if (typeof payload.family === "string" && payload.family.trim()) {
    health.family = payload.family.trim();
  }
  if (typeof payload.images === "boolean") health.images = payload.images;
  const maxContext = positiveInt(payload.max_context);
  if (maxContext !== undefined) health.max_context = maxContext;
  if (typeof payload.loaded === "boolean") health.loaded = payload.loaded;
  return health;
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const floored = Math.floor(value);
  return floored > 0 ? floored : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function combineSignal(
  external: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

async function fetchJson(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  fetchImpl: Fetch,
): Promise<unknown> {
  try {
    const response = await fetchImpl(url, { method: "GET", headers, signal });
    if (!response.ok) return undefined;
    return await response.json();
  } catch {
    return undefined;
  }
}
