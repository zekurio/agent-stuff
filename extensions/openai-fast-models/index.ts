import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { codexCatalog } from "./catalog.ts";
import { fastUsage, responseTier } from "./pricing.ts";

const fast = new Set([
  "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-luna", "gpt-6-sol",
  "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra",
  "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex",
  "gpt-5.2", "gpt-5.1", "gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini",
]);

const ultrafast = new Set(["gpt-6-astra", "gpt-6.1-sol", "gpt-6.2-astra", "gpt-6.2-sol"]);
type Model = NonNullable<ExtensionContext["model"]>;
type Tier = "priority" | "ultrafast";
type Alias = { base: Model; tier: Tier; id: string };
const key = (model: Model) => `${model.provider}/${model.id}`;

export default function openaiFastModels(pi: ExtensionAPI) {
  const catalog = codexCatalog();
  const aliases = new Map<string, Alias>();

  function register(alias: Alias, base: Model) {
    const { provider, api } = base;
    alias.base = base;
    pi.registerVirtualModel({
      provider,
      id: alias.id,
      name: `${base.name} ${alias.tier === "priority" ? "Fast" : "Ultrafast"}`,
      thinkingLevels: getSupportedThinkingLevels(base),
      contextWindow: base.contextWindow,
      maxTokens: base.maxTokens,
      input: base.input,
      route(request, ctx) {
        const model = ctx.modelRegistry.find(provider, base.id);
        if (!model || model.api !== api) throw new Error(`Unavailable model: ${key(base)}`);
        return { model, thinkingLevel: request.thinkingLevel };
      },
    });
  }

  // Register before startup so CLI selection and resumed sessions resolve.
  for (const provider of ["openai", "openai-codex"] as const) {
    const models = getBuiltinModels(provider);
    for (const base of models) {
      if (!fast.has(base.id)) continue;
      for (const tier of ["priority", "ultrafast"] as const) {
        if (tier === "ultrafast" && (!ultrafast.has(base.id) || !catalog.get(base.id)?.has(tier))) continue;
        const id = `${base.id}-${tier === "priority" ? "fast" : tier}`;
        if (models.some(model => model.id === id)) continue;
        const alias = { base, tier, id };
        aliases.set(`${provider}/${id}`, alias);
        register(alias, base);
      }
    }
  }

  function refresh(alias: Alias, ctx: ExtensionContext) {
    const { base } = alias;
    const live = ctx.modelRegistry.find(base.provider, base.id);
    if (!live || live.api !== base.api) return;
    if (live.name !== base.name || live.contextWindow !== base.contextWindow || live.maxTokens !== base.maxTokens
      || live.input.join() !== base.input.join()
      || getSupportedThinkingLevels(live).join() !== getSupportedThinkingLevels(base).join()) {
      register(alias, live);
    }
  }

  pi.on("session_start", (_, ctx) => {
    pending = undefined;
    for (const alias of aliases.values()) refresh(alias, ctx);
  });
  pi.on("model_select", ({ model }, ctx) => {
    const alias = aliases.get(key(model));
    if (alias) refresh(alias, ctx);
  });

  pi.registerCommand("openai-models", {
    description: "Choose an OpenAI model listed by the local Codex CLI",
    async handler(_, ctx) {
      if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current response to finish.", "warning");
      if (!catalog.size) return ctx.ui.notify("No recent Codex catalog. Open Codex, then /reload Pi.", "warning");
      const choices = new Map<string, Model>();
      for (const model of ctx.modelRegistry.getAvailable()) {
        if (model.provider !== "openai" && model.provider !== "openai-codex") continue;
        const alias = aliases.get(key(model));
        const tiers = catalog.get(alias?.base.id ?? model.id);
        if (tiers && (!alias || tiers.has(alias.tier))) choices.set(key(model), model);
      }
      if (!choices.size) return ctx.ui.notify("No matching OpenAI models. Check /login.", "warning");
      const selected = await ctx.ui.select("Codex cache · Pi account may differ", [...choices.keys()].sort());
      const model = selected && choices.get(selected);
      if (model && !(await pi.setModel(model))) ctx.ui.notify(`Could not select ${selected}.`, "error");
    },
  });

  // Pi keeps the virtual selection in ctx.model but sends the physical ID.
  let pending: { model: Model; tier: string } | undefined;
  pi.on("before_provider_request", ({ payload }, ctx) => {
    pending = undefined;
    if (!ctx.model) return;
    const alias = aliases.get(key(ctx.model));
    if (!alias || !payload || typeof payload !== "object" || !("model" in payload) || payload.model !== alias.base.id) return;
    const model = ctx.modelRegistry.find(ctx.model.provider, alias.base.id);
    if (!model) return;
    pending = { model, tier: alias.tier };
    return { ...payload, service_tier: alias.tier };
  });
  pi.on("provider_stream_event", (event) => {
    if (!pending || event.provider !== pending.model.provider || event.model !== pending.model.id) return;
    const tier = responseTier(event.data);
    if (tier) pending.tier = tier;
  });
  pi.on("message_end", ({ message }) => {
    if (!pending || message.role !== "assistant") return;
    const { model, tier } = pending;
    pending = undefined;
    if (message.provider !== model.provider || message.model !== model.id || message.api !== model.api) return;
    const usage = fastUsage(model, message.usage, tier);
    if (usage) return { message: { ...message, usage } };
  });
}
