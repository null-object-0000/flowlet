import { useEffect, useState } from "react";
import { Button } from "@douyinfe/semi-ui-19";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { requestLogCommands } from "../../domains/request-log/commands";
import { DEFAULT_REQUEST_LOG_FILTER, type RequestLogRow } from "../../domains/request-log/types";
import { isSuccessfulLog } from "../request-logs/logPresentation";

export function LiveVerification({ clients, model }: { clients: string[]; model: string }) {
  const { t } = useAppPreferences();
  const [start, setStart] = useState(0);
  const [result, setResult] = useState<RequestLogRow | string | null>(null);
  const key = JSON.stringify([...new Set(clients)]);
  useEffect(() => {
    if (!start) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const pages = await Promise.all((JSON.parse(key) as string[]).map(clientId => requestLogCommands.list({
          ...DEFAULT_REQUEST_LOG_FILTER, clientId, model, modelKind: "canonical",
          startAt: new Date(start).toISOString(), endAt: new Date(start + 120000).toISOString(),
        })));
        if (stopped) return;
        const row = pages.flatMap(page => page.rows).find(r => r.account_id && (!r.is_stream || r.duration_ms != null || r.error_message));
        if (row || Date.now() > start + 120000) {
          setResult(row ?? "两分钟内未观测到匹配请求。");
          setStart(0);
        } else timer = setTimeout(poll, 3000);
      } catch {
        if (!stopped) { setStart(0); setResult("读取请求失败，请检查日志权限。"); }
      }
    };
    timer = setTimeout(poll, 2000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [start, key, model]);
  return <>
    <Button size="small" onClick={() => { setResult(null); setStart(start ? 0 : Math.ceil(Date.now()/1000)*1000); }}>{t(start ? "停止等待" : "验证真实请求")}</Button>
    <span role="status">{start ? t("请在 Agent 中使用 {model} 发送一条消息，等待两分钟。", {model})
      : typeof result === "string" ? t(result) : result && <a href={"#/logs?search=" + encodeURIComponent(result.request_id)}>
        {t(isSuccessfulLog(result) ? "已观测到成功请求" : "请求失败，查看诊断")} · {result.status ?? "—"}
      </a>}</span>
  </>;
}
