import { describe, expect, it } from "vitest";
import { resolveChannelModel, resolveModelSpecification } from "./resolver";
import type { ModelsCnCatalog, ModelsDevCatalog } from "./types";

function makeCatalog(): ModelsCnCatalog {
  return {
    schemaVersion: "1.0",
    providers: [
      {
        schemaVersion: "1.0",
        health: { status: "healthy", lastSuccessfulAt: "", lastAttemptAt: "", consecutiveFailures: 0 },
        id: "deepseek",
        name: "DeepSeek",
        ownedBy: "deepseek",
        models: [
          {
            id: "deepseek-v4-flash",
            name: "DeepSeek-V4-Flash",
            aliases: [{ id: "deepseek-chat", mode: "non-thinking" }],
            capabilities: {
              thinking: true,
              toolCalls: true,
              jsonOutput: true,
              inputModalities: ["text", "image"],
              outputModalities: ["text"],
            },
            limits: { contextTokens: 1_000_000, maxOutputTokens: 384_000 },
            prices: [
              { market: "china", currency: "CNY", unit: "1M_tokens", rateType: "standard", input: { standard: 1, cacheHit: 0.02 }, output: 2, sourceUrl: "https://deepseek.com/pricing" },
            ],
          },
        ],
        sources: [{ url: "https://deepseek.com", kind: "pricing", locale: "zh-CN", retrievedAt: "2026-07-22T00:00:00Z", contentHash: "sha256:x" }],
      },
      {
        schemaVersion: "1.0",
        health: { status: "healthy", lastSuccessfulAt: "", lastAttemptAt: "", consecutiveFailures: 0 },
        id: "moonshot-cn",
        name: "Kimi China",
        ownedBy: "moonshot",
        models: [
          {
            id: "kimi-k3",
            name: "Kimi-K3",
            aliases: [],
            capabilities: { thinking: true, toolCalls: true },
            limits: { contextTokens: 262_144 },
            prices: [
              { market: "china", currency: "CNY", unit: "1M_tokens", rateType: "standard", input: { standard: 20, cacheHit: 2 }, output: 100, sourceUrl: "https://kimi.com/pricing" },
            ],
          },
        ],
        sources: [{ url: "https://kimi.com", kind: "pricing", locale: "zh-CN", retrievedAt: "2026-07-22T00:00:00Z", contentHash: "sha256:x" }],
      },
    ],
    inventories: [],
    calibration: { modelsDev: { models: [] } },
  };
}

function makeModelsDevCatalog(): ModelsDevCatalog {
  return {
    openrouter: {
      id: "openrouter",
      name: "OpenRouter",
      models: {
        "stealth/ox-alpha": {
          id: "stealth/ox-alpha",
          name: "Ox Alpha from models.dev",
          description: "models.dev description",
          reasoning: true,
          tool_call: true,
          structured_output: false,
          modalities: { input: ["text", "image"], output: ["text"] },
          limit: { context: 900_000, output: 120_000 },
        },
        "nvidia/nemotron-3.5-lightning:free": {
          id: "nvidia/nemotron-3.5-lightning:free",
          name: "Nemotron 3.5 Lightning (free)",
          reasoning: true,
          tool_call: true,
          structured_output: false,
          modalities: { input: ["text"], output: ["text"] },
          limit: { context: 1_000_000, output: 65_536 },
        },
      },
    },
  };
}

describe("resolveChannelModel", () => {
  it("maps deepseek channel to deepseek provider", () => {
    const resolved = resolveChannelModel(makeCatalog(), "deepseek", "deepseek-v4-flash");
    expect(resolved).not.toBeNull();
    expect(resolved?.providerId).toBe("deepseek");
    expect(resolved?.limits.contextTokens).toBe(1_000_000);
    expect(resolved?.capabilities.inputModalities).toEqual(["text", "image"]);
    expect(resolved?.capabilities.outputModalities).toEqual(["text"]);
    expect(resolved?.officialPrice?.currency).toBe("CNY");
  });

  it("maps kimi channel to moonshot-cn provider", () => {
    const resolved = resolveChannelModel(makeCatalog(), "kimi", "kimi-k3");
    expect(resolved?.providerId).toBe("moonshot-cn");
  });

  it("resolves a model carried by a custom channel through its official owner", () => {
    const resolved = resolveChannelModel(makeCatalog(), "custom", "deepseek-v4-flash");
    expect(resolved?.providerId).toBe("deepseek");
    expect(resolved?.modelId).toBe("deepseek-v4-flash");
  });

  it("resolves an alias variant upstream model through its canonical model", () => {
    // 千问 Token Plan 账号的路由 upstream_model 保留上游原名 deepseek-v4-flash-0731，
    // 规格与基准价格仍按规范模型 deepseek-v4-flash 的官方归属解析。
    const resolved = resolveChannelModel(makeCatalog(), "qwen", "deepseek-v4-flash-0731");
    expect(resolved?.providerId).toBe("deepseek");
    expect(resolved?.modelId).toBe("deepseek-v4-flash");
    expect(resolved?.officialPrice?.currency).toBe("CNY");
  });

  it("resolves the canonical model when models-cn keys it by the official API name", () => {
    // models-cn 用官方 API 名 deepseek-flash 收录 DeepSeek-V4.1-Flash；白名单规范 ID 是
    // deepseek-v4.1-flash（别名 deepseek-flash）。规格、能力与基准价格必须仍能解析。
    const catalog = makeCatalog();
    catalog.providers[0].models[0].id = "deepseek-flash";
    catalog.providers[0].models[0].name = "DeepSeek-V4.1-Flash";
    const resolved = resolveChannelModel(catalog, "custom", "deepseek-v4.1-flash");
    expect(resolved).not.toBeNull();
    expect(resolved?.providerId).toBe("deepseek");
    expect(resolved?.modelId).toBe("deepseek-flash");
    expect(resolved?.specificationSource).toBe("models-cn");
    expect(resolved?.limits.contextTokens).toBe(1_000_000);
    expect(resolved?.capabilities.inputModalities).toEqual(["text", "image"]);
    expect(resolved?.officialPrice?.currency).toBe("CNY");
  });

  it("returns null for unknown channel", () => {
    expect(resolveChannelModel(makeCatalog(), "unknown", "x")).toBeNull();
  });

  it("returns null when model not found", () => {
    expect(resolveChannelModel(makeCatalog(), "deepseek", "missing")).toBeNull();
  });

  it("marks supplemented when limits missing", () => {
    const catalog = makeCatalog();
    catalog.providers[0].models[0].limits = undefined;
    const resolved = resolveChannelModel(catalog, "deepseek", "deepseek-v4-flash");
    expect(resolved?.supplementedFromModelsDev).toBe(true);
  });
});

