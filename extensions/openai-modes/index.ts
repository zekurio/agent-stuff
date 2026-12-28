import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Choice, type Choices, type Mode, type Model, receipt, requirement, route, supports } from "./modes.ts";

const key = (model: Model) => `${model.provider}/${model.id}`;
const title = { fast: "Fast", daybreak: "Daybreak" };

export default function openaiModes(pi: ExtensionAPI) {
  // Keep the choices local to a model and a live session. A new session
  // should never inherit a paid tier or a security setting by accident.
  const choices = new Map<string, Choices>();

  function status(ctx: ExtensionContext, model = ctx.model, last?: string) {
    if (!ctx.hasUI) return;
    const selected = model && choices.get(key(model));
    const labels = [];
    if (selected?.fast === "on") labels.push("Fast");
    if (selected?.fast === "off") labels.push("standard speed");
    if (selected?.daybreak === "on") labels.push("Daybreak");
    if (selected?.daybreak === "off") labels.push("standard safeguards");
    const request = labels.length ? "Requesting " + labels.join(" · ") : undefined;
    ctx.ui.setStatus("openai-modes", last ? `${request} · Last served ${last}` : request);
  }

  pi.on("session_start", (_event, ctx) => {
    choices.clear();
    status(ctx);
  });
  pi.on("model_select", (event, ctx) => status(ctx, event.model));
  pi.on("before_provider_request", (event, ctx) => {
    const model = ctx.model;
    const selected = model && choices.get(key(model));
    if (model && selected) return route(event.payload, model, selected);
  });
  pi.on("provider_stream_event", (event, ctx) => {
    const model = ctx.model;
    if (!model || event.provider !== model.provider || event.model !== model.id || !choices.has(key(model))) return;
    const last = receipt(event.data);
    if (last) status(ctx, model, last);
  });

  async function pickModel(mode: Mode, ctx: ExtensionContext) {
    const available = ctx.scopedModels.length
      ? ctx.scopedModels.map(({ model }) => model)
      : ctx.modelRegistry.getAvailable();
    const rows = new Map<string, typeof available[number]>();
    for (const model of available) {
      if (!supports(model, mode)) continue;
      const tags = [supports(model, "fast") && "Fast", supports(model, "daybreak") && "Daybreak " + requirement(model.id)];
      rows.set(`${key(model)}  ·  ${tags.filter(Boolean).join("  ·  ")}`, model);
    }
    if (!rows.size) {
      ctx.ui.notify(`No compatible ${title[mode]} models in the current selection. Check /login and /scoped-models.`, "warning");
      return;
    }
    const label = await ctx.ui.select(`${title[mode]} models · account access unverified`, [...rows.keys()]);
    const model = label && rows.get(label);
    if (!model) return;
    if (!(await pi.setModel(model))) {
      ctx.ui.notify(`Could not select ${key(model)}. Check /login.`, "error");
      return;
    }
    return model;
  }

  for (const mode of ["fast", "daybreak"] as const) {
    pi.registerCommand(mode, {
      description: `${title[mode]} for this model and session (on, off, auto, models)`,
      handler: async (args, ctx) => {
        if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current response to finish.", "warning");
        let model = ctx.model;
        let action = args.trim().toLowerCase();
        while (!action || action === "models") {
          if (action === "models" || !model || !supports(model, mode)) {
            model = await pickModel(mode, ctx);
            if (!model) return;
          }
          const current = choices.get(key(model))?.[mode] ?? "auto";
          const hint = mode === "fast" ? "Fast may use more credits" : requirement(model.id);
          const options = new Map<string, Choice | "models">([
            ["Auto · provider default", "auto"],
            ["On · request " + title[mode], "on"],
            ["Off · use standard", "off"],
            ["Models…", "models"],
          ]);
          if (mode === "daybreak" && model.id.includes("-cyber")) options.delete("Off · use standard");
          const prompt = `${model.id} · ${title[mode]} ${current} · ${hint}`;
          const label = await ctx.ui.select(prompt, [...options.keys()]);
          const choice = label && options.get(label);
          if (!choice) return;
          action = choice;
        }
        if (!model || !supports(model, mode)) {
          ctx.ui.notify(`Use /${mode} models to choose a compatible OpenAI model.`, "warning");
          return;
        }
        if (action !== "on" && action !== "off" && action !== "auto") {
          ctx.ui.notify(`Usage: /${mode} [on|off|auto|models]`, "warning");
          return;
        }
        if (mode === "daybreak" && action === "off" && model.id.includes("-cyber")) {
          ctx.ui.notify("Dedicated Cyber models require Red. Choose a general-purpose model with /model.", "warning");
          return;
        }
        if (mode === "daybreak" && action === "on") {
          const hint = model.provider === "openai" && ctx.modelRegistry.isUsingOAuth(model)
            ? "ChatGPT sign-in does not guarantee Daybreak access. Individual Blue approval is for Codex."
            : "OpenAI checks approval for this workspace and model.";
          ctx.ui.notify(`${requirement(model.id)}. ${hint}`, "warning");
        }
        const selected = { ...choices.get(key(model)), [mode]: action };
        if (action === "auto") delete selected[mode];
        if (Object.keys(selected).length) choices.set(key(model), selected);
        else choices.delete(key(model));
        status(ctx, model);
        ctx.ui.notify(`${key(model)} · ${title[mode]} ${action}`, "info");
      },
    });
  }
}
