import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";

const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export const jobSchema = Type.Object({
  task: Type.String({ pattern: "\\S", description: "Self-contained task, including relevant paths or diff" }),
  label: Type.Optional(Type.String({ pattern: "^[^\\x00-\\x1f\\x7f]+$", maxLength: 80, description: "Short display name" })),
  instructions: Type.Optional(Type.String({ pattern: "\\S", description: "Extra instructions for this task only" })),
  model: Type.Optional(Type.String({
    pattern: "\\S",
    description: "Model override within the configured provider, e.g. gpt-6.1-terra",
  })),
  thinking: Type.Optional(Type.Enum(thinkingLevels, { type: "string" })),
}, { additionalProperties: false });

export type Job = Static<typeof jobSchema>;

const schema = Type.Object(
  {
    defaults: Type.Object({
      model: Type.String({ pattern: "^(inherit|[^/\\s]+/\\S+)$" }),
      thinking: Type.Enum(["inherit", ...thinkingLevels]),
    }, { additionalProperties: false }),
    tools: Type.Array(Type.Enum(["read", "grep", "find", "ls", "web_search", "web_extract"]), {
      uniqueItems: true,
    }),
    maxConcurrency: Type.Integer({ minimum: 1, maximum: 32 }),
    timeoutMs: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }),
    maxTurns: Type.Integer({ minimum: 1 }),
    maxReportChars: Type.Integer({ minimum: 1, maximum: 50_000 }),
  },
  { additionalProperties: false },
);

export type Config = Static<typeof schema>;

export function loadConfig(dir: string): Config | undefined {
  const path = join(dir, "subagents.json");
  let input: string;
  try {
    input = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const config: unknown = JSON.parse(input);
    if (Value.Check(schema, config)) return config;
    const errors = Value.Errors(schema, config).map(e => `${e.instancePath} ${e.message}`);
    throw new Error(errors.join("; "));
  } catch (error) {
    throw new Error(`${path}: ${error}`);
  }
}
