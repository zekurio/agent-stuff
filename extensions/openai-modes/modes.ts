export interface Model {
  provider: string;
  api: string;
  id: string;
}

export type Mode = "fast" | "daybreak";
export type Choice = "on" | "off" | "auto";
export type Choices = Partial<Record<Mode, Choice>>;

// https://developers.openai.com/api/docs/guides/daybreak
// Some general-purpose models require Red approval but still take the Blue value.
const blue = new Set(["gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-luna", "gpt-6-sol"]);
const blueWithRedApproval = new Set([
  "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra",
]);
const red = new Set(["gpt-5.5-cyber-preview", "gpt-5.6-cyber", "gpt-6-cyber", "gpt-6.2-cyber"]);
const fast = new Set([
  ...blue, ...blueWithRedApproval, "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex",
  "gpt-5.2", "gpt-5.1", "gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini",
]);

export function supports(model: Model, mode: Mode): boolean {
  const responses = (model.provider === "openai" && model.api === "openai-responses")
    || (model.provider === "openai-codex" && model.api === "openai-codex-responses");
  if (!responses) return false;
  if (mode === "fast") return fast.has(model.id);
  return blue.has(model.id) || blueWithRedApproval.has(model.id) || red.has(model.id);
}

export function requirement(id: string): string {
  if (id === "gpt-6.2-cyber") return "Red + model approval";
  if (red.has(id)) return "Red only";
  if (blueWithRedApproval.has(id)) return "Blue · requires Red workspace";
  return "Blue";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function route(payload: unknown, model: Model, choices: Choices) {
  if (!isRecord(payload) || payload.model !== model.id) return;
  const patch: Record<string, unknown> = {};
  if (choices.fast && choices.fast !== "auto" && supports(model, "fast")) {
    const tier = model.provider === "openai-codex" ? "priority" : "fast";
    patch.service_tier = choices.fast === "on" ? tier : "default";
  }
  if (choices.daybreak && choices.daybreak !== "auto" && supports(model, "daybreak")) {
    const program = red.has(model.id) ? "daybreak_red" : "daybreak_blue";
    patch.access_programs = {
      ...(isRecord(payload.access_programs) ? payload.access_programs : {}),
      cyber: choices.daybreak === "on" ? program : "standard",
    };
  }
  return Object.keys(patch).length ? { ...payload, ...patch } : undefined;
}

// Only the server can report the tier that actually handled a request.
export function receipt(data: unknown): string | undefined {
  if (!isRecord(data) || data.type !== "response.completed" || !isRecord(data.response)) return;
  const { service_tier: tier, access_programs: programs } = data.response;
  const labels = [];
  if (tier === "priority" || tier === "fast") labels.push("Fast");
  if (tier === "default") labels.push("standard speed");
  const cyber = isRecord(programs) ? programs.cyber : undefined;
  if (cyber === "daybreak_blue") labels.push("Daybreak Blue");
  if (cyber === "daybreak_red") labels.push("Daybreak Red");
  if (cyber === "standard" || programs === null) labels.push("standard safeguards");
  return labels.join(" · ") || undefined;
}
