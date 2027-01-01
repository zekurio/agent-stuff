import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// A local hint, not proof that Pi is signed in to the same account.
export function codexCatalog() {
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  const catalog = new Map<string, Set<string>>();
  try {
    const cache = JSON.parse(readFileSync(join(home, "models_cache.json"), "utf8"));
    const age = Date.now() - Date.parse(cache.fetched_at);
    if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) return catalog;
    for (const model of cache.models) {
      if (model.visibility !== "list" || typeof model.slug !== "string") continue;
      const tiers = new Set<string>();
      for (const tier of model.service_tiers ?? []) tiers.add(tier.id);
      for (const speed of model.additional_speed_tiers ?? []) tiers.add(speed === "fast" ? "priority" : speed);
      catalog.set(model.slug, tiers);
    }
  } catch {
    catalog.clear(); // Codex is optional and may be rewriting its cache.
  }
  return catalog;
}
