import { calculateCost, type AnyModel, type Usage } from "@earendil-works/pi-ai";

export function responseTier(data: unknown) {
  if (!data || typeof data !== "object" || !("response" in data)) return;
  const { response } = data;
  if (response && typeof response === "object" && "service_tier" in response
    && typeof response.service_tier === "string") return response.service_tier;
}

// A payload rewrite bypasses Pi's request-side serviceTier option. Only fill in
// the premium when Pi still has the standard catalog estimate for this request.
export function fastUsage(model: AnyModel, usage: Usage, tier?: string): Usage | undefined {
  if (tier !== "priority" && tier !== "fast" && tier !== "ultrafast") return;
  if (usage.cost.totalFromProvider || !usage.cost.total) return;
  const cost = calculateCost(model, { ...usage, cost: { ...usage.cost } });
  if (cost.total !== usage.cost.total) return;

  // OpenAI API promotional Ultrafast pricing ends March 1, 2027, Pacific time.
  const promo = model.id.startsWith("gpt-6.2-") && Date.now() < Date.parse("2027-03-01T00:00:00-08:00");
  const multiplier = tier === "ultrafast" ? (promo ? 3 : 6) : (model.id === "gpt-5.5" ? 2.5 : 2);
  cost.input *= multiplier;
  cost.output *= multiplier;
  cost.cacheRead *= multiplier;
  cost.cacheWrite *= multiplier;
  cost.total = cost.input + cost.output + cost.cacheRead + cost.cacheWrite;
  return { ...usage, cost };
}
