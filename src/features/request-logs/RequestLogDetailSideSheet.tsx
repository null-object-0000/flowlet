import { diagnosis, diagnosticReport } from "./diagnosis";
import { useEffect, useState, type ReactNode } from "react";
import { Button, CodeHighlight, JsonViewer, SideSheet, Tabs, Tag, Toast, Tooltip } from "@douyinfe/semi-ui-19";
import { IconChevronUp, IconChevronDown, IconCopy, IconExternalOpen, IconRefresh } from "@douyinfe/semi-icons";
import type { RequestLogRow } from "../../domains/request-log/types";
import { copyText } from "../../shared/ui/copyText";
import {
  calculateCacheHitRate,
  calculateOutputTokenRate,
  formatCapturedBody,
  formatCapturedJson,
  formatDuration,
  formatEntryRequestUrl,
  formatLogTime,
  formatPercentage,
  formatTokenRate,
  isPreRoutingFailure,
  isSuccessfulLog,
  safeLogText,
} from "./logPresentation";
import { useRequestLogDetail } from "./useRequestLogs";
import styles from "./RequestLogDetailSideSheet.module.css";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { formatInteger } from "../../shared/formatters/number";
import { formatCostCny } from "../../shared/formatters/cost";
import { APP_OVERLAY_Z_INDEX } from "../../shared/ui/overlayLayers";
import { DETAIL_SHEET_WIDTH } from "../../shared/ui/drawerWidth";

const JSON_VIEWER_OPTIONS = { readOnly: true, autoWrap: true } as const;
type Translate = (source: string, variables?: Record<string, string | number>) => string;

type RequestNavigation = { index: number; count: number; onChange: (index: number) => void };

