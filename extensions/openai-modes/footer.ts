import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

function tokens(n: number) {
  if (n < 1000) return String(n);
  const unit = n < 1_000_000 ? 1000 : 1_000_000;
  return (n / unit).toFixed(n < 10 * unit ? 1 : 0) + (unit === 1000 ? "k" : "M");
}

function totals(ctx: ExtensionContext) {
  let input = 0, output = 0, read = 0, write = 0, cost = 0;
  let hitRate: number | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    const item = entry.type === "message" ? entry.message : entry;
    if (!("usage" in item) || !item.usage) continue;
    const usage = item.usage;
    input += usage.input;
    output += usage.output;
    read += usage.cacheRead;
    write += usage.cacheWrite;
    cost += usage.cost.total;
    if ("role" in item && item.role === "assistant") {
      const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      hitRate = prompt ? 100 * usage.cacheRead / prompt : undefined;
    }
  }
  const traffic = [];
  if (input) traffic.push(`↑${tokens(input)}`);
  if (output) traffic.push(`↓${tokens(output)}`);
  if (read) traffic.push(`R${tokens(read)}`);
  if (write) traffic.push(`W${tokens(write)}`);
  if ((read || write) && hitRate !== undefined) traffic.push(`CH${hitRate.toFixed(1)}%`);
  return { traffic, cost };
}

type FooterFactory = NonNullable<Parameters<ExtensionContext["ui"]["setFooter"]>[0]>;

export function fastFooter(pi: ExtensionAPI, ctx: ExtensionContext): FooterFactory {
  return (tui, theme, data) => {
    const manager = ctx.sessionManager;
    let lastLeaf: string | null | undefined;
    let stats: ReturnType<typeof totals> | undefined;
    return {
      dispose: data.onBranchChange(() => tui.requestRender()),
      invalidate() {},
      render(width) {
        const leaf = manager.getLeafId();
        if (!stats || leaf !== lastLeaf) {
          stats = totals(ctx);
          lastLeaf = leaf;
        }
        const home = process.env.HOME;
        const cwd = manager.getCwd();
        const path = home && (cwd === home || cwd.startsWith(home + "/")) ? "~" + cwd.slice(home.length) : cwd;
        const branch = data.getGitBranch();
        const name = pi.getSessionName();
        const title = path + (branch ? ` (${branch})` : "") + (name ? ` • ${name}` : "");
        const model = ctx.model;
        const parts = [...stats.traffic];
        const sub = model && ctx.modelRegistry.isUsingOAuth(model);
        if (stats.cost || sub) parts.push(`$${stats.cost.toFixed(3)}`);
        if (sub) parts.push("(sub)");
        const context = ctx.getContextUsage();
        const percent = context?.percent;
        const usage = `${percent == null ? "?" : percent.toFixed(1) + "%"}/${tokens(context?.contextWindow ?? model?.contextWindow ?? 0)}`;
        parts.push(percent && percent > 70 ? theme.fg(percent > 90 ? "error" : "warning", usage) : usage);
        if (pi.getSettings().compaction?.enabled !== false) parts.push("(auto)");
        const level = pi.getThinkingLevel();
        let right = `${model?.id} \uf0e7`; // Nerd Fonts: nf-fa-bolt
        if (model?.reasoning) right += ` • ${level === "off" ? "thinking off" : level}`;
        const provider = `(${model?.provider}) `;
        const left = parts.join(" ");
        if (data.getAvailableProviderCount() > 1 && visibleWidth(left + provider + right) + 2 <= width) right = provider + right;
        right = truncateToWidth(right, width, "");
        const space = width - visibleWidth(right);
        const shown = space > 2 ? truncateToWidth(left, space - 2, "…") : "";
        const lines = [theme.fg("dim", truncateToWidth(title, width)),
          theme.fg("dim", shown + " ".repeat(space - visibleWidth(shown)) + right)];
        const statuses = [...data.getExtensionStatuses().values()].join(" ").replace(/\s+/g, " ");
        if (statuses) lines.push(truncateToWidth(statuses, width));
        return lines;
      },
    };
  };
}
