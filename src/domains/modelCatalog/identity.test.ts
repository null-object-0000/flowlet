import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPOSED_MODELS_BY_CHANNEL,
  FLOWLET_SUPPORTED_MODELS,
  canonicalModelId,
  decisionModelIdsForChannel,
  modelKindFor,
  modelSupportsProtocol,
  modelsCnProviderIdForModel,
  officialChannelIdForModel,
  officialOwnerNameForModel,
} from "./identity";

describe("model identity catalog", () => {
  it("provides the complete supported-model whitelist without duplicates", () => {
    expect(FLOWLET_SUPPORTED_MODELS).toHaveLength(48);
    expect(new Set(FLOWLET_SUPPORTED_MODELS.map((model) => model.toLowerCase())).size).toBe(48);
    expect(FLOWLET_SUPPORTED_MODELS).toContain("gpt-6.2-sol");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("gpt-6.3-astra");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("gpt-6.2-astra");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("gpt-6.1-sol");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("LongCat-2.0");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("LongCat-2.5");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("deepseek-v4-flash");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("deepseek-v4.1-flash");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("deepseek-v4-flash-vision-exp");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("qwen3.8-flash");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("glm-5.3");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("glm-5.3-flash");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("glm-4.5-air");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("ox-alpha");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("nemotron-3.5-lightning");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("nemotron-3-super-120b-a12b");
    expect(FLOWLET_SUPPORTED_MODELS).toContain("nemotron-3-ultra-550b-a55b");
  });

  it.each([
    "gpt-image-2.5-sunburst", "gpt-image-2.5-flare",
    "gpt-image-2.6-sunburst", "gpt-image-2.6-flare",
  ])("routes %s through Images API", (model) => {
    expect(FLOWLET_SUPPORTED_MODELS).toContain(model);
    expect(officialChannelIdForModel(model)).toBe("openai-api");
    expect(modelKindFor(model)).toBe("image");
    expect(modelSupportsProtocol(model, "images")).toBe(true);
    expect(modelSupportsProtocol(model, "openai")).toBe(false);
    expect(modelSupportsProtocol(model, "responses")).toBe(false);
  });

  it("derives owner defaults and models-cn providers from the same identity", () => {
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL["openai-api"]).toEqual([
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
    ]);
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.longcat).toEqual(["LongCat-2.0", "LongCat-2.5"]);
    expect(officialChannelIdForModel("meituan/LONGCAT-2.5")).toBe("longcat");
    expect(modelsCnProviderIdForModel("LongCat-2.5")).toBe("longcat");
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.deepseek).toEqual([
      "deepseek-v4-flash",
      "deepseek-v4.1-flash",
      "deepseek-v4-flash-vision-exp",
      "deepseek-v4-pro",
    ]);
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.qwen).toEqual([
      "qwen4-max",
      "qwen3.8-max",
      "qwen3.8-flash",
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.7-flash",
      "qwen3.6-plus",
      "qwen3.6-flash",
    ]);
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.zhipu).toEqual([
      "glm-5.4",
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
      "glm-4.7",
      "glm-4.5-air",
    ]);
    expect(officialChannelIdForModel("z-ai/glm-5.3")).toBe("zhipu");
    expect(officialChannelIdForModel("z-ai/glm-5.2")).toBe("zhipu");
    expect(modelsCnProviderIdForModel("kimi-k3")).toBe("moonshot-cn");
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.openrouter).toEqual([
      "ox-alpha",
      "nemotron-3.5-lightning",
      "nemotron-3-super-120b-a12b",
      "nemotron-3-ultra-550b-a55b",
      "nemotron-3.5-super-vl",
      "particle-1",
      "flint-v1.1",
      "gemma-4-26b-a4b-it",
    ]);
    expect(officialChannelIdForModel("stealth/ox-alpha")).toBe("openrouter");
    expect(officialChannelIdForModel("nvidia/nemotron-3.5-lightning:free")).toBe("openrouter");
    expect(officialOwnerNameForModel("nvidia/nemotron-3.5-lightning:free")).toBe("NVIDIA");
  });

  it.each([
    ["gpt-6.2-sol", "openai", "openai-api", "openai"],
    ["gpt-6.3-astra", "openai", "openai-api", "openai"],
    ["gpt-6.2-astra", "openai", "openai-api", "openai"],
    ["hy4", "tencent", "hunyuan", "tencent-hunyuan"],
    ["hy4-flash", "tencent", "hunyuan", "tencent-hunyuan"],
    ["qwen4-max", "qwen", "qwen", "qwen-cn"],
    ["kimi-k3.1-pro", "moonshotai", "kimi", "moonshot-cn"],
  ])("recognizes %s as an independent model across upstream channels", (id, vendor, owner, provider) => {
    expect(FLOWLET_SUPPORTED_MODELS).toContain(id);
    expect(canonicalModelId(`${vendor}/${id.toUpperCase()}`)).toBe(id);
    expect(officialChannelIdForModel(id)).toBe(owner);
    expect(modelsCnProviderIdForModel(id)).toBe(provider);
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL[owner]).toContain(id);
    expect(canonicalModelId(`${id}-unknown`)).toBeNull();
  });

  it("keeps decision models out of the chat protocol pool", () => {
    expect(modelKindFor("decision-model-preview")).toBe("decision");
    expect(modelKindFor("qwen3.8-max")).toBe("chat");
    expect(modelSupportsProtocol("decision-model-preview", "systemone")).toBe(true);
    expect(modelSupportsProtocol("decision-model-preview", "openai")).toBe(false);
    expect(modelSupportsProtocol("decision-model-preview", "anthropic")).toBe(false);
    expect(modelSupportsProtocol("decision-model-preview", "responses")).toBe(false);
    expect(modelSupportsProtocol("qwen3.8-max", "openai")).toBe(true);
    expect(modelSupportsProtocol("qwen3.8-max", "systemone")).toBe(false);
    // 目录外模型保持原有行为，不做额外收紧。
    expect(modelSupportsProtocol("unknown/model", "systemone")).toBe(true);
    expect(DEFAULT_EXPOSED_MODELS_BY_CHANNEL.qwen).not.toContain("decision-model-preview");
    expect(decisionModelIdsForChannel("qwen")).toEqual(["decision-model-preview"]);
    expect(decisionModelIdsForChannel("custom")).toEqual([]);
    expect(decisionModelIdsForChannel("deepseek")).toEqual([]);
  });

  it("normalizes aliases while preserving the canonical display ID", () => {
    expect(canonicalModelId("deepseek/deepseek-v4-flash-0731")).toBe("deepseek-v4-flash");
    expect(canonicalModelId("qwen/deepseek-v4-pro-0813")).toBe("deepseek-v4-pro");
    expect(canonicalModelId("deepseek-v4-pro-0813")).toBe("deepseek-v4-pro");
    // DeepSeek V4.1 Flash 的官方 API 模型名 deepseek-flash 归一后命中白名单规范 ID。
    expect(canonicalModelId("deepseek-flash")).toBe("deepseek-v4.1-flash");
    expect(canonicalModelId("deepseek/deepseek-flash")).toBe("deepseek-v4.1-flash");
    expect(canonicalModelId("deepseek-v4.1-flash-1017")).toBe("deepseek-v4.1-flash");
    expect(canonicalModelId("friday/DeepSeek-V4.1-Flash-1017")).toBe("deepseek-v4.1-flash");
    expect(canonicalModelId("stealth/ox-alpha")).toBe("ox-alpha");
    expect(canonicalModelId("nvidia/nemotron-3.5-lightning:free")).toBe("nemotron-3.5-lightning");
    expect(canonicalModelId("nvidia/nemotron-3-super-120b-a12b:free")).toBe("nemotron-3-super-120b-a12b");
    expect(canonicalModelId("nvidia/nemotron-3-ultra-550b-a55b:free")).toBe("nemotron-3-ultra-550b-a55b");
    expect(canonicalModelId("meituan/LONGCAT-2.5")).toBe("LongCat-2.5");
    expect(canonicalModelId("LongCat-2.5-Preview")).toBeNull();
    expect(canonicalModelId("unknown/model")).toBeNull();
  });
});
