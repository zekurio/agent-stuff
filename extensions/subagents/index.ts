import { getAgentDir, truncateHead, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { loadConfig, type Config } from "./config.ts";
import { createPool, runAgent, type Progress } from "./runner.ts";

export default function subagents(pi: ExtensionAPI) {
  const config = loadConfig(getAgentDir());
  if (config) registerAgents(pi, config);
}

function summary(runs: Progress[]) {
  return runs.map((run, index) => {
    const usage = run.turns ? ` · ${run.turns} turn${run.turns === 1 ? "" : "s"} · ${run.tokens} tokens` : "";
    return `#${index + 1} ${run.agent} · ${run.status}${usage}${run.model ? ` · ${run.model}` : ""}`;
  }).join("\n");
}

export function registerAgents(pi: ExtensionAPI, config: Config) {
  const roles = Object.entries(config.agents);
  const schedule = createPool(config.maxConcurrency);
  const agent = Type.String({ enum: Object.keys(config.agents) });
  const task = Type.String({ pattern: "\\S", description: "Self-contained task, including relevant paths or diff" });
  const parameters = Type.Object({
    agent: Type.Optional(agent),
    task: Type.Optional(task),
    tasks: Type.Optional(Type.Array(Type.Object({ agent, task }), { minItems: 1, maxItems: 8 })),
  }, { additionalProperties: false });

  pi.registerCommand("agents", {
    description: "Show configured subagents, models, tools and limits",
    async handler(_args, ctx) {
      ctx.ui.notify([
        ...roles.map(([name, role]) =>
          `${name}: ${role.description}\n  ${role.model ?? "inherit"} · ${role.thinking ?? "inherit"} · ${role.tools.join(", ") || "no tools"}`,
        ),
        `Up to ${config.maxConcurrency} concurrent, ${config.maxTurns} turns and ${config.timeoutMs / 1000}s per task.`,
      ].join("\n"), "info");
    },
  });

  pi.registerTool<typeof parameters, { runs: Progress[] }>({
    name: "subagent",
    label: "Subagent",
    exposure: "model-only",
    description: [
      "Delegate read-only work in fresh contexts. Supply agent + task, or tasks for independent jobs in parallel.",
      "Children cannot see this conversation or run shell commands. Include all needed context.",
      `Reports are capped at ${config.maxReportChars} characters each and 50 KiB / 2000 lines combined.`,
      ...roles.map(([name, role]) => `${name}: ${role.description}`),
    ].join("\n"),
    promptSnippet: "Delegate independent read-only tasks to specialized agents",
    parameters,
    async execute(_id, args, signal, onUpdate, ctx) {
      const { agent, task, tasks } = args;
      const jobs = tasks ?? (agent && task ? [{ agent, task }] : []);
      if (!jobs.length || (tasks && (agent !== undefined || task !== undefined))) {
        throw new Error("Supply either agent and task or a non-empty tasks array.");
      }
      const runs: Progress[] = jobs.map(({ agent }) => ({ agent, status: "queued", turns: 0, tokens: 0 }));
      const update = () => onUpdate?.({
        content: [{ type: "text", text: summary(runs) }],
        details: { runs: runs.map(run => ({ ...run })) },
      });
      update();
      const reports = await Promise.all(jobs.map(async ({ agent, task }, index) => {
        const run = runs[index]!;
        let report: string;
        try {
          report = await schedule(signal, () =>
            runAgent({ pi, ctx, config, task, signal, progress: run, update }),
          );
          run.status = "done";
        } catch (error) {
          run.status = signal?.aborted ? "cancelled" : "failed";
          report = error instanceof Error ? error.message : String(error);
        }
        update();
        if (report.length > config.maxReportChars) {
          report = `${report.slice(0, config.maxReportChars)}\n[Report truncated]`;
        }
        return `#${index + 1} ${agent} (${run.status})\n${report}`;
      }));
      const output = truncateHead(reports.join("\n\n"), { maxBytes: 50 * 1024 - 64, maxLines: 1998 });
      const text = output.content + (output.truncated ? "\n[Combined reports truncated]" : "");
      return {
        content: [{ type: "text", text }],
        details: { runs },
        isError: runs.some(run => run.status !== "done"),
      };
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const component = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      const report = result.content.map(part => part.type === "text" ? part.text : "").join("\n");
      const runs = result.details?.runs;
      const header = runs ? theme.fg("muted", summary(runs)) : "";
      const showReport = !runs || (!isPartial && (expanded || context.isError));
      component.setText([header, showReport ? report : ""].filter(Boolean).join("\n"));
      return component;
    },
  });
}
