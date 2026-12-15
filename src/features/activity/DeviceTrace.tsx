import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Input, SideSheet } from "@douyinfe/semi-ui-19";
import { deviceSyncCommands } from "../../domains/device-sync/commands";
import type { SharedAgentSession } from "../../domains/device-sync/types";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { APP_OVERLAY_Z_INDEX } from "../../shared/ui/overlayLayers";
import { agentSessionLabel } from "../../domains/agent-session/types";
import styles from "./Activity.module.css";

export function DeviceTrace({ close, open }: { close: () => void; open: (row: SharedAgentSession) => void }) {
  const { t } = useAppPreferences();
  const [filter, setFilter] = useState("");
  const query = useQuery({
    queryKey: ["device-trace"],
    queryFn: () => deviceSyncCommands.sharedSessions(null),
    retry: false,
  });
  const rows = (query.data ?? []).filter(row =>
    [row.sessionId, row.parentSessionId, row.title, row.deviceDisplayName, row.agentType]
      .some(value => value?.toLowerCase().includes(filter.trim().toLowerCase())));
  return <SideSheet visible title={t("跨设备会话")} width="min(540px, 96vw)" onCancel={close} zIndex={APP_OVERLAY_Z_INDEX.sideSheet}>
    <Input showClear value={filter} onChange={setFilter} placeholder={t("搜索设备、会话或父会话 ID")} />
    <p className={styles.note}>{t("仅显示已同步的远端会话快照，不含原始请求。")}</p>
    {query.isError ? <Button onClick={() => void query.refetch()}>{t("重试")}</Button> :
      query.isLoading ? t("正在加载…") : !rows.length ? t("没有匹配结果") : null}
    {rows.slice(0,100).map(row => <article className={styles.row} key={JSON.stringify([row.deviceId,row.agentType,row.sessionId])}>
      <div className={styles.line}><strong>{row.title || row.sessionId}</strong><Button size="small" onClick={() => open(row)}>{t("查看会话")}</Button></div>
      <small>{row.deviceDisplayName} · {agentSessionLabel(row.agentType)} · {row.activityAt}</small>
      <div className={styles.line}>{row.requestCount} {t("次请求")} · {row.knownTokens.toLocaleString()} Token · {row.errorCount} {t("次失败")}
        <Button size="small" theme="borderless" onClick={() => setFilter(row.parentSessionId || row.sessionId)}>{t("关联会话")}</Button>
      </div>
    </article>)}
    {rows.length > 100 && <small>{t("仅展示前 100 条，请缩小搜索范围。")}</small>}
  </SideSheet>;
}