export function RequestLogDetailSideSheet({ requestId, onClose, onNavigate, navigation }: {
  requestId: string;
  onClose: () => void;
  onNavigate?: (path: string) => void;
  navigation?: RequestNavigation;
}) {
  const { language, t } = useAppPreferences();
  const detail = useRequestLogDetail(requestId);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [tab, setTab] = useState("overview");
  useEffect(() => {
    if (!navigation) return;
    const move = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=tab], [role=tree], pre")) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const next = navigation.index + (event.key === "ArrowUp" ? -1 : 1);
      if (next < 0 || next >= navigation.count) return;
      event.preventDefault();
      navigation.onChange(next);
    };
    window.addEventListener("keydown", move);
    return () => window.removeEventListener("keydown", move);
  }, [navigation]);
  const rows = detail.data ?? [];
  const finalRow = rows.length ? rows[rows.length - 1] : undefined;
  const selectedRow = rows.find((row) => row.id === selectedAttemptId) ?? finalRow;
  const selectedRowIsLocalSkip = selectedRow ? isLocalSkip(selectedRow) : false;
  const sessionId = finalRow?.agent_session_id ?? null;
  const [find, setFind] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyReport = async () => {
    try { await copyText(diagnosticReport(rows)); setCopied(true); }
    catch { Toast.error(t("复制失败")); }
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFind("");
        if (tab !== "response") setTab("request");
        requestAnimationFrame(() => document.getElementById("flowlet-log-find")?.focus());
      } else if (event.shiftKey && event.key.toLowerCase() === "c" && rows.length) {
        event.preventDefault();
        void copyReport();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const searchBar = find == null ? null : <div className={styles.find}>
    <input autoFocus id="flowlet-log-find" aria-label={t("搜索当前内容")} placeholder={t("搜索当前内容")} value={find}
      onChange={event => setFind(event.target.value)} />
    <Button size="small" onClick={() => setFind(null)}>{t("关闭")}</Button>
  </div>;

  return (
    <SideSheet
      closeOnEsc
      visible
      motion={false}
      width={DETAIL_SHEET_WIDTH}
      title={<div className={styles.heading}>
        {finalRow ? <DetailTitle row={finalRow} requestId={requestId} /> : <div className={styles.title}><strong>{t("请求详情")}</strong><span>{requestId}</span></div>}
        {navigation && (
          <div className={styles.navigation}>
            <Button aria-label={t("上一条请求")} title={t("上一条请求") + " ↑"} theme="borderless" icon={<IconChevronUp />}
              disabled={navigation.index === 0} onClick={() => navigation.onChange(navigation.index - 1)} />
            <span aria-live="polite">{navigation.index + 1} / {navigation.count}</span>
            <Button aria-label={t("下一条请求")} title={t("下一条请求") + " ↓"} theme="borderless" icon={<IconChevronDown />}
              disabled={navigation.index + 1 === navigation.count} onClick={() => navigation.onChange(navigation.index + 1)} />
          </div>
        )}
      </div>}
      onCancel={onClose}
      footer={null}
      bodyStyle={{ padding: 0 }}
      zIndex={APP_OVERLAY_Z_INDEX.sideSheet}
    >
      {detail.isLoading ? <DetailLoading /> : null}
      {detail.isError ? <DetailState title={t("请求详情加载失败")} description={safeLogText(detail.error.message)} action={<Button icon={<IconRefresh />} onClick={() => void detail.refetch()}>{t("重试")}</Button>} /> : null}
      {detail.isSuccess && !finalRow ? <DetailState title={t("未找到请求记录")} description={t("该日志可能已被清理。")} /> : null}

      {finalRow && selectedRow ? (
        <Tabs
          className={styles.tabs}
          type="line"
          key={requestId}
          activeKey={tab}
          onChange={setTab}
          tabPaneMotion={false}
          keepDOM={false}
        >
          <Tabs.TabPane tab={t("概览")} itemKey="overview">
            <div className={styles.tabContent}>
              <AttemptSelector rows={rows} selectedRow={selectedRow} onSelect={setSelectedAttemptId} />

              <div className={styles.diagnosis}>
                <strong>{t(selectedRowIsLocalSkip ? "当前候选被跳过，未向上游发送请求。" : diagnosis(selectedRow))}</strong>
                <span>{[selectedRow.channel_name, selectedRow.account_name, selectedRow.upstream_model].filter(Boolean).join(" · ")}</span>
                <div>
                  {selectedRow.account_id && onNavigate && <Button size="small" onClick={() => onNavigate(`/?account=${encodeURIComponent(selectedRow.account_id!)}`)}>{t("查看账号")}</Button>}
                  {selectedRow.agent_type && onNavigate && <Button size="small" onClick={() => onNavigate(`/sessions?agent=${encodeURIComponent(selectedRow.agent_type!)}&search=${encodeURIComponent(selectedRow.agent_session_id ?? "")}`)}>{t(selectedRow.agent_session_id ? "查看会话" : "最近会话")}</Button>}
                  {selectedRow.virtual_model && onNavigate && <Button size="small" onClick={() => onNavigate(`/models?model=${encodeURIComponent(selectedRow.virtual_model!)}`)}>{t("查看模型")}</Button>}
                  <Button size="small" theme="borderless" title="Ctrl / ⌘ + Shift + C" onClick={() => void copyReport()}>{t(copied ? "已复制" : "复制脱敏诊断")}</Button>
                  <Button size="small" theme="borderless" onClick={() => {
                    const url = URL.createObjectURL(new Blob([diagnosticReport(rows)], { type: "application/json" }));
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "flowlet-diagnostics-" + Date.now() + ".json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}>{t("导出诊断")}</Button>
                </div>
              </div>
              <DetailSection title={t("接口信息")}>
                <div className={styles.detailGrid}>
                  <DetailItem label={t("入口请求地址")} value={formatEntryRequestUrl(selectedRow)} wide copyable />
                  <DetailItem
                    label={t("底层接口地址")}
                    value={selectedRow.upstream_url || (selectedRowIsLocalSkip
                      ? t(isProtocolSkip(selectedRow) ? "未请求上游（协议不支持）" : "未请求上游（能力不匹配）")
                      : isPreRoutingFailure(selectedRow)
                        ? t("未发往上游（路由前失败）")
                        : t("旧日志未记录"))}
                    wide
                    copyable={Boolean(selectedRow.upstream_url)}
                  />
                  <div className={styles.metaRow}>
                    <MetaItem label={t("请求方法")} value={selectedRow.method || "-"} />
                    <MetaItem label={t("客户端")} value={selectedRow.client_name || selectedRow.client_id || t("未知客户端")} />
                    <MetaItem label={t("客户端协议")} value={selectedRow.client_protocol || "-"} />
                    <MetaItem label={t("HTTP 状态")} value={selectedRowIsLocalSkip ? t("未请求") : selectedRow.status?.toString() || t("失败")} />
                  </div>
                  {selectedRow.user_id ? <DetailItem label={t("调用用户 ID")} value={selectedRow.user_id} copyable wide /> : null}
                  {selectedRow.credential_id ? <DetailItem label={t("个人凭据 ID")} value={selectedRow.credential_id} copyable wide /> : null}
                  <DetailItem
                    label={t("会话 ID")}
                    value={sessionId || "-"}
                    copyable={Boolean(sessionId)}
                    wide
                    onOpen={sessionId ? () => onNavigate?.(`/logs?search=${encodeURIComponent(sessionId)}`) : undefined}
                  />
                </div>
              </DetailSection>

              {finalRow.error_message ? (
                <div className={styles.errorBox}>
                  <strong>{t("错误信息")}</strong>
                  <span>{safeLogText(finalRow.error_message)}</span>
                </div>
              ) : null}
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane tab={t("性能")} itemKey="performance">
            <div className={styles.tabContent}>
              <DetailSection title={t("响应性能")}>
                <div className={styles.detailGrid}>
                  <DetailItem label={t("开始时间")} value={formatLogTime(finalRow.created_at, language)} />
                  <DetailItem label={t("总耗时")} value={formatDuration(finalRow.duration_ms ?? finalRow.latency_ms)} />
                  <DetailItem label="TTFT" value={formatDuration(finalRow.ttft_ms)} />
                  <DetailItem label={t("生成耗时")} value={formatGenerationDuration(finalRow)} />
                  <DetailItem label={t("输出速率")} value={formatTokenRate(calculateOutputTokenRate(finalRow))} />
                  <DetailItem label={t("预估费用")} value={formatCostCny(finalRow.estimated_cost)} />
                </div>
              </DetailSection>

              <DetailSection title={t("Token 明细")}>
                <div className={styles.detailGrid}>
                  <DetailItem label={t("总 Token")} value={formatNumber(finalRow.total_tokens, language)} />
                  <DetailItem label={t("输入 Token")} value={formatNumber(finalRow.input_tokens, language)} />
                  <DetailItem label={t("缓存输入 Token")} value={formatNumber(finalRow.input_cached_tokens, language)} />
                  <DetailItem label={t("未缓存输入 Token")} value={formatNumber(finalRow.input_uncached_tokens, language)} />
                  <DetailItem label={t("输出 Token")} value={formatNumber(finalRow.output_tokens, language)} />
                  <DetailItem label={t("缓存命中率")} value={formatPercentage(calculateCacheHitRate(finalRow))} />
                </div>
              </DetailSection>
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane tab={t("请求")} itemKey="request">
            <div className={styles.tabContent}>
              <AttemptSelector rows={rows} selectedRow={selectedRow} onSelect={setSelectedAttemptId} compact />
              {searchBar}
              <CapturedSection find={find} title={t("请求 Headers")} value={formatCapturedJson(selectedRow.req_headers_json, language)} />
              <CapturedSection find={find} title={t("请求 Body")} value={formatCapturedBody(selectedRow.req_body_b64, language, {
                clearedAt: selectedRow.req_body_cleared_at,
                cleanupReason: selectedRow.req_body_cleanup_reason,
                captureState: selectedRow.capture_state,
              })} />
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane tab={t("响应")} itemKey="response">
            <div className={styles.tabContent}>
              <AttemptSelector rows={rows} selectedRow={selectedRow} onSelect={setSelectedAttemptId} compact />
              {searchBar}
              <CapturedSection find={find} title={t("响应 Headers")} value={formatCapturedJson(selectedRow.res_headers_json, language)} />
              <CapturedSection find={find} title={t("响应 Body")} value={formatCapturedBody(selectedRow.res_body_b64, language, {
                clearedAt: selectedRow.res_body_cleared_at,
                cleanupReason: selectedRow.res_body_cleanup_reason,
                pending: selectedRow.is_stream && selectedRow.duration_ms == null,
                captureState: selectedRow.capture_state,
              })} />
            </div>
          </Tabs.TabPane>
        </Tabs>
      ) : null}
    </SideSheet>
  );
}

function DetailTitle({ row, requestId }: { row: RequestLogRow; requestId: string }) {
  const { t } = useAppPreferences();
  return (
    <div className={styles.titleRow}>
      <StatusTag row={row} />
      <div className={styles.title}><strong>{t("请求详情")}</strong><span title={requestId}>{requestId}</span></div>
    </div>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section}><strong className={styles.sectionTitle}>{title}</strong>{children}</section>;
}

function DetailItem({ label, value, wide = false, copyable = false, onOpen }: { label: string; value: string; wide?: boolean; copyable?: boolean; onOpen?: () => void }) {
  const { t } = useAppPreferences();
  const copy = async () => {
    try {
      await copyText(value);
      Toast.success(t("{label} 已复制", { label }));
    } catch {
      Toast.error(t("复制失败，请手动选择内容"));
    }
  };
  return (
    <div className={`${styles.detailItem} ${wide ? styles.detailItemWide : ""}`}>
      <span>{label}</span>
      <div className={styles.detailItemValue}>
        {onOpen ? (
          <Tooltip content={t("查看该会话的请求日志")}>
            <Button
              className={styles.valueLink}
              aria-label={t("查看会话 {id} 的请求日志", { id: value })}
              type="primary"
              theme="borderless"
              size="small"
              onClick={onOpen}
            >
              <span className={styles.linkText} title={value}>{value}</span>
              <IconExternalOpen />
            </Button>
          </Tooltip>
        ) : <strong title={value}>{value}</strong>}
        {copyable ? <Button aria-label={t("复制{label}", { label })} icon={<IconCopy />} theme="borderless" size="small" onClick={() => void copy()} /> : null}
      </div>
    </div>
  );
}

/** 紧凑元信息项：与相邻项共享同一行，用于提高「接口信息」的信息密度。 */
function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.metaItem}>
      <span>{label}</span>
      <strong title={value}>{value}</strong>
    </div>
  );
}

