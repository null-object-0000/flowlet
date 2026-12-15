import { useQuery } from "@tanstack/react-query";
import { Button, SideSheet } from "@douyinfe/semi-ui-19";
import { useNavigate } from "react-router-dom";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { invokeCommand } from "../../platform/host/client";
import { useModelPriceCurrencyLookup } from "../usage/useModelPriceCurrencies";
import { formatMultiCurrencyCost } from "../../shared/formatters/cost";
import { APP_OVERLAY_Z_INDEX } from "../../shared/ui/overlayLayers";
import { useLatestBalanceSnapshots } from "../channel-accounts/useLatestBalanceSnapshots";
import type { ChannelAccount } from "../../domains/account/types";
import { agentSessionLabel, type AgentSessionType } from "../../domains/agent-session/types";
import styles from "./Activity.module.css";

type Sample = { id: string; requests: number; successes: number; failures: number; latency: number | null; status: number | null; last: string };
type Task = { agent: AgentSessionType | null; id: string | null; requests: number; errors: number; tokens: number | null; measured: number; costs: Array<{upstream_model:string|null; amount:number|null}>; priced: number; peak: number | null; retries: number; last: string };

function useActivity<S extends "models" | "accounts" | "tasks">(scope: S) {
  return useQuery({
    queryKey: ["recent_activity", scope],
    queryFn: () => invokeCommand<Array<S extends "tasks" ? Task : Sample>>("recent_activity", { scope }),
    staleTime: 30000, refetchInterval: 60000, retry: false,
  });
}

function Metrics({ row }: { row: Sample }) {
  const { t } = useAppPreferences();
  return <div className={styles.metrics}>
    <div><small>{t("成功率")}</small><b>{(row.successes * 100 / row.requests).toFixed(1)}%</b></div>
    <div><small>{t("平均耗时")}</small><b>{row.latency == null ? "—" : row.latency + " ms"}</b></div>
    <div><small>{t("连续失败")}</small><b>{row.failures}</b></div>
  </div>;
}

function State({ query }: { query: { isError: boolean; isLoading: boolean; refetch: () => unknown } }) {
  const { t } = useAppPreferences();
  return <span className={styles.note}>{query.isError ? <Button size="small" onClick={() => query.refetch()}>{t("加载失败，重试")}</Button>
    : t(query.isLoading ? "正在加载…" : "近 24 小时暂无请求")}</span>;
}

export function ModelActivity({ id }: { id: string }) {
  const q = useActivity("models");
  const { t } = useAppPreferences();
  const row = q.data?.find(x => x.id === id);
  return row ? <><small className={styles.note}>{t("近 24 小时")} · {row.requests} {t("次请求")} · {t("最终结果")}</small><Metrics row={row} /></> : <State query={q} />;
}

export function HealthSheet({ accounts, close }: { accounts: ChannelAccount[]; close: () => void }) {
  const q = useActivity("accounts");
  const balances = useLatestBalanceSnapshots(accounts.length > 0);
  const { t } = useAppPreferences();
  const navigate = useNavigate();
  const rows = accounts.map(account => {
    const row = q.data?.find(x => x.id === account.id);
    const balance = balances.data?.find(x => x.account_id === account.id);
    const warnings: string[] = [];
    if (!account.enabled) warnings.push("已停用");
    else {
      if (account.credential_status === "invalid_key" || !account.api_key.trim()) warnings.push("请更新凭据");
      if (balance?.balance != null && balance.balance <= 0) warnings.push("余额不足");
      if (balance?.token_pack_remaining != null && balance.token_pack_remaining <= 0) warnings.push("套餐已耗尽");
      else if (balance?.token_pack_total && balance.token_pack_remaining != null && balance.token_pack_remaining / balance.token_pack_total <= .1) warnings.push("套餐剩余 ≤ 10%");
      if (row?.failures) warnings.push(row.status === 429 ? "请求受限，请核对配额和重置时间" :
        row.status === 401 || row.status === 403 ? "检查凭据和模型权限" : "最近请求失败");
    }
    return { account, row, warnings, balance, priority: !account.enabled ? 0 : warnings.length ? 2 : 1 };
  }).sort((a,b) => b.priority - a.priority);
  return <SideSheet visible title={t("账号健康")} width="min(540px, 96vw)" onCancel={close} zIndex={APP_OVERLAY_Z_INDEX.sideSheet}>
    <p className={styles.note}>{t("近 24 小时 · 按路由尝试统计，包含回退前的失败。余额取最近快照。")}</p>
    {balances.isError && <State query={balances} />}
    {!rows.length && t("暂无账号")}
    {rows.map(({account, row, warnings, balance}) => <article className={styles.row} key={account.id}>
      <div className={styles.line}><strong>{account.name}</strong>{warnings.map(w => <mark key={w}>{t(w)}</mark>)}</div>
      {row ? <><Metrics row={row} /><small>{row.requests} {t("次尝试")} · {row.last} UTC · {row.status ?? "—"}</small></> : <State query={q} />}
      {balance && <small>{t("余额")} {balance.balance ?? "—"} {balance.currency} · {t("套餐剩余")} {balance.token_pack_remaining ?? "—"} · {balance.synced_at ?? balance.updated_at}</small>}
      <div className={styles.line}>
        <Button size="small" onClick={() => navigate("/?account=" + encodeURIComponent(account.id))}>{t("编辑账号")}</Button>
        <Button size="small" theme="borderless" onClick={() => navigate("/logs?account=" + encodeURIComponent(account.id))}>{t("查看请求")}</Button>
      </div>
    </article>)}
  </SideSheet>;
}

