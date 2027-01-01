import type { ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { constant, defineFacet, invalid, type Model, type Api } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, modelDefinition, modelInfo, modelRows, ModelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { Auto, compainy } from "./plugin.ts";

const model: Model<Api> = {
  id: "auto", name: "Compainy", provider: "compainy", api: "compainy", baseUrl: "",
  // Roam decides compaction before routing. Advertise the largest window; the worker checks each target.
  reasoning: true, input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 65536,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const Catalog = compainy.local("catalog", { version: 1, params: {}, members: { rows: ModelRows } });

export default defineFacet((host, self) => {
  host.serve(Catalog, (_, object) => ({ rows: modelRows(object, constant([modelInfo(model)])) }));
  self.contribute(ModelDefinitions, [{ kind: Auto.name, definition: async (_, id) =>
    id === model.id ? modelDefinition(model) : undefined }]);
  thingServer(host, Auto, {
    implement: ({ self }) => ({
      info: constant({ providerType: "compainy" as ProviderTypeId, providerName: "Compainy", method: "oauth", status: "signedIn", catalog: { kind: "listed" } }),
      models: self.list("models", self.get(Catalog, {}).rows).value,
      modelsRefreshedAt: constant({ kind: "none" }), refreshModels: async () => null,
      promptCache: constant({ retention: "short", warm: false }),
      setPromptCache: async () => { throw invalid("args", "Configure the underlying subscriptions."); },
      signInAgain: async () => { throw invalid("args", "Sign in to a subscription provider instead."); },
      authorize: async () => ({ auth: {} }),
    }),
  });
});
