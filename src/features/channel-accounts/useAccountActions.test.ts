import { afterEach, describe, expect, it, vi } from "vitest";
import { accountCommands } from "../../domains/account/commands";
import { modelCommands } from "../../domains/model/commands";
import type { ChannelAccount } from "../../domains/account/types";
import type { ChannelPreset } from "../../domains/channel/types";
import { refreshSavedAccounts } from "./useAccountActions";

vi.mock("lottie-web", () => ({
  default: { loadAnimation: vi.fn(() => ({ destroy: vi.fn() })) },
}));

const account = {
  id: "account-deepseek",
  channel_id: "deepseek",
  name: "DeepSeek 主账号",
  api_key: "sk-test",
  enabled: true,
  exposed_models: ["deepseek-v4-flash", "deepseek-v4-pro"],
  synced_models: ["deepseek-v4-flash", "deepseek-v4-pro"],
} as ChannelAccount;

const preset = {
  id: "deepseek",
  supports_balance_query: true,
  supports_model_list: true,
  supported_protocols: ["openai", "anthropic"],
} as ChannelPreset;

afterEach(() => vi.restoreAllMocks());

describe("refreshSavedAccounts", () => {
  it("refreshes only balance after the atomic account save", async () => {
    const queryBalance = vi.spyOn(accountCommands, "queryBalance").mockResolvedValue({
      balance: 100,
      currency: "CNY",
      is_available: true,
      error: null,
    });
    const fetchChannelModels = vi.spyOn(accountCommands, "fetchChannelModels");
    const listRoutes = vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    const saveRoutes = vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts([account], [preset]);

    expect(queryBalance).toHaveBeenCalledWith(account.id);
    // 模型列表只在编辑器里由用户手动拉取，保存流程绝不自动拉取。
    expect(fetchChannelModels).not.toHaveBeenCalled();
    expect(listRoutes).not.toHaveBeenCalled();
    expect(saveRoutes).not.toHaveBeenCalled();
    expect(result).toEqual({ balanceRequested: true, failures: [] });
  });

  it("leaves routes untouched for accounts not configured in the new flow (exposed_models = null)", async () => {
    vi.spyOn(accountCommands, "queryBalance").mockResolvedValue({
      balance: null,
      currency: null,
      is_available: false,
      error: null,
    });
    const listRoutes = vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    const saveRoutes = vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts(
      [{ ...account, exposed_models: null }],
      [preset],
    );

    // 余额刷新与对账无关，仍照常执行；但没有任何已配置账号时不触发路由读写。
    expect(listRoutes).not.toHaveBeenCalled();
    expect(saveRoutes).not.toHaveBeenCalled();
    expect(result).toEqual({ balanceRequested: true, failures: [] });
  });

  it("skips disabled accounts and unsupported capabilities", async () => {
    const queryBalance = vi.spyOn(accountCommands, "queryBalance").mockResolvedValue({
      balance: null,
      currency: null,
      is_available: false,
      error: null,
    });
    const listRoutes = vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    const saveRoutes = vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts(
      [{ ...account, enabled: false }],
      [{ ...preset, supports_balance_query: false, supports_model_list: false }],
    );

    expect(queryBalance).not.toHaveBeenCalled();
    expect(listRoutes).not.toHaveBeenCalled();
    expect(saveRoutes).not.toHaveBeenCalled(); // 本来就没有路由，无差异不落库
    expect(result).toEqual({ balanceRequested: false, failures: [] });
  });

  it("auto-syncs balance for an OpenRouter account (supports_balance_query)", async () => {
    const openrouterAccount = {
      ...account,
      id: "account-openrouter",
      channel_id: "openrouter",
      name: "OpenRouter 主账号",
      api_key: "sk-or-v1-test",
      exposed_models: ["deepseek/deepseek-v4-flash", "qwen/qwen3.7-max"],
      synced_models: ["deepseek/deepseek-v4-flash", "qwen/qwen3.7-max"],
    } as ChannelAccount;
    const openrouterPreset = {
      id: "openrouter",
      vendor: "openrouter",
      supports_balance_query: true,
      supports_model_list: true,
      supported_protocols: ["openai", "anthropic", "responses"],
    } as ChannelPreset;
    const queryBalance = vi.spyOn(accountCommands, "queryBalance").mockResolvedValue({
      balance: 87.5,
      currency: "USD",
      is_available: true,
      error: null,
    });
    const listRoutes = vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    const saveRoutes = vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts([openrouterAccount], [openrouterPreset]);

    expect(queryBalance).toHaveBeenCalledWith(openrouterAccount.id);
    expect(result).toEqual({ balanceRequested: true, failures: [] });
    // 未设账号级 OpenAI Base URL 覆盖，不跳过官方余额同步。
    expect(queryBalance).toHaveBeenCalledOnce();
    expect(listRoutes).not.toHaveBeenCalled();
    expect(saveRoutes).not.toHaveBeenCalled();
  });

  it("keeps the save successful and reports upstream refresh failures", async () => {
    vi.spyOn(accountCommands, "queryBalance").mockRejectedValue(new Error("余额接口超时"));
    vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts([account], [preset]);

    expect(result.failures).toEqual([
      expect.objectContaining({ accountId: account.id, kind: "balance", message: "余额接口超时" }),
    ]);
  });

  it("extracts messages from AppError objects instead of rendering object Object", async () => {
    vi.spyOn(accountCommands, "queryBalance").mockRejectedValue({
      code: "account_balance_failed",
      message: "invoke timeout: query_balance",
      retryable: false,
    });
    vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    const result = await refreshSavedAccounts([account], [preset]);

    expect(result.failures).toEqual([
      expect.objectContaining({ message: "invoke timeout: query_balance" }),
    ]);
  });

  it("refreshes balances only for accounts changed by the current save", async () => {
    const unchanged = { ...account, id: "account-unchanged", name: "未修改账号" };
    const queryBalance = vi.spyOn(accountCommands, "queryBalance").mockResolvedValue({
      balance: 100,
      currency: "CNY",
      is_available: true,
      error: null,
    });
    vi.spyOn(modelCommands, "listRouteCandidates").mockResolvedValue([]);
    vi.spyOn(modelCommands, "saveRouteCandidates").mockResolvedValue();

    await refreshSavedAccounts(
      [account, unchanged],
      [preset],
      new Set([account.id]),
    );

    expect(queryBalance).toHaveBeenCalledOnce();
    expect(queryBalance).toHaveBeenCalledWith(account.id);
  });
});
