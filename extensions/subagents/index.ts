import { getAgentDir, truncateHead, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { jobSchema, loadConfig, type Config } from "./config.ts";
import { createPool, runAgent, type Progress } from "./runner.ts";

export default function subagents(pi: ExtensionAPI) {
  const config = loadConfig(getAgentDir());
  if (config) registerAgents(pi, config);
}

function summary(runs: Progress[]) {
  return runs.map((run, index) => {
    const usage = run.turns ? ` · ${run.turns} turn${run.turns === 1 ? "" : "s"} · ${run.tokens} tokens` : "";
    return `#${index + 1} ${run.label} · ${run.status}${usage}${run.model ? ` · ${run.model}` : ""}`;
  }).join("\n");
}

export function registerAgents(pi: ExtensionAPI, config: Config) {
  const schedule = createPool(config.maxConcurrency);
  const parameters = Type.Object({
    ...jobSchema.properties,
    task: Type.Optional(jobSchema.properties.task),
    tasks: Type.Optional(Type.Array(jobSchema, { minItems: 1, maxItems: 8 })),
  }, { additionalProperties: false });

  pi.registerCommand("agents", {
    description: "Show subagent defaults, allowed tools and limits",
    async handler(_args, ctx) {
      ctx.ui.notify([
        `Model: ${config.defaults.model} · Thinking: ${config.defaults.thinking}`,
        `Allowed tools: ${config.tools.join(", ") || "none"}`,
        `Up to ${config.maxConcurrency} concurrent, ${config.maxTurns} turns and ${config.timeoutMs / 1000}s per task.`,
      ].join("\n"), "info");
    },
  });

  pi.registerTool<typeof parameters, { runs: Progress[] }>({
    name: "subagent",
    label: "Subagent",
    exposure: "model-only",
    description: [
      "Delegate read-only work in fresh contexts. Supply task, or tasks for independent jobs in parallel.",
      "Omit model and thinking for defaults. Set them per job when requested.",
      "Children cannot see this conversation or run shell commands. Include all needed context.",
      `Reports are capped at ${config.maxReportChars} characters each and 50 KiB / 2000 lines combined.`,
      `Allowed tools: ${config.tools.join(", ") || "none"}. Web tools require active Firecrawl tools.`,
    ].join("\n"),
    promptSnippet: "Delegate independent read-only tasks in fresh contexts",
    parameters,
    async execute(_id, args, signal, onUpdate, ctx) {
      const { tasks, ...single } = args;
      const jobs = tasks ?? (single.task ? [{ ...single, task: single.task }] : []);
      if (!jobs.length || (tasks && Object.keys(single).length)) {
        throw new Error("Supply either task with its options or tasks with options on each job.");
      }
      const runs: Progress[] = jobs.map(({ label }) => ({
        label: label?.trim() || "Subagent", status: "queued", turns: 0, tokens: 0,
      }));
      const update = () => onUpdate?.({
        content: [{ type: "text", text: summary(runs) }],
        details: { runs: runs.map(run => ({ ...run })) },
      });
      update();
      const reports = await Promise.all(jobs.map(async (job, index) => {
        const run = runs[index]!;
        let report: string;
        try {
          report = await schedule(signal, () =>
            runAgent({ pi, ctx, config, job, signal, progress: run, update }),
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
        return `#${index + 1} ${run.label} (${run.status}${run.model ? `, ${run.model}` : ""})\n${report}`;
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
