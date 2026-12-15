import { accountCommands } from "../../domains/account/commands";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as renderView, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChannelAccount } from "../../domains/account/types";
import type { ChannelPreset } from "../../domains/channel/types";
import { formatFullTimestamp } from "../../shared/formatters/datetime";
import { AccountActionOverlay } from "./AccountActionOverlay";

vi.mock("lottie-web", () => ({
  default: { loadAnimation: vi.fn(() => ({ destroy: vi.fn() })) },
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return renderView(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const account = {
  id: "account-1",
  channel_id: "longcat",
  name: "主账号",
  api_key: "secret-key",
  enabled: true,
  credential_status: "healthy",
  resource_mode: "hybrid",
  resource_sync_mode: "manual",
} as ChannelAccount;

const preset = {
  id: "longcat",
  name: "LongCat",
  openai_base_url: "https://example.com",
} as ChannelPreset;

describe("AccountActionOverlay", () => {
  it("edits in the drawer flow and preserves an unchanged API key", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: account.id }}
        accounts={[account]}
        snapshots={[]}
        presets={[preset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("编辑 LongCat 渠道账号")).toBeInTheDocument();
    expect(screen.queryByText(/渠道账号管理/)).not.toBeInTheDocument();
    expect(screen.queryByText("选择渠道")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^LongCat$/ })).not.toBeInTheDocument();
    const apiKeyInput = screen.getByLabelText("API Key");
    expect(apiKeyInput).toHaveValue("secret-key");
    expect(apiKeyInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(apiKeyInput).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "测试连接" }));
    expect(await screen.findByText("连接成功，API Key 有效")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /高级设置/ }));
    await user.click(screen.getByText("直连", { exact: true }));
    expect(screen.getByRole("option", { name: /直连$/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /沿用旧版规则$/ })).not.toBeInTheDocument();
    // 自动滚动/动画环境下 userEvent 可能点不到 portal 里的 option；用 fireEvent 稳定触发 onChange。
    fireEvent.click(screen.getByRole("option", { name: /使用全局代理地址$/ }));
    // Semi Select 的 onChange 异步提交；等触发器回显新值后再保存，
    // 否则并行跑整套测试时可能在 state 更新前点击保存而丢掉 use_upstream_proxy。
    await waitFor(
      () => {
        const triggers = Array.from(document.querySelectorAll(".semi-select-selection-text"));
        expect(triggers.some((element) => element.textContent === "使用全局代理地址")).toBe(true);
      },
      { timeout: 8000 },
    );
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(onSaveAccounts).toHaveBeenCalledWith([
      expect.objectContaining({ id: account.id, api_key: "secret-key", use_upstream_proxy: true }),
    ]);
  });

  it("shows LongCat resource package details saved by automatic synchronization", async () => {
    const autoAccount: ChannelAccount = { ...account, resource_sync_mode: "auto" };
    const tokenPacks = JSON.stringify([
      { lotId: 151724, source: "FREE_PACK", totalToken: 50_000_000, consumedToken: 36_679_022, remainingToken: 13_320_978, expireTime: "2026-07-30 01:00:31", status: "ACTIVE" },
      { lotId: 159869, source: "FREE_PACK", totalToken: 10_000_000, consumedToken: 0, remainingToken: 10_000_000, expireTime: "2026-07-30 09:42:47", status: "ACTIVE" },
      { lotId: "2071803119104245853", packageName: "问卷Token包", totalToken: 5_000_000, consumedToken: 5_000_000, remainingToken: 0, expireTime: "2026-07-30T03:48:49.000+00:00", statusCode: 4, statusText: "已用尽", _fromList: true },
    ]);

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: autoAccount.id }}
        accounts={[autoAccount]}
        snapshots={[{
          id: "snapshot-scrape",
          account_id: autoAccount.id,
          balance: 123.45,
          currency: "CNY",
          token_pack_total: 60_000_000,
          token_pack_used: 36_679_022,
          token_pack_remaining: 23_320_978,
          token_pack_expire_at: "2026-07-30 01:00:31",
          token_packs: tokenPacks,
          raw_scraped_json: null,
          source: "scrape",
          synced_at: "2026-07-23T04:35:26Z",
          remark: "控制台抓取",
          created_at: "2026-07-23T04:35:26Z",
          updated_at: "2026-07-23T04:35:26Z",
        }]}
        presets={[{ ...preset, supports_scrape_balance: true, supports_balance_query: false }]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("资源包明细")).toBeInTheDocument();
    const detailsTable = screen.getByRole("table");
    expect(within(detailsTable).getByRole("columnheader", { name: "总量 Token" })).toBeInTheDocument();
    expect(within(detailsTable).getByRole("columnheader", { name: "已用 Token" })).toBeInTheDocument();
    expect(within(detailsTable).getAllByText("500.00万")).toHaveLength(2);
    expect(screen.getByText("剩余 38.9%")).toBeInTheDocument();
    expect(screen.getByText("151724")).toBeInTheDocument();
    expect(screen.getByText("159869")).toBeInTheDocument();
    expect(screen.getAllByText("FREE_PACK")).toHaveLength(2);
    expect(screen.getByText("生效中")).toBeInTheDocument();
    expect(screen.getByText("待使用")).toBeInTheDocument();
    expect(screen.getByText("2071803119104245853")).toBeInTheDocument();
    expect(screen.getByText("问卷Token包")).toBeInTheDocument();
    expect(screen.getByText("已用尽")).toBeInTheDocument();
    // hybrid 模式下余额也展示。
    expect(screen.getByText("123.45 CNY")).toBeInTheDocument();
  });

  it("shows the complete Qwen Token Plan subscription and both quota windows", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const qwenAccount: ChannelAccount = {
      ...account,
      id: "account-qwen-auto",
      channel_id: "qwen",
      name: "千问 Token Plan",
      resource_mode: "token_plan",
      resource_sync_mode: "manual",
    };
    const raw = JSON.stringify({
      subscription: qwenResponse({
        specCode: "standard",
        remainingDays: 28,
        startTime: 1784512320000,
        endTime: 1787241600000,
        autoRenewFlag: false,
        status: "VALID",
      }),
      quota_config: qwenResponse({
        standard: { five_hour: 3000, weekly: 10000 },
      }),
      usage: qwenResponse({
        per5HourPercentage: 0,
        per5HourResetTime: 1785112440000,
        per1WeekPercentage: 0.789,
        per1WeekResetTime: 1785130440000,
      }),
    });

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: qwenAccount.id }}
        accounts={[qwenAccount]}
        snapshots={[{
          id: "snapshot-qwen",
          account_id: qwenAccount.id,
          balance: null,
          currency: null,
          token_pack_total: 10000,
          token_pack_used: 7890,
          token_pack_remaining: 2110,
          token_pack_expire_at: new Date(1787241600000).toISOString(),
          token_packs: null,
          raw_scraped_json: raw,
          source: "scrape",
          synced_at: "2026-07-23T05:33:04Z",
          remark: "控制台抓取",
          created_at: "2026-07-23T05:33:04Z",
          updated_at: "2026-07-23T05:33:04Z",
        }]}
        presets={[{
          ...preset,
          id: "qwen",
          name: "Qwen",
          supports_scrape_balance: true,
          supports_balance_query: false,
        }]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("个人版 Standard 套餐")).toBeInTheDocument();
    expect(screen.getByText("自动同步")).toBeInTheDocument();
    // 合并同步后 bundle 里也有按量付费数据，但 Token Plan 账号不展示余额摘要，
    // 避免两条账号记录的面板变得一模一样。
    expect(screen.queryByText("账户余额")).not.toBeInTheDocument();
    expect(screen.queryByText("未结清")).not.toBeInTheDocument();
    expect(screen.getByText("5 小时 100.0%")).toBeInTheDocument();
    expect(screen.getByText("总量 3,000 Credits")).toBeInTheDocument();
    expect(screen.getByLabelText("5 小时额度")).toBeInTheDocument();
    expect(screen.getByText("7 天 21.1%")).toBeInTheDocument();
    expect(screen.getByText("总量 10,000 Credits")).toBeInTheDocument();
    expect(screen.getByLabelText("7 天额度")).toBeInTheDocument();
    expect(screen.getAllByText("额度重置时间")).toHaveLength(2);
    expect(screen.getByText("套餐到期")).toBeInTheDocument();
    // 合并面板后「最近同步」同时出现在账户摘要卡与订阅卡：这里锁定订阅卡那一处，
    // 仍验证「套餐到期」与「最近同步」在同一格。
    const subscriptionCell = screen.getByText("套餐到期").parentElement?.parentElement;
    expect(subscriptionCell?.textContent).toContain("最近同步");
    expect(screen.queryByText("手动维护")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(onSaveAccounts).toHaveBeenCalledWith([
      expect.objectContaining({
        id: qwenAccount.id,
        resource_sync_mode: "auto",
      }),
    ]);
  });

  it("keeps Qwen free-quota data intact when saving a pay-as-you-go account in Web Host", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const onSaveBalanceSnapshot = vi.fn().mockResolvedValue(undefined);
    const qwenAccount: ChannelAccount = {
      ...account,
      id: "account-qwen-payg-web",
      channel_id: "qwen",
      name: "千问按量付费",
      resource_mode: null,
      resource_sync_mode: "auto",
      synced_models: ["qwen3.7-plus"],
      exposed_models: ["qwen3.7-plus"],
    };
    // 平台同步写入的 bundle：模型列表的「免费 / 免费剩余 …」依赖这份 raw_scraped_json。
    const raw = JSON.stringify({
      billing_amount: { data: { AvailableAmount: 92.58, SettleCurrency: "CNY" } },
      fq_instance: {
        data: {
          Data: [{
            Template: { Code: "sfm_inference_public_cn_x", Name: "qwen3.7-plus" },
            Status: "valid",
            InitCapacity: { BaseValue: 1000000, ShowUnit: "tokens", ShowValue: "1000000" },
            CurrCapacity: { BaseValue: 500000, ShowUnit: "tokens", ShowValue: "500000" },
            CurrentCycleStartTime: "Sat Aug 01 00:00:00 CST 2026",
            CurrentCycleEndTime: "Tue Sep 01 00:00:00 CST 2026",
            EndTime: "Tue Sep 01 00:00:00 CST 2026",
          }],
        },
      },
    });

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: qwenAccount.id }}
        accounts={[qwenAccount]}
        snapshots={[{
          id: "snapshot-qwen-payg",
          account_id: qwenAccount.id,
          balance: 92.58,
          currency: "CNY",
          token_pack_total: null,
          token_pack_used: null,
          token_pack_remaining: null,
          token_pack_expire_at: null,
          token_packs: null,
          raw_scraped_json: raw,
          source: "qwen_platform",
          synced_at: "2026-11-10T07:22:34Z",
          remark: "千问平台 API",
          created_at: "2026-11-10T07:22:34Z",
          updated_at: "2026-11-10T07:22:34Z",
        }]}
        presets={[{
          ...preset,
          id: "qwen",
          name: "Qwen",
          supports_scrape_balance: true,
          supports_balance_query: false,
          supports_model_list: true,
        }]}
        busy={false}
        desktopCapabilities={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={onSaveBalanceSnapshot}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // 模型勾选列表仍按免费额度标注（这是被 manual 快照覆盖后丢掉的展示）。
    expect(await screen.findByText("免费")).toBeInTheDocument();
    expect(screen.getByText(/免费剩余/)).toBeInTheDocument();
    // 按量付费账号不渲染订阅卡（即使 bundle 里带了订阅槽位）。
    expect(screen.queryByText(/个人版 .* 套餐/)).not.toBeInTheDocument();
    expect(screen.queryByText("Token Plan 订阅信息")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "保存修改" }));
    // Web Host 保存账号绝不能写 manual 余额快照，否则会覆盖 raw_scraped_json。
    expect(onSaveBalanceSnapshot).not.toHaveBeenCalled();
  });

  it("labels the monthly quota window after the Qwen console revamp", async () => {
    const qwenAccount: ChannelAccount = {
      ...account,
      id: "account-qwen-monthly",
      channel_id: "qwen",
      name: "千问 Token Plan",
      resource_mode: "token_plan",
      resource_sync_mode: "manual",
    };
    // 2026-10 控制台改版后的真实形态：额度只有 five_hour + monthly，
    // 用量只有 per1MonthPercentage。
    const raw = JSON.stringify({
      subscription: qwenResponse({ specCode: "standard", endTime: 1795000000000, status: "VALID" }),
      quota_config: qwenResponse({ standard: { five_hour: 3000, monthly: 45000 } }),
      usage: qwenResponse({ per1MonthPercentage: 0.8008054844444444, per1MonthResetTime: 1792598400000 }),
    });

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: qwenAccount.id }}
        accounts={[qwenAccount]}
        snapshots={[{
          id: "snapshot-qwen-monthly",
          account_id: qwenAccount.id,
          balance: null,
          currency: null,
          token_pack_total: null,
          token_pack_used: null,
          token_pack_remaining: null,
          token_pack_expire_at: null,
          token_packs: null,
          raw_scraped_json: raw,
          source: "scrape",
          synced_at: "2026-10-06T10:00:00Z",
          remark: "控制台抓取",
          created_at: "2026-10-06T10:00:00Z",
          updated_at: "2026-10-06T10:00:00Z",
        }]}
        presets={[{
          ...preset,
          id: "qwen",
          name: "Qwen",
          supports_scrape_balance: true,
          supports_balance_query: false,
        }]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("个人版 Standard 套餐")).toBeInTheDocument();
    // 上游不再报 5 小时用量：整块空占位（5 小时 - / 总量 - / 额度重置时间 -）都不渲染，
    // 只保留真正有数据的月额度卡片一张。
    expect(screen.queryByText("5 小时 -")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("5 小时额度")).not.toBeInTheDocument();
    expect(screen.getByText("每月 19.9%")).toBeInTheDocument();
    expect(screen.getByText("总量 45,000 Credits")).toBeInTheDocument();
    expect(screen.getByLabelText("每月额度")).toBeInTheDocument();
    expect(screen.getAllByText("额度重置时间")).toHaveLength(1);
    expect(screen.queryByText(/^7 天 /)).not.toBeInTheDocument();
  });

  it("shows balance refresh feedback in a toast", async () => {
    const user = userEvent.setup();
    const onSyncBalance = vi.fn().mockResolvedValue(undefined);
    const deepSeekAccount: ChannelAccount = { ...account, id: "account-deepseek", channel_id: "deepseek", name: "DeepSeek 主账号", resource_mode: "pay_as_you_go" };
    const deepSeekPreset: ChannelPreset = { ...preset, id: "deepseek", name: "DeepSeek", supports_balance_query: true };
    const syncedAt = "2026-07-23T04:35:26Z";

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: deepSeekAccount.id }}
        accounts={[deepSeekAccount]}
        snapshots={[{
          id: "snapshot-deepseek",
          account_id: deepSeekAccount.id,
          balance: 88.5,
          currency: "CNY",
          token_pack_total: null,
          token_pack_used: null,
          token_pack_remaining: null,
          token_pack_expire_at: null,
          source: "sync",
          synced_at: syncedAt,
          remark: "官方余额接口同步",
          created_at: syncedAt,
          updated_at: syncedAt,
        }]}
        presets={[deepSeekPreset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={onSyncBalance}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByText("88.50 CNY")).toBeInTheDocument();
    expect(screen.getByText(`最近同步：${formatFullTimestamp(syncedAt, "zh-CN")}`)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /刷新/ }));
    expect(onSyncBalance).toHaveBeenCalledWith(deepSeekAccount.id);
    expect(await screen.findByText("余额已同步")).toBeInTheDocument();
  });

  it("distinguishes an unlimited OpenRouter API key from an unsynchronized account balance", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const onSyncBalance = vi.fn().mockResolvedValue({
      balance: null,
      currency: "USD",
      is_available: true,
      error: null,
    });
    const openRouterAccount: ChannelAccount = {
      ...account,
      id: "account-openrouter",
      channel_id: "openrouter",
      name: "OpenRouter 主账号",
      resource_mode: "pay_as_you_go",
      management_key: null,
    };
    const openRouterPreset: ChannelPreset = {
      ...preset,
      id: "openrouter",
      name: "OpenRouter",
      supports_balance_query: true,
    };
    const syncedAt = "2026-08-10T04:55:17Z";

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: openRouterAccount.id }}
        accounts={[openRouterAccount]}
        snapshots={[{
          id: "snapshot-openrouter",
          account_id: openRouterAccount.id,
          balance: null,
          currency: "USD",
          token_pack_total: null,
          token_pack_used: null,
          token_pack_remaining: null,
          token_pack_expire_at: null,
          source: "sync",
          synced_at: syncedAt,
          remark: "OpenRouter API Key 限额同步",
          created_at: syncedAt,
          updated_at: syncedAt,
        }]}
        presets={[openRouterPreset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={onSyncBalance}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByLabelText("Management Key")).toHaveAttribute("type", "password");
    expect(screen.getAllByRole("link", { name: /前往查看/ })).toEqual(expect.arrayContaining([
      expect.objectContaining({ href: "https://openrouter.ai/settings/management-keys" }),
    ]));
    expect(screen.getByText("API Key 限额")).toBeInTheDocument();
    expect(screen.getByText("未设置 Key 限额")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /刷新/ }));
    expect(await screen.findByText("Key 限额状态已同步")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Management Key"), "sk-or-management");
    expect(screen.getByText("账户 Credits")).toBeInTheDocument();
    expect(screen.getByText("保存后自动同步")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /刷新/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(onSaveAccounts).toHaveBeenCalledWith([
      expect.objectContaining({ management_key: "sk-or-management" }),
    ]);
  });

  it("fills Token Plan endpoints when selecting the Qwen subscription mode", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const onSaveBalanceSnapshot = vi.fn().mockResolvedValue(undefined);
    const qwenPreset = {
      id: "qwen",
      name: "Qwen",
      openai_base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url: "https://dashscope.aliyuncs.com/apps/anthropic",
    } as ChannelPreset;

    render(
      <AccountActionOverlay
        request={{ kind: "create", channelId: "qwen" }}
        accounts={[]}
        snapshots={[]}
        presets={[qwenPreset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={onSaveBalanceSnapshot}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("新增渠道账号")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("请输入渠道 API Key"), "sk-sp-test");
    await user.click(screen.getByRole("button", { name: /Token Plan/ }));
    expect(screen.getByText("Token Plan 订阅信息")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存账号" }));

    expect(onSaveAccounts).toHaveBeenCalledWith([expect.objectContaining({
      channel_id: "qwen",
      api_key: "sk-sp-test",
      resource_mode: "token_plan",
      resource_sync_mode: "auto",
      base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
    })]);
    // Token Plan 额度只在官方控制台查看，本地不保存资源快照
    expect(onSaveBalanceSnapshot).not.toHaveBeenCalled();
  });

  it("creates a Qwen API pay-as-you-go account by default without Token Plan endpoint overrides", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const onSaveBalanceSnapshot = vi.fn().mockResolvedValue(undefined);
    const qwenPreset = {
      id: "qwen",
      name: "Qwen",
      openai_base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url: "https://dashscope.aliyuncs.com/apps/anthropic",
      supports_scrape_balance: true,
    } as ChannelPreset;

    render(
      <AccountActionOverlay
        request={{ kind: "create", channelId: "qwen" }}
        accounts={[]}
        snapshots={[]}
        presets={[qwenPreset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={onSaveBalanceSnapshot}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("新增渠道账号")).toBeInTheDocument();
    // 默认资源模式为 API 按量付费，同时提供 Token Plan 订阅选项。
    expect(screen.getByRole("button", { name: /API 按量付费/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Token Plan/ })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("请输入渠道 API Key"), "sk-test");
    await user.click(screen.getByRole("button", { name: "保存账号" }));

    expect(onSaveAccounts).toHaveBeenCalledWith([expect.objectContaining({
      channel_id: "qwen",
      api_key: "sk-test",
      resource_mode: "pay_as_you_go",
      resource_sync_mode: "auto",
      base_url_override: null,
      anthropic_base_url_override: null,
    })]);
    // API 按量付费由福利页控制台自动同步（余额 + 免费额度），不保存本地资源快照。
    expect(onSaveBalanceSnapshot).not.toHaveBeenCalled();
  });

  it("shows the ChatGPT authorization panel instead of the API-key form for a chatgpt create", async () => {
    const user = userEvent.setup();
    const onAuthorizeChatGpt = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountActionOverlay
        request={{ kind: "create", channelId: "chatgpt" }}
        accounts={[]}
        snapshots={[]}
        presets={[]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
        onAuthorizeChatGpt={onAuthorizeChatGpt}
      />,
    );

    expect(await screen.findByText("ChatGPT 账号授权")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    expect(document.querySelector('img[src="/icons/lobe/openai.svg"]')).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "授权登录" })).toBeEnabled();
    // 非表单创建：没有 API Key 输入，也没有保存按钮。
    expect(screen.queryByPlaceholderText("请输入渠道 API Key")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存账号" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "授权登录" }));
    expect(onAuthorizeChatGpt).toHaveBeenCalledTimes(1);
  });

  it("shows the Antigravity authorization panel instead of the API-key form for a antigravity create", async () => {
    const user = userEvent.setup();
    const onAuthorizeAntigravity = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountActionOverlay
        request={{ kind: "create", channelId: "antigravity" }}
        accounts={[]}
        snapshots={[]}
        presets={[]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
        onAuthorizeAntigravity={onAuthorizeAntigravity}
      />,
    );

    expect(await screen.findByText("Antigravity 账号授权")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findByText("Antigravity 账号授权")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "授权登录" })).toBeEnabled();
    // 非表单创建：没有 API Key 输入，也没有保存按钮。
    expect(screen.queryByPlaceholderText("请输入渠道 API Key")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存账号" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "授权登录" }));
    expect(onAuthorizeAntigravity).toHaveBeenCalledTimes(1);
  });

  it("keeps the saved resource mode and Token Plan endpoints immutable while editing", async () => {
    const user = userEvent.setup();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
    const planAccount: ChannelAccount = {
      ...account,
      id: "account-qwen-plan",
      channel_id: "qwen",
      name: "千问 Token Plan",
      resource_mode: "token_plan",
      base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
    };
    const qwenPreset = {
      id: "qwen",
      name: "Qwen",
      openai_base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url: "https://dashscope.aliyuncs.com/apps/anthropic",
    } as ChannelPreset;

    render(
      <AccountActionOverlay
        request={{ kind: "edit", accountId: planAccount.id }}
        accounts={[planAccount]}
        snapshots={[]}
        presets={[qwenPreset]}
        busy={false}
        onClose={vi.fn()}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText("Token Plan 订阅信息")).toBeInTheDocument();
    expect(screen.getByText("计费模式")).toBeInTheDocument();
    expect(screen.getByText("Token Plan")).toBeInTheDocument();
    expect(screen.getByText("创建后不可修改")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /API 按量付费/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(onSaveAccounts).toHaveBeenCalledWith([expect.objectContaining({
      id: planAccount.id,
      resource_mode: "token_plan",
      base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      anthropic_base_url_override: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
    })]);
  });

  it("confirms deletion without opening an account-list drawer", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();

    render(
      <AccountActionOverlay
        request={{ kind: "delete", accountId: account.id }}
        accounts={[account]}
        snapshots={[]}
        presets={[preset]}
        busy={false}
        onClose={onClose}
        onSaveAccounts={onSaveAccounts}
        onTestConnection={vi.fn().mockResolvedValue(undefined)}
        onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
        onSyncBalance={vi.fn().mockResolvedValue(undefined)}
        onScrape={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.queryByText(/^渠道账号$/)).not.toBeInTheDocument();
    expect(screen.getByText("确认删除账号")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认删除" }));

    expect(onSaveAccounts).toHaveBeenCalledWith([]);
    expect(onClose).toHaveBeenCalled();
  });
});

function qwenResponse(data: Record<string, unknown>) {
  return { data: { DataV2: { data: { data } } } };
}

it("creates a ChatGPT API account using a project key independently of subscription OAuth", async () => {
  const user = userEvent.setup();
  const onSaveAccounts = vi.fn().mockResolvedValue(undefined);
  render(<AccountActionOverlay
    request={{ kind: "create", channelId: "openai-api" }} accounts={[]} snapshots={[]}
    presets={[{ ...preset, id: "openai-api", name: "ChatGPT API", vendor: "openai",
      openai_base_url: "https://api.openai.com/v1", supported_protocols: ["openai", "responses"],
      supports_model_list: true, supports_scrape_balance: false, platform_url: "https://platform.openai.com/api-keys" }]}
    busy={false} onClose={vi.fn()} onSaveAccounts={onSaveAccounts}
    onTestConnection={vi.fn().mockResolvedValue(undefined)} onSaveBalanceSnapshot={vi.fn().mockResolvedValue(undefined)}
    onSyncBalance={vi.fn().mockResolvedValue(undefined)} onScrape={vi.fn().mockResolvedValue(undefined)}
  />);
  expect(await screen.findByLabelText("API Key")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "授权登录" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("货币")).toHaveValue("USD");
  expect(screen.queryByRole("button", { name: "立即刷新" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "查看 API 额度" })).toHaveAttribute("href", "https://platform.openai.com/settings/organization/billing/overview");
  await user.type(screen.getByLabelText("API Key"), "sk-project-test");
  await user.click(screen.getByRole("button", { name: "保存账号" }));
  expect(onSaveAccounts).toHaveBeenCalledWith([expect.objectContaining({ channel_id: "openai-api", api_key: "sk-project-test", exposed_models: null, resource_sync_mode: "manual" })]);
});

it("sends a complete snapshot payload (raw_scraped_json) when saving a manual balance", async () => {
  const user = userEvent.setup();
  const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
  const onSaveBalanceSnapshot = vi.fn().mockResolvedValue(undefined);
  const deepseekPreset = {
    id: "deepseek",
    name: "DeepSeek",
    openai_base_url: "https://api.deepseek.com/v1",
    anthropic_base_url: "https://api.deepseek.com/anthropic",
  } as ChannelPreset;

  render(
    <AccountActionOverlay
      request={{ kind: "create", channelId: "deepseek" }}
      accounts={[]}
      snapshots={[]}
      presets={[deepseekPreset]}
      busy={false}
      onClose={vi.fn()}
      onSaveAccounts={onSaveAccounts}
      onTestConnection={vi.fn().mockResolvedValue(undefined)}
      onSaveBalanceSnapshot={onSaveBalanceSnapshot}
      onSyncBalance={vi.fn().mockResolvedValue(undefined)}
      onScrape={vi.fn().mockResolvedValue(undefined)}
    />,
  );

  expect(await screen.findByText("新增渠道账号")).toBeInTheDocument();
  await user.type(screen.getByLabelText("API Key"), "sk-deepseek-test");
  await user.type(screen.getByLabelText("账户余额"), "12.5");
  await user.click(screen.getByRole("button", { name: "保存账号" }));

  expect(onSaveAccounts).toHaveBeenCalled();
  expect(onSaveBalanceSnapshot).toHaveBeenCalledWith(expect.objectContaining({
    balance: 12.5,
    source: "manual",
    // Node Host `AccountBalanceSnapshot` 无 默认值：手动快照必须显式带 null，
    // 否则 Web Host 会报 `missing field raw_scraped_json`。
    raw_scraped_json: null,
  }));
});

it("shows the real message when a command rejects with a plain AppError object", async () => {
  const user = userEvent.setup();
  const message = "参数 snapshot: missing field raw_scraped_json";
  const deepseekAccount = {
    ...account,
    id: "account-deepseek",
    channel_id: "deepseek",
    resource_mode: "pay_as_you_go",
    resource_sync_mode: "manual",
  } as ChannelAccount;
  const deepseekPreset = {
    id: "deepseek",
    name: "DeepSeek",
    openai_base_url: "https://api.deepseek.com/v1",
  } as ChannelPreset;
  render(
    <AccountActionOverlay
      request={{ kind: "edit", accountId: deepseekAccount.id }}
      accounts={[deepseekAccount]}
      snapshots={[]}
      presets={[deepseekPreset]}
      busy={false}
      onClose={vi.fn()}
      onSaveAccounts={vi.fn().mockResolvedValue(undefined)}
      onTestConnection={vi.fn().mockResolvedValue(undefined)}
      // Web Host 命令失败是普通对象 {code,message}，不是 Error 实例。
      onSaveBalanceSnapshot={vi.fn().mockRejectedValue({ code: "account_balance_save_failed", message, retryable: false })}
      onSyncBalance={vi.fn().mockResolvedValue(undefined)}
      onScrape={vi.fn().mockResolvedValue(undefined)}
    />,
  );

  expect(await screen.findByText("编辑 DeepSeek 渠道账号")).toBeInTheDocument();
  await user.type(screen.getByLabelText("账户余额"), "12.5");
  await user.click(screen.getByRole("button", { name: "保存修改" }));

  expect(await screen.findByText(/保存失败：参数 snapshot: missing field/)).toBeInTheDocument();
  expect(screen.queryByText(/\[object Object\]/)).not.toBeInTheDocument();
});

it("lets a Friday account select and save its synced decision model using the workspace URL", async () => {
  const user = userEvent.setup();
  const friday = {
    ...account,
    name: "Friday",
    channel_id: "custom",
    base_url_override: null,
    workspace_default_base_url: "https://oneai.example/v1",
    synced_models: ["decision-model", "decision-model-preview", "doubao-seed-2.1-lite", "glm-5.4"],
    exposed_models: [],
  } as ChannelAccount;
  const onSaveAccounts = vi.fn<(accounts: ChannelAccount[]) => Promise<void>>().mockResolvedValue();
  render(
    <AccountActionOverlay
      request={{ kind: "edit", accountId: friday.id }}
      accounts={[friday]}
      snapshots={[]}
      presets={[{
        ...preset, id: "custom", vendor: "custom", name: "自定义渠道", openai_base_url: "",
        supports_model_list: true, supported_protocols: ["openai", "responses", "images", "systemone"],
      }]}
      busy={false}
      desktopCapabilities={false}
      onClose={vi.fn()}
      onSaveAccounts={onSaveAccounts}
      onTestConnection={vi.fn()}
      onSaveBalanceSnapshot={vi.fn()}
      onSyncBalance={vi.fn()}
      onScrape={vi.fn()}
    />,
  );
  const row = (await screen.findByText("decision-model", { exact: true })).closest("label")!;
  const checkbox = within(row).getByRole("checkbox");
  expect(checkbox).toBeEnabled();
  await user.click(screen.getByText("decision-model", { exact: true }));
  expect(checkbox).toBeChecked();
  for (const model of ["doubao-seed-2.1-lite", "glm-5.4"]) {
    const name = screen.getByText(model, { exact: true });
    expect(within(name.closest("label")!).getByRole("checkbox")).toBeEnabled();
    await user.click(name);
  }
  await user.click(screen.getByRole("button", { name: "保存修改" }));
  expect(onSaveAccounts).toHaveBeenCalledWith([expect.objectContaining({
    exposed_models: ["decision-model", "doubao-seed-2.1-lite", "glm-5.4"],
  })]);
});

it("keeps OpenAI billing credentials out of model account saves and shows the server estimate", async () => {
  const user = userEvent.setup();
  const saved = { accountId: account.id, cost: 3.5, estimate: 6.5, openingBalance: 10,
    startDate: "2025-01-01", asOf: "2025-01-10T12:00:00Z" };
  const list = vi.spyOn(accountCommands, "listOpenAiCosts").mockResolvedValue([]);
  const query = vi.spyOn(accountCommands, "queryOpenAiCosts").mockImplementation(async () => {
    list.mockResolvedValue([saved]);
    return saved;
  });
  const save = vi.fn().mockResolvedValue(undefined);
  const snapshot = vi.fn().mockResolvedValue(undefined);
  try {
    render(<AccountActionOverlay request={{ kind: "edit", accountId: account.id }}
      accounts={[{ ...account, channel_id: "openai-api", resource_mode: "pay_as_you_go" }]} snapshots={[]}
      presets={[{ ...preset, id: "openai-api", name: "ChatGPT API", supports_balance_query: false }]}
      busy={false} onClose={vi.fn()} onSaveAccounts={save} onSaveBalanceSnapshot={snapshot}
      onTestConnection={vi.fn()} onSyncBalance={vi.fn()} onScrape={vi.fn()} />);
    const adminKey = await screen.findByLabelText("Admin API Key");
    expect(screen.getByText("Admin API Key（可选）")).toBeInTheDocument();
    await user.type(adminKey, "secret-admin");
    fireEvent.change(screen.getByLabelText("起算日（UTC）"), { target: { value: saved.startDate } });
    await user.type(screen.getByPlaceholderText("留空仅查消费"), "10");
    await user.click(screen.getByRole("button", { name: "查询并保存" }));
    expect(query).toHaveBeenCalledWith({ accountId: account.id, startDate: saved.startDate, openingBalance: 10, adminKey: "secret-admin" });
    expect(await screen.findByText(/6\.50/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "立即刷新" })).toBeInTheDocument();
    expect(screen.getByText("自动同步")).toBeInTheDocument();
    expect(screen.getByLabelText("Admin API Key")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(save).toHaveBeenCalled();
    expect(JSON.stringify(save.mock.calls)).not.toContain("secret-admin");
    expect(snapshot).not.toHaveBeenCalled();
  } finally {
    list.mockRestore();
    query.mockRestore();
  }
});

it("only removes saved OpenAI billing credentials after confirmation in advanced settings", async () => {
  const user = userEvent.setup();
  const list = vi.spyOn(accountCommands, "listOpenAiCosts").mockResolvedValue([{
    accountId: account.id, cost: 3.5, estimate: 6.5, openingBalance: 10,
    startDate: "2025-01-01", asOf: "2025-01-10T12:00:00Z",
  }]);
  const clear = vi.spyOn(accountCommands, "clearOpenAiCosts").mockImplementation(async () => {
    list.mockResolvedValue([]);
  });
  try {
    render(<AccountActionOverlay request={{ kind: "edit", accountId: account.id }}
      accounts={[{ ...account, channel_id: "openai-api", resource_mode: "pay_as_you_go" }]} snapshots={[]}
      presets={[{ ...preset, id: "openai-api", name: "ChatGPT API", supports_balance_query: false }]}
      busy={false} onClose={vi.fn()} onSaveAccounts={vi.fn()} onSaveBalanceSnapshot={vi.fn()}
      onTestConnection={vi.fn()} onSyncBalance={vi.fn()} onScrape={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "立即刷新" })).toBeInTheDocument();
    expect(screen.queryByText("移除管理密钥")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /高级设置/ }));
    await user.click(screen.getByRole("button", { name: "移除管理密钥" }));
    expect(await screen.findByText("删除管理密钥和费用记录？")).toBeInTheDocument();
    expect(clear).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确定" }));
    expect(clear).toHaveBeenCalledWith(account.id);
    await waitFor(() => expect(screen.queryByText("移除管理密钥")).not.toBeInTheDocument());
    expect(screen.queryByText("立即刷新")).not.toBeInTheDocument();
  } finally {
    list.mockRestore();
    clear.mockRestore();
  }
});
