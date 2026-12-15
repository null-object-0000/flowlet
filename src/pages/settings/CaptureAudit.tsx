import { Button, Modal, Space, Toast } from "@douyinfe/semi-ui-19";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { invokeCommand } from "../../platform/host/client";
import { queryKeys } from "../../shared/query-keys";
import { SettingRow } from "./SettingRow";

type Batch = { scanned: number; skipped: number; matches: number; fingerprint: string; next: number | null };
export function CaptureAudit() {
  const { t } = useAppPreferences();
  const qc = useQueryClient();
  const [cursor, setCursor] = useState<number | null>(null);
  const [batch, setBatch] = useState<Batch>();
  const [busy, setBusy] = useState(false);
  const run = async (position: number | null, confirm?: string) => {
    setBusy(true);
    try {
      const result = await invokeCommand<Batch>("audit_captures", { cursor: position, confirm });
      setCursor(position);
      setBatch(confirm ? { ...result, matches: 0 } : result);
      if (confirm) {
        Toast.success(t("已清理本批命中记录"));
        qc.removeQueries({ queryKey: queryKeys.requestLog.all, type: "inactive" });
        void qc.invalidateQueries({ queryKey: queryKeys.requestLog.all });
      }
    } catch { Toast.error(t("操作失败，请重新扫描")); setBatch(undefined); }
    finally { setBusy(false); }
  };
  return <SettingRow name={t("历史日志隐私检查")}
    help={batch ? t("本批扫描 {n} 条，疑似含凭据 {m} 条，无法读取 {s} 条。", { n: batch.scanned, m: batch.matches, s: batch.skipped })
      : t("从最近记录开始，每批最多 50 条。检查常见密钥、鉴权字段和 URL 参数，不上传内容。")}
    control={<Space wrap>
      <Button loading={busy} onClick={() => void run(batch?.next ?? null)}>{t(batch?.next ? "扫描下一批" : "开始扫描")}</Button>
      {batch && batch.matches > 0 && <Button type="danger" disabled={busy} onClick={() => Modal.confirm({
        title: t("清理 {n} 条命中记录？", { n: batch.matches }),
        content: t("将删除这些记录的请求和响应正文、请求头、响应头、地址及错误详情。保留用量和状态码。无法撤销。"),
        okText: t("确认清理"), cancelText: t("取消"), onOk: () => run(cursor, batch.fingerprint),
      })}>{t("清理本批")}</Button>}
    </Space>} />;
}
