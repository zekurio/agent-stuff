import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import {
  discoverModels,
  PROVIDER_ID,
  PROVIDER_NAME,
  readConfig,
  type StrataChatModel,
} from "./strata.ts";

/**
 * Dynamic provider for a local Strata inference server.
 *
 * Probes Strata's OpenAI-compatible `/v1/models` endpoint at startup and on
 * `/model` refresh. Fails closed cleanly to an empty catalog when Strata is
 * stopped or unreachable.
 */
export default async function strata(pi: ExtensionAPI): Promise<void> {
  const configResult = readConfig(process.env);
  if (!configResult.ok) {
    const { reason } = configResult;
    pi.on("session_start", (event, ctx) => {
      if (event.reason === "startup" && ctx.hasUI) {
        ctx.ui.notify(`Strata provider is off: ${reason}`, "warning");
      }
    });
    return;
  }

  const config = configResult.config;
  let models: StrataChatModel[] = [];
  let defaultModelId: string | undefined;

  if (process.env.PI_OFFLINE === undefined) {
    const initial = await discoverModels(config);
    models = initial.models;
    defaultModelId = initial.defaultModelId;
  }

  pi.registerProvider(PROVIDER_ID, {
    name: PROVIDER_NAME,
    baseUrl: config.baseUrl,
    api: "openai-completions",
    apiKey: config.apiKey,
    models: models as ProviderModelConfig[],
    getDefaultModelId: () => defaultModelId,
    refreshModels: async (context) => {
      if (!context.allowNetwork || context.signal.aborted) {
        return models as ProviderModelConfig[];
      }
      const discovered = await discoverModels(config, {
        signal: context.signal,
      });
      if (context.signal.aborted) {
        return models as ProviderModelConfig[];
      }
      models = discovered.models;
      defaultModelId = discovered.defaultModelId;
      return models as ProviderModelConfig[];
    },
  });
}
