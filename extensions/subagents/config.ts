import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";

const nonempty = Type.String({ pattern: "\\S" });
const role = Type.Object(
  {
    description: nonempty,
    prompt: nonempty,
    model: Type.Optional(Type.String({ pattern: "^(inherit|[^/\\s]+/\\S+)$" })),
    thinking: Type.Optional(Type.Union(
      (["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const).map(level => Type.Literal(level)),
    )),
    tools: Type.Array(Type.String({ enum: ["read", "grep", "find", "ls", "web_search", "web_extract"] }), {
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

const schema = Type.Object(
  {
    agents: Type.Record(Type.String({ pattern: "^[a-z][a-z0-9_-]*$" }), role, {
      minProperties: 1,
      additionalProperties: false,
    }),
    maxConcurrency: Type.Integer({ minimum: 1, maximum: 32 }),
    timeoutMs: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }),
    maxTurns: Type.Integer({ minimum: 1 }),
    maxReportChars: Type.Integer({ minimum: 1, maximum: 50_000 }),
  },
  { additionalProperties: false },
);

export type Config = Static<typeof schema>;
export type Role = Static<typeof role>;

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
