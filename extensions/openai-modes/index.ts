import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fastUsage, responseTier } from "./pricing.ts";
import { fastFooter } from "./footer.ts";
import { type Choice, type Model, route, supports } from "./modes.ts";

const key = (model: Model) => `${model.provider}/${model.id}`;

export default function openaiModes(pi: ExtensionAPI) {
  const choices = new Map<string, Choice>();
  let showingFast = false;
  let pending: { model: NonNullable<ExtensionContext["model"]>; tier?: string } | undefined;

  function refresh(ctx: ExtensionContext, model = ctx.model) {
    if (ctx.mode !== "tui") return;
    const enabled = !!model && choices.get(key(model)) === "on";
    if (enabled === showingFast) return;
    showingFast = enabled;
    ctx.ui.setFooter(enabled ? fastFooter(pi, ctx) : undefined);
  }

  pi.on("session_start", (_event, ctx) => {
    choices.clear();
    pending = undefined;
    refresh(ctx);
  });
  pi.on("model_select", (event, ctx) => refresh(ctx, event.model));
  pi.on("before_provider_request", (event, ctx) => {
    const model = ctx.model;
    const payload = model && route(event.payload, model, choices.get(key(model)));
    pending = model && payload?.service_tier === "priority" ? { model } : undefined;
    return payload;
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

  async function pickModel(ctx: ExtensionContext) {
    const available = ctx.scopedModels.length
      ? ctx.scopedModels.map(({ model }) => model)
      : ctx.modelRegistry.getAvailable();
    const rows = new Map<string, typeof available[number]>();
    for (const model of available) {
      if (supports(model)) rows.set(key(model), model);
    }
    if (!rows.size) {
      ctx.ui.notify("No compatible Fast models. Check /login and /scoped-models.", "warning");
      return;
    }
    const label = await ctx.ui.select("Fast models · account access unverified", [...rows.keys()]);
    const model = label && rows.get(label);
    if (!model) return;
    if (!(await pi.setModel(model))) {
      ctx.ui.notify(`Could not select ${key(model)}. Check /login.`, "error");
      return;
    }
    return model;
  }

  async function fast(args: string, ctx: ExtensionContext) {
    if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current response to finish.", "warning");
    let model = ctx.model;
    let action = args.trim().toLowerCase();
    while (!action || action === "models") {
      if (action === "models" || !model || !supports(model)) {
        model = await pickModel(ctx);
        if (!model) return;
      }
      const current = choices.get(key(model)) ?? "auto";
      const options = new Map<string, Choice | "models">([
        ["Auto · provider default", "auto"],
        ["On · request Fast", "on"],
        ["Off · use standard", "off"],
        ["Models…", "models"],
      ]);
      const prompt = `${model.id} · Fast ${current} · Fast may use more credits`;
      const label = await ctx.ui.select(prompt, [...options.keys()]);
      const choice = label && options.get(label);
      if (!choice) return;
      action = choice;
    }
    if (!model || !supports(model)) {
      ctx.ui.notify(`Use /fast models to choose a compatible OpenAI model.`, "warning");
      return;
    }
    if (action !== "on" && action !== "off" && action !== "auto") {
      ctx.ui.notify(`Usage: /fast [on|off|auto|models]`, "warning");
      return;
    }
    if (action === "auto") choices.delete(key(model));
    else choices.set(key(model), action);
    refresh(ctx, model);
  }

  pi.registerCommand("fast", {
    description: "Fast for this model and session (on, off, auto, models)",
    handler: fast,
  });
  pi.registerShortcut("ctrl+f", {
    description: "Open the Fast menu",
    handler: (ctx) => fast("", ctx),
  });
}
