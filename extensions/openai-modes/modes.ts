export interface Model {
  provider: string;
  api: string;
  id: string;
}

export type Choice = "on" | "off" | "auto";

const fast = new Set([
  "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-luna", "gpt-6-sol",
  "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra",
  "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex",
  "gpt-5.2", "gpt-5.1", "gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini",
]);

export function supports(model: Model): boolean {
  const responses = (model.provider === "openai" && model.api === "openai-responses")
    || (model.provider === "openai-codex" && model.api === "openai-codex-responses");
  return responses && fast.has(model.id);
}

export function route(payload: unknown, model: Model, choice?: Choice) {
  if (!choice || choice === "auto" || !supports(model)) return;
  if (!payload || typeof payload !== "object" || !("model" in payload) || payload.model !== model.id) return;
  return { ...payload, service_tier: choice === "on" ? "priority" : "default" };
}