export function TaskSheet({ close }: { close: () => void }) {
  const q = useActivity("tasks");
  const { t } = useAppPreferences();
  const navigate = useNavigate();
  const { modelCurrencyOf } = useModelPriceCurrencyLookup();
  function cost(row: Task) {
    const totals: Record<string, number> = Object.create(null);
    for (const part of row.costs) {
      const currency = modelCurrencyOf({ upstream_model: part.upstream_model, estimated_cost_currency: null });
      totals[currency] = (totals[currency] ?? 0) + (part.amount ?? 0);
    }
    return row.priced ? formatMultiCurrencyCost(totals, 4) : "—";
  }
  const max = Math.max(1, ...(q.data ?? []).filter(row => row.agent).map(row => row.tokens ?? 0));
  const openRequests = (row: Task) => {
    const end = Date.now();
    const params = new URLSearchParams({ startAt: new Date(end - 86400000).toISOString(), endAt: new Date(end).toISOString() });
    if (row.id) params.set("search", row.id);
    else params.set("session", "unassigned");
    navigate("/logs?" + params);
  };
  return <SideSheet visible title={t("任务消耗")} width="min(560px, 96vw)" onCancel={close} zIndex={APP_OVERLAY_Z_INDEX.sideSheet}>
    <p className={styles.note}>{t("本机近 24 小时 · 按直属父会话归组，显示 Token 消耗最高的 100 项。仅统计代理观测到的请求。")}</p>
    {!q.data?.length && <State query={q} />}
    {q.data?.map(row => <article key={JSON.stringify([row.agent,row.id])} className={styles.row}>
      <div className={styles.line}><strong>{row.agent ? agentSessionLabel(row.agent) : t("未归属任务")} · {row.last} UTC</strong>
        {row.agent && row.measured >= 5 && row.peak && row.tokens && row.peak * row.measured >= row.tokens * 3 ? <mark>{t("单次峰值 ≥ 均值 3 倍")}</mark> : null}
        {row.errors > 0 && <mark>{row.errors} {t("次失败")}</mark>}
      </div>
      <small>{row.id ?? t("缺少 Agent 类型或会话 ID，以下为未归属请求合计。")}</small>
      {row.agent && <div className={styles.track}><div style={{width: 100 * (row.tokens ?? 0) / max + "%"}} /></div>}
      <div className={styles.line}><strong>{row.tokens?.toLocaleString() ?? "—"} Token</strong>
        {t("预估费用")} {cost(row)}
        <Button size="small" onClick={() => openRequests(row)}>{t("查看请求")}</Button></div>
      <small>{row.requests} {t("次请求")} · {row.retries} {t("次发生回退")} · {t("单次峰值")} {row.peak?.toLocaleString() ?? "—"} · {t("已计价")} {row.priced}/{row.requests}</small>
    </article>)}
  </SideSheet>;
}
