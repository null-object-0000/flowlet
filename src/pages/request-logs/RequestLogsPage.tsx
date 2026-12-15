import { usePageMemory, usePageScroll } from "../../shared/ui/usePageMemory";
import { useEffect, useState } from "react";
import { Button, Pagination, Toast, Tooltip } from "@douyinfe/semi-ui-19";
import { IconDelete } from "@douyinfe/semi-icons";
import { useLocation, useNavigate } from "react-router-dom";
import { DEFAULT_REQUEST_LOG_FILTER, type RequestLogFilter, type RequestLogRow, type RequestLogStatusFilter, type RequestLogTimeRange } from "../../domains/request-log/types";
import { ClearRequestLogsModal } from "../../features/request-logs/ClearRequestLogsModal";
import { RequestLogDetailSideSheet } from "../../features/request-logs/RequestLogDetailSideSheet";
import { calculateCacheHitRate, calculateOutputTokenRate, formatDuration, formatPercentage, formatTokenRate, isSuccessfulLog, safeLogText } from "../../features/request-logs/logPresentation";
import { useRequestLogActions, useRequestLogChannelAccounts, useRequestLogClients, useRequestLogModels, useRequestLogs } from "../../features/request-logs/useRequestLogs";
import { DesktopFilterToolbarView, RequestLogsView, type RequestLogsRowModel } from "@flowlet/product-ui";
import { TokenBreakdownTooltip } from "../../shared/ui/TokenBreakdownTooltip";
import { CostBreakdownTooltip } from "../../shared/ui/CostBreakdownTooltip";
import { CompactNumber } from "../../shared/ui/CompactNumber";
import { PageHeader } from "../../shared/ui/PageHeader";
import { RefreshControl } from "../../shared/ui/RefreshControl";
import { useRefreshControl } from "../../shared/ui/useRefreshControl";
import styles from "./RequestLogsPage.module.css";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { formatCostCny } from "../../shared/formatters/cost";
import { formatTimestamp } from "../../shared/formatters/datetime";
import { formatCompactNumber, formatInteger } from "../../shared/formatters/number";
import { TimePresetSelect, TimeScopeControl } from "../../shared/ui/TimeScopeControl";
import { useResponsiveTablePageSize } from "../../shared/ui/useResponsiveTablePageSize";

import { errorMessage } from "../../shared/errors/AppError";
const TIME_OPTIONS: Array<{ value: RequestLogTimeRange; label: string }> = [
  { value: "1h", label: "最近 1 小时" },
  { value: "6h", label: "最近 6 小时" },
  { value: "today", label: "今天" },
  { value: "7d", label: "最近 7 天" },
  { value: "all", label: "全部时间" },
];