describe("resolveModelSpecification", () => {
  it("prefers models-cn over models.dev", () => {
    const resolved = resolveModelSpecification(
      makeCatalog(),
      makeModelsDevCatalog(),
      "openrouter",
      "deepseek-v4-flash",
    );
    expect(resolved?.specificationSource).toBe("models-cn");
    expect(resolved?.limits.contextTokens).toBe(1_000_000);
  });

  it("uses models.dev when models-cn is missing", () => {
    const resolved = resolveModelSpecification(
      makeCatalog(),
      makeModelsDevCatalog(),
      "openrouter",
      "stealth/ox-alpha",
    );
    expect(resolved?.specificationSource).toBe("models.dev");
    expect(resolved?.modelName).toBe("Ox Alpha from models.dev");
    expect(resolved?.limits.contextTokens).toBe(900_000);
  });

  it.each(["nvidia/nemotron-3.5-lightning:free", "nemotron-3.5-lightning"])(
    "resolves %s when the OpenRouter catalog only has the free variant",
    (model) => {
      const resolved = resolveModelSpecification(
        makeCatalog(),
        makeModelsDevCatalog(),
        "openrouter",
        model,
      );
      expect(resolved).toMatchObject({
        specificationSource: "models.dev",
        modelId: "nvidia/nemotron-3.5-lightning:free",
        limits: { contextTokens: 1_000_000, maxOutputTokens: 65_536 },
        capabilities: {
          thinking: true,
          toolCalls: true,
          jsonOutput: false,
          inputModalities: ["text"],
          outputModalities: ["text"],
        },
      });
    },
  );

  it("returns null when neither catalog contains the model", () => {
    expect(resolveModelSpecification(
      null,
      null,
      "openrouter",
      "stealth/unknown",
    )).toBeNull();
  });

  it("does not use the OpenRouter models.dev provider for another channel", () => {
    expect(resolveModelSpecification(
      null,
      makeModelsDevCatalog(),
      "custom",
      "stealth/ox-alpha",
    )).toBeNull();
  });

  it("waits for models-cn before using models.dev", () => {
    expect(resolveModelSpecification(
      null,
      makeModelsDevCatalog(),
      "openrouter",
      "stealth/ox-alpha",
      undefined,
      false,
    )).toBeNull();
  });
});

describe("OpenAI API specifications", () => {
  it("uses official ownership through custom and aggregate channels with USD context tiers", () => {
    const catalog = { openai: { id: "openai", name: "OpenAI", models: {
      "gpt-6.1-sol": { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", reasoning: true, tool_call: true,
        modalities: { input: ["text", "image"], output: ["text"] },
        limit: { context: 1050000, output: 128000 },
        cost: { input: 2, output: 10, cache_read: 0.1,
          tiers: [{ input: 4, output: 15, cache_read: 0.2, tier: { type: "context", size: 272000 } }] },
      },
    } } };
    for (const channel of ["openai-api", "custom", "openrouter"]) {
      const model = resolveModelSpecification(null, catalog, channel, "openai/gpt-6.1-sol");
      expect(model?.providerId).toBe("openai");
      expect(model?.limits.contextTokens).toBe(1050000);
      expect(model?.capabilities.inputModalities).toEqual(["text", "image"]);
      expect(model?.officialPrice).toMatchObject({ currency: "USD", inputUncached: 2, inputCached: 0.1, output: 10 });
      expect(model?.allPrices[1]).toMatchObject({ inputTokenRange: { minExclusive: 272000 }, input: { standard: 4 }, output: 15 });
    }
    expect(resolveModelSpecification(null, catalog, "openai-api", "unknown")).toBeNull();
  });
});
