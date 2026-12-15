import { proxyCommands } from "../../domains/proxy/commands";
import { errorMessage } from "../../shared/errors/AppError";
import { useEffect, useMemo, useState } from "react";
import { Toast } from "@douyinfe/semi-ui-19";
import { OverviewServiceStripView, type ProductProtocol } from "@flowlet/product-ui";
import type { ProxyBindConfig, ProxyRuntimeState, ProxyStatus } from "../../domains/proxy/types";
import type { UsageTodaySummary } from "../../domains/usage/types";
import { formatDuration, getProxyPhaseLabel } from "../../features/proxy-lifecycle/proxyStatusPresentation";
import { formatFullTimestamp } from "../../shared/formatters/datetime";
import { copyText } from "../../shared/ui/copyText";
import { formatCompactNumber } from "../../shared/formatters/number";
import { useAppPreferences } from "../../app/preferences/AppPreferences";

type Props = {
  status: ProxyStatus | undefined;
  phase: ProxyRuntimeState;
  bindConfig: ProxyBindConfig | undefined;
  baseUrl: string;
  todayUsage: UsageTodaySummary | null;
  onOpenUsage: () => void;
  onOpenDetails: () => void;
  showConnectionTest?: boolean;
  /** 主机模式展示「本地代理」，桌面客户端模式展示「远程代理」。 */
  proxyScope?: "local" | "remote";
};

export function OverviewServiceStrip({ status, phase, bindConfig, baseUrl, todayUsage, onOpenUsage, onOpenDetails, showConnectionTest = true, proxyScope = "local" }: Props) {
  const { language, t } = useAppPreferences();
  const running = status?.running === true;
  const [, forceTick] = useState(0);
  const startedAt = useMemo(() => (running ? parseDate(status?.started_at) : null), [running, status?.started_at]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => forceTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, [running]);

  const uptimeText = startedAt && running ? formatDuration(Date.now() - startedAt.getTime(), language) : undefined;
  const startedAtTitle = running && status?.started_at
    ? t("启动于 {time}", { time: formatFullTimestamp(status.started_at, language) })
    : undefined;

  const copy = async (value: string, _kind: "endpoint" | "token") => {
    try {
      await copyText(value);
    } catch {
      Toast.error(t("复制失败"));
      throw new Error("copy failed");
    }
  };

  const test = async (protocol: ProductProtocol) => {
    try {
      const models = await proxyCommands.probe(protocol);
      const name = protocol === "openai" ? "OpenAI" : "Anthropic";
      const message = t("{name} 代理鉴权通过，返回 {count} 个模型。未调用上游推理。", { name, count: models.length });
      if (models.length) Toast.success(message);
      else Toast.warning(message);
    } catch (error) {
      Toast.error(t("测试连接失败：{message}", { message: errorMessage(error) }));
    }
  };

  return (
    <OverviewServiceStripView
      model={{
        running,
        statusTitle: t(getProxyPhaseLabel(phase)),
        statusSubtitle: `${t(proxyScope === "remote" ? "远程代理" : "本地代理")} · ${uptimeText ? t("已运行 {time}", { time: uptimeText }) : t("已停止")}`,
        statusTooltip: startedAtTitle,
        usageLabel: t("今日消耗"),
        usageValue: todayUsage ? formatCompactNumber(todayUsage.total_tokens, language) : "—",
        usageUnit: t("Tokens"),
        usageAriaLabel: t("今日消耗，打开用量统计"),
        accessLabel: t("客户端接入"),
        detailLabel: t("接入详情"),
        endpoints: { openai: `${baseUrl}/v1`, anthropic: `${baseUrl}/anthropic` },
        tokenLabel: t("客户端 Token"),
        clientToken: bindConfig?.default_client_token,
      }}
      labels={{
        copyBaseUrl: t("复制 Base URL"),
        testConnection: t("测试连接"),
        copyToken: t("复制 Token"),
        showToken: t("显示{label}", { label: t("客户端 Token") }),
        hideToken: t("隐藏{label}", { label: t("客户端 Token") }),
      }}
      onOpenUsage={onOpenUsage}
      onOpenDetails={onOpenDetails}
      onCopy={copy}
      onTest={showConnectionTest ? test : undefined}
    />
  );
}

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