function AttemptSelector({ rows, selectedRow, onSelect, compact = false }: { rows: RequestLogRow[]; selectedRow: RequestLogRow; onSelect: (id: string) => void; compact?: boolean }) {
  const { t } = useAppPreferences();
  if (rows.length <= 1 && compact) return null;
  return (
    <section className={styles.section}>
      <div className={styles.attemptHeader}><strong className={styles.sectionTitle}>{t("尝试链路")}</strong><span>{t("共 {count} 次", { count: rows.length })}</span></div>
      <div className={styles.attempts}>
        {rows.map((row, index) => (
          <button key={row.id} type="button" className={`${styles.attempt} ${isLocalSkip(row) ? styles.skipped : ""} ${selectedRow.id === row.id ? styles.selected : ""}`} onClick={() => onSelect(row.id)}>
            <i>{index + 1}</i>
            <span>
              <strong>{row.channel_name || row.channel_id || t("未路由")} · {row.account_name || row.account_id || "-"}</strong>
              <small title={attemptDetail(row, t)}>{attemptDetail(row, t)}</small>
            </span>
            <span className={styles.attemptMeta}>
              <StatusTag row={row} />
              {!isLocalSkip(row) && row.upstream_url && (
                <Tag size="small" color={row.upstream_proxy_used ? "blue" : "grey"}>
                  {row.upstream_proxy_used == null ? t("出口未记录") : row.upstream_proxy_used ? t("经代理") : t("直连")}
                </Tag>
              )}
              <small>{isLocalSkip(row) ? t("未请求上游") : formatDuration(row.duration_ms ?? row.latency_ms)}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function StatusTag({ row }: { row: RequestLogRow }) {
  const { t } = useAppPreferences();
  if (isLocalSkip(row)) return <Tag size="small" color="orange">{t("已跳过")}</Tag>;
  return isSuccessfulLog(row) ? <Tag size="small" color="green">{t("成功")}</Tag> : <Tag size="small" color="red">{t("失败")}</Tag>;
}

function isLocalSkip(row: RequestLogRow) {
  return row.route_reason === "input_modality_image_unsupported" || row.route_reason === "protocol_unsupported";
}

function isProtocolSkip(row: RequestLogRow) {
  return row.route_reason === "protocol_unsupported";
}

function CapturedSection({ title, value, find }: { title: string; value: string; find: string | null }) {
  const { t } = useAppPreferences();
  const isJson = isJsonDocument(value);
  const viewerHeight = title.includes("Headers") ? 220 : 300;
  const copy = async () => {
    try {
      await copyText(value);
      Toast.success(t("{title} 已复制", { title }));
    } catch {
      Toast.error(t("复制失败，请手动选择内容"));
    }
  };
  return (
    <section className={styles.capture}>
      <div><span><strong>{title}</strong></span><Button aria-label={t("复制{title}", { title })} icon={<IconCopy />} theme="borderless" size="small" onClick={() => void copy()} /></div>
      {find ? <pre className={styles.matches}>{value.split("\n").filter(line => line.toLowerCase().includes(find.toLowerCase())).join("\n") || t("没有匹配内容")}</pre> : isJson ? (
        <div className={styles.jsonContainer}>
          <JsonViewer
            className={styles.jsonViewer}
            value={value}
            width="100%"
            height={viewerHeight}
            showSearch
            limitSearchButtonBounds
            options={JSON_VIEWER_OPTIONS}
          />
          <span className={styles.srOnly}>{value}</span>
        </div>
      ) : (
        <CodeHighlight
          className={styles.codeViewer}
          code={value}
          language="text"
          lineNumber={value.includes("\n")}
        />
      )}
    </section>
  );
}

function isJsonDocument(value: string) {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function DetailLoading() {
  const { t } = useAppPreferences();
  return <div className={styles.loading} aria-label={t("请求详情加载中")}>{Array.from({ length: 8 }, (_, index) => <span key={index} style={{ width: `${55 + (index % 3) * 15}%` }} />)}</div>;
}

function DetailState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className={styles.state}><strong>{title}</strong>{description ? <span>{description}</span> : null}{action}</div>;
}

const formatNumber = formatInteger;

function formatGenerationDuration(row: RequestLogRow) {
  if (row.duration_ms == null || row.ttft_ms == null || row.duration_ms < row.ttft_ms) return "—";
  return formatDuration(row.duration_ms - row.ttft_ms);
}

function attemptDetail(row: RequestLogRow, t: Translate) {
  const requestedModel = row.public_model || row.virtual_model;
  const upstreamModel = row.upstream_model;
  const model = requestedModel && upstreamModel && requestedModel !== upstreamModel
    ? `${requestedModel} → ${upstreamModel}`
    : t("模型 {model}", { model: upstreamModel || requestedModel || "—" });
  const outcome = row.error_message ? safeLogText(row.error_message) : routeReasonLabel(row.route_reason, t);
  return `${model} · ${outcome}`;
}

function routeReasonLabel(reason: string | null, t: Translate) {
  const labels: Record<string, string> = {
    direct: "直接路由",
    primary: "直接路由",
    auto: "自动路由",
    fallback_success: "回退成功",
    retryable_status: "状态异常，准备回退",
    quota_exceeded: "额度不足，准备回退",
    network_timeout: "上游超时",
    network_connect: "上游连接失败",
    network_request: "上游请求失败",
    network_error: "上游网络错误",
    input_modality_image_unsupported: "不支持图像输入，已跳过",
    model_input_modality_unsupported: "没有支持图像输入的可用路由",
    protocol_unsupported: "不支持当前协议，已跳过",
    model_protocol_unsupported: "模型未在该协议下开放",
  };
  if (!reason) return t("请求完成");
  const fallbackBase = reason.endsWith("_fallback") ? reason.slice(0, -"_fallback".length) : null;
  if (fallbackBase) return t("{reason}后回退", { reason: t(labels[fallbackBase] || fallbackBase) });
  return t(labels[reason] || reason);
}
