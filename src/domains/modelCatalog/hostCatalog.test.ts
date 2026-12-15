import { expect, it } from "vitest";
import { MODEL_IDENTITIES, FLOWLET_SUPPORTED_MODELS, canonicalModelId, installHostCatalog } from "./identity";

it("updates whitelist and aliases together and rejects collisions without partial changes", () => {
  const original = {schemaVersion:1, models: [...MODEL_IDENTITIES]};
  const extra = {...original.models[0], id:"extra-test", aliases:["extra-snapshot"]};
  try {
    installHostCatalog({...original, models:[...original.models,extra]});
    expect(FLOWLET_SUPPORTED_MODELS).toContain("extra-test");
    expect(canonicalModelId("vendor/EXTRA-SNAPSHOT")).toBe(extra.id);
    expect(()=>installHostCatalog({...original, models:[extra,extra]})).toThrow();
    expect(canonicalModelId("extra-snapshot")).toBe(extra.id);
  } finally { installHostCatalog(original); }
});