export function RequestLogsPage() {
  const { language, t } = useAppPreferences();
  const location = useLocation();
  const navigate = useNavigate();
  usePageScroll();
  const [filter, setFilter] = usePageMemory<RequestLogFilter>("logFilter", () => linkedFilter(location.search));
  const [searchDraft, setSearchDraft] = useState(filter.search);
  const [entry, setEntry] = useState(location.search);
  const refresh = useRefreshControl({ intervalMs: 5_000 });
  // 打开时固定这一页的顺序，实时刷新插入的新请求不会打断连续查看。
  const [selection, setSelection] = usePageMemory<{ ids: string[]; index: number } | null>("logSelection", null);
  const selectedRequestId = selection?.ids[selection.index];
  const [clearOpen, setClearOpen] = useState(false);
  const [clientSelectValue, setClientSelectValue] = useState(filter.clientId || "__all__");
  const { bodyRef, pageSize } = useResponsiveTablePageSize({ rowHeight: 45, initialPageSize: DEFAULT_REQUEST_LOG_FILTER.pageSize });
  const logs = useRequestLogs(filter, refresh.autoRefresh);
  const models = useRequestLogModels();
  const clients = useRequestLogClients();
  const channelAccounts = useRequestLogChannelAccounts();
  const actions = useRequestLogActions();
  const page = logs.data;
  const summary = page?.summary;
  const publicModels = models.data?.publicModels ?? [];
  const upstreamModels = models.data?.upstreamModels ?? [];
  const filterChannels = channelAccounts.data?.channels ?? [];
  const filterAccounts = channelAccounts.data?.accounts ?? [];
  // 一个下拉同时承载渠道与账号两种粒度：账号是更窄的筛选，两者同时有值时以账号为准。
  const channelAccountValue = filter.accountId
    ? `account:${filter.accountId}`
    : filter.channelId
      ? `channel:${filter.channelId}`
      : "__all__";

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const search = searchDraft.trim();
      setFilter((current) => current.search === search ? current : { ...current, search, page: 1 });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  // 详情弹窗内的会话 ID 链接会写入 location.search（HashRouter 下走
  // history.pushState，不会触发 hashchange），所以这里监听 react-router 的
  // location 对象来同步搜索词。这样同页点击会话 ID 链接也能立即触发筛选。
  useEffect(() => {
    if (entry === location.search) return;
    setEntry(location.search);
    const next = linkedFilter(location.search);
    setFilter({ ...next, pageSize });
    setClientSelectValue("__all__");
    setSearchDraft(next.search);
  }, [location.search, entry, pageSize]);

  useEffect(() => {
    setFilter((current) => current.pageSize === pageSize ? current : {
      ...current,
      page: Math.floor(((current.page - 1) * current.pageSize) / pageSize) + 1,
      pageSize,
    });
  }, [pageSize]);

  const apply = (patch: Partial<RequestLogFilter>) => setFilter((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));

  const cleanup = async (keepDays: number) => {
    try {
      const [deletedLogs, deletedUsage] = await actions.cleanup.mutateAsync(keepDays);
      setClearOpen(false);
      Toast.success(t("已清理 {logs} 条请求日志、{usage} 条用量记录", { logs: deletedLogs, usage: deletedUsage }));
    } catch (error) {
      Toast.error(t("日志清理失败：{message}", { message: safeLogText(errorMessage(error)) }));
    }
  };

  return (
    <main className={styles.page}>
      <PageHeader title={t("请求日志")} subtitle={t("查看代理服务的实时请求、模型路由和 Token 消耗")}>
        <TimeScopeControl>
          {filter.sessionStatus === "unassigned" && <Button size="small" onClick={() => apply({ sessionStatus: "all" })}>{t("未归属任务")} ×</Button>}
          {filter.startAt ? <Button size="small" onClick={() => apply({ startAt: "", endAt: "", timeRange: "all" })}>
            {new Date(filter.startAt).toLocaleString(language)} – {new Date(filter.endAt).toLocaleString(language)} ×
          </Button> : <TimePresetSelect
            value={filter.timeRange}
            options={TIME_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
            onChange={(timeRange) => apply({ timeRange })}
            ariaLabel={t("时间范围")}
          />}
        </TimeScopeControl>
        <RefreshControl
          autoRefresh={refresh.autoRefresh}
          onToggleAutoRefresh={refresh.toggleAutoRefresh}
          isFetching={logs.isFetching}
          lastUpdatedAt={logs.dataUpdatedAt}
          intervalMs={refresh.intervalMs}
          onRefresh={() => void logs.refetch()}
          language={language}
          t={t}
        />
      </PageHeader>

      {logs.isError ? <div className={styles.error}><span><strong>{t("请求日志加载失败")}</strong>{safeLogText(logs.error.message)}</span><Button onClick={() => void logs.refetch()}>{t("重试")}</Button></div> : null}

      <RequestLogsView
        stats={[
          { key: "success", label: t("成功率"), value: formatRate(summary?.successCount, summary?.requestCount), hint: t("当前筛选范围"), success: true },
          { key: "duration", label: t("平均总耗时"), value: formatDuration(summary?.averageDurationMs ?? null), hint: `TTFT ${formatDuration(summary?.averageTtftMs ?? null)}` },
          { key: "rate", label: t("平均输出速率"), value: formatTokenRate(summary?.averageOutputTokensPerSecond), hint: t("从首 Token 到完成") },
          { key: "tokens", label: t("Token 消耗"), value: formatCompactNumber(summary?.knownTokens, language), hint: t("缓存命中率 {rate}", { rate: formatPercentage(summary?.cacheHitRate) }) },
        ]}
        rows={toRequestLogRowModels(page?.rows ?? [], language, t)}
        loading={!logs.isError && logs.isLoading}
        loadingRowCount={filter.pageSize}
        bodyRef={bodyRef}
        renderToken={(_, index) => {
          const row = (page?.rows ?? [])[index];
          if (!row) return <span>—</span>;
          return (
            <TokenBreakdownTooltip
              language={language}
              t={t}
              tokens={{
                total: row.total_tokens,
                input: row.input_tokens,
                cachedInput: row.input_cached_tokens,
                uncachedInput: row.input_uncached_tokens,
                output: row.output_tokens,
                cacheHitRate: calculateCacheHitRate(row),
              }}
            >
              <CompactNumber className={styles.tokenTotal} value={row.total_tokens} language={language} />
            </TokenBreakdownTooltip>
          );
        }}
        renderCost={(_, index) => {
          const row = (page?.rows ?? [])[index];
          if (!row) return <span>—</span>;
          return (
            <CostBreakdownTooltip
              t={t}
              total={row.estimated_cost}
              inputUncached={row.estimated_input_uncached_cost}
              inputCached={row.estimated_input_cached_cost}
              inputCacheWrite={row.estimated_input_cache_write_cost}
              output={row.estimated_output_cost}
              currency="CNY"
            >
              <span className={styles.tokenTotal}>{formatCostCny(row.estimated_cost)}</span>
            </CostBreakdownTooltip>
          );
        }}
        labels={{
          time: t("时间"),
          client: t("客户端"),
          modelInterface: t("模型 / 接口"),
          channelAccount: t("渠道 / 账号"),
          status: t("状态"),
          performance: t("性能"),
          token: "Token",
          cost: t("费用"),
          stream: t("流式"),
          emptyTitle: t("没有找到请求日志"),
          emptyDesc: t("发起一次模型请求，或调整当前筛选条件后再试。"),
        }}
        toolbar={(
          <DesktopFilterToolbarView
            ariaLabel={t("日志筛选")}
            search={{ value: searchDraft, placeholder: t("搜索请求 ID、模型、账号或会话"), width: 280 }}
            selects={[
              { key: "client", value: clientSelectValue, ariaLabel: t("客户端"), loading: clients.isLoading, options: [
                { value: "__all__", label: t("全部客户端") },
                ...(clients.data ?? []).map((client) => ({ value: client.id || "__unknown__", label: client.name || client.id || t("未知客户端") })),
              ] },
              { key: "model", value: filter.model && filter.modelKind ? `${filter.modelKind}:${filter.model}` : "__all__", ariaLabel: t("模型筛选"), loading: models.isLoading, options: [
                { value: "__all__", label: t("全部模型") },
                ...(filter.modelKind === "canonical" ? [{ value: `canonical:${filter.model}`, label: filter.model }] : []),
                ...publicModels.map((model) => ({ value: `public:${model}`, label: model, group: t("对外模型"), internalLabel: `${t("对外模型")} · ${model}` })),
                ...upstreamModels.map((model) => ({ value: `upstream:${model}`, label: model, group: t("路由模型"), internalLabel: `${t("路由模型")} · ${model}` })),
              ] },
              { key: "channelAccount", value: channelAccountValue, ariaLabel: t("渠道账号"), loading: channelAccounts.isLoading, width: 150, options: [
                { value: "__all__", label: t("全部渠道账号") },
                ...filterChannels.map((channel) => ({ value: `channel:${channel.id}`, label: channel.name || channel.id, group: t("渠道"), internalLabel: `${t("渠道")} · ${channel.name || channel.id}` })),
                ...filterAccounts.map((account) => ({ value: `account:${account.id}`, label: account.name || account.id, group: t("账号"), internalLabel: `${account.channelName || account.channelId || "-"} · ${account.name || account.id}` })),
              ] },
            ]}
            segments={{ value: filter.status, ariaLabel: t("状态"), options: (["all", "success", "error"] as RequestLogStatusFilter[]).map((status) => ({ value: status, label: t(status === "all" ? "全部" : status === "success" ? "成功" : "失败") })) }}
            onSearchChange={setSearchDraft}
            onSelectChange={(key, selected) => {
              if (key === "client") {
                setClientSelectValue(selected);
                setFilter((current) => ({
                  ...current,
                  clientId: selected === "__all__" ? "" : selected,
                  page: 1,
                }));
                return;
              }
              if (key === "channelAccount") {
                  if (selected === "__all__") {
                    apply({ channelId: "", accountId: "" });
                    return;
                  }
                  const separator = selected.indexOf(":");
                  const scope = selected.slice(0, separator);
                  const id = selected.slice(separator + 1);
                  // 渠道与账号互斥：选账号时清空 channelId，避免叠加成 AND 条件后无结果。
                  apply(scope === "account" ? { accountId: id, channelId: "" } : { channelId: id, accountId: "" });
                  return;
              }
              if (selected === "__all__") {
                  apply({ model: "", modelKind: "" });
                  return;
              }
                const separator = selected.indexOf(":");
                const kind = selected.slice(0, separator);
                const model = selected.slice(separator + 1);
                apply({ model, modelKind: kind === "upstream" ? "upstream" : "public" });
            }}
            onSegmentChange={(status) => apply({ status: status as RequestLogStatusFilter })}
            actions={<Tooltip content={t("清理历史日志")}><Button aria-label={t("清理历史日志")} icon={<IconDelete />} type="danger" theme="borderless" onClick={() => setClearOpen(true)} /></Tooltip>}
          />
        )}
        footer={(
          <>
            <div className={styles.footerStats}>
              <span>{t("请求 {count} 条", { count: formatInteger(page?.total ?? 0, language) })}</span>
              <span className={(summary?.errorCount ?? 0) > 0 ? styles.footerErrorCount : undefined}>{t("失败 {count} 条", { count: formatInteger(summary?.errorCount ?? 0, language) })}</span>
              <span>{t("当前显示 {count} 条", { count: page?.rows.length ?? 0 })}</span>
            </div>
            <Pagination total={page?.total ?? 0} currentPage={filter.page} pageSize={filter.pageSize} onPageChange={(pageNumber) => apply({ page: pageNumber })} />
          </>
        )}
        onOpenRow={(id) => {
          const ids = [...new Set((page?.rows ?? []).map((item) => item.request_id))];
          const index = ids.indexOf(id);
          if (index >= 0) setSelection({ ids, index });
        }}
      />

      {selection && selectedRequestId ? (
        <RequestLogDetailSideSheet
          navigation={selection.ids.length > 1 ? {
            index: selection.index,
            count: selection.ids.length,
            onChange: (index) => setSelection({ ...selection, index }),
          } : undefined}
          requestId={selectedRequestId}
          onClose={() => setSelection(null)}
          onNavigate={(path) => {
            if (path.startsWith("/logs")) setSelection(null);
            navigate(path);
          }}
        />
      ) : null}
      {clearOpen ? <ClearRequestLogsModal total={page?.total ?? 0} loading={actions.cleanup.isPending} onCancel={() => setClearOpen(false)} onConfirm={(keepDays) => void cleanup(keepDays)} /> : null}
    </main>
  );
}

/** 把领域行映射为共享展示模型：文案与数值已在此处完成本地化与格式化。 */
function toRequestLogRowModels(rows: RequestLogRow[], language: "zh-CN" | "en-US", t: (key: string, values?: Record<string, string | number>) => string): RequestLogsRowModel[] {
  return rows.map((row) => {
    const success = isSuccessfulLog(row);
    const outputRate = calculateOutputTokenRate(row);
    const cacheHit = calculateCacheHitRate(row);
    return {
      id: row.request_id,
      ariaLabel: t("查看请求 {id}", { id: row.request_id }),
      time: formatTimestamp(row.created_at, language),
      client: row.client_name || row.client_id || t("未知客户端"),
      model: row.public_model || row.virtual_model || "-",
      method: row.method,
      path: row.path.split("?")[0],
      channel: row.channel_name || row.channel_id || t("未路由"),
      account: row.account_name || row.account_id || "-",
      status: success ? "success" : "failure",
      statusLabel: t(success ? "成功" : "失败"),
      duration: formatDuration(row.duration_ms ?? row.latency_ms),
      streaming: row.is_stream || undefined,
      detail: `${row.ttft_ms == null ? "TTFT —" : `TTFT ${formatDuration(row.ttft_ms)}`} · ${formatTokenRate(outputRate)}`,
      tokens: row.total_tokens == null ? undefined : formatCompactNumber(row.total_tokens, language),
      tokenHint: row.total_tokens == null ? undefined : [
        `${t("输入")} ${formatCompactNumber(row.input_tokens, language)}`,
        `${t("缓存命中率")} ${formatPercentage(cacheHit)}`,
      ].join(" · "),
      cost: row.estimated_cost == null ? undefined : formatCostCny(row.estimated_cost),
    };
  });
}

function formatRate(success?: number, total?: number) { return total ? `${((success ?? 0) / total * 100).toFixed(1)}%` : "—"; }

export function linkedFilter(search: string): RequestLogFilter {
  const params = new URLSearchParams(search);
  const model = params.get("model") ?? "";
  const startAt = params.get("startAt") ?? "";
  const endAt = params.get("endAt") ?? "";
  const exact = Date.parse(startAt) < Date.parse(endAt);
  return {
    ...DEFAULT_REQUEST_LOG_FILTER,
    ...(params.get("session") === "unassigned" && { sessionStatus: "unassigned" as const }),
    status: params.get("status") === "error" ? "error" : "all",
    accountId: params.get("account") ?? "", clientId: params.get("client") ?? "",
    search: params.get("search") ?? "",
    model, modelKind: model ? "canonical" : "",
    timeRange: exact || model ? "all" : DEFAULT_REQUEST_LOG_FILTER.timeRange,
    startAt: exact ? startAt : "", endAt: exact ? endAt : "",
  };
}
