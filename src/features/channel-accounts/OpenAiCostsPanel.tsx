import { IconRefresh } from "@douyinfe/semi-icons";
import { formatFullTimestamp } from "../../shared/formatters/datetime";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Typography } from "@douyinfe/semi-ui-19";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { accountCommands, type OpenAiCosts } from "../../domains/account/commands";
import { errorMessage } from "../../shared/errors/AppError";
import { queryKeys } from "../../shared/query-keys";
import styles from "./AccountEditorDrawer.module.css";

export function useOpenAiCosts(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.channel.openAiCosts(),
    queryFn: () => accountCommands.listOpenAiCosts(),
    enabled, retry: false, networkMode: "always", refetchOnWindowFocus: true,
    refetchInterval: enabled ? 60_000 : false,
  });
}

type Props = {
  adminKey: string;
  clearKey: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  accountId: string; saved?: OpenAiCosts; disabled: boolean; loading: boolean; failed: boolean };

export function OpenAiCostsPanel({ accountId, saved, disabled, loading, failed, adminKey, clearKey, busy, setBusy }: Props) {
  const { t, language } = useAppPreferences();
  const client = useQueryClient();
  const [date, setDate] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const startDate = date ?? saved?.startDate ?? today.slice(0, 8) + "01";
  const amount = opening ?? saved?.openingBalance?.toString() ?? "";
  const usd = new Intl.NumberFormat(language, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  async function queryCosts() {
    setBusy(true);
    setError("");
    try {
      await accountCommands.queryOpenAiCosts({
        accountId, adminKey: adminKey.trim() || undefined, startDate,
        openingBalance: amount.trim() ? Number(amount) : null,
      });
      clearKey();
      setDate(undefined);
      setOpening(undefined);
      await client.invalidateQueries({ queryKey: queryKeys.channel.openAiCosts() });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const changed = !saved || adminKey.trim() || date !== undefined || opening !== undefined;
  return <div className={styles.costs}>
    {saved && <div className={styles.balanceRow}>
      <span><small>{t("组织消费")}</small><strong>{usd.format(saved.cost)}</strong></span>
      <span><small>{t("预估余额")}</small><strong>{saved.estimate == null ? "—" : usd.format(saved.estimate)}</strong></span>
      <div className={styles.balanceActions}>
        <Typography.Text type="tertiary" size="small">
          {t("最近同步：{time}", { time: formatFullTimestamp(saved.asOf, language) })}
        </Typography.Text>
        {!disabled && !changed && <Button size="small" theme="borderless" icon={<IconRefresh aria-hidden />}
          loading={busy} disabled={loading || failed} onClick={() => void queryCosts()}>{t("立即刷新")}</Button>}
      </div>
    </div>}
    {!disabled && <>
      <div className={styles.resourceGrid}>
        <label className={styles.field}>{t("起算日（UTC）")}
          <input type="date" max={today} value={startDate} disabled={busy} onChange={e => setDate(e.target.value)} />
        </label>
        <label className={styles.field}>{t("期初余额（USD）")}
          <Input type="number" value={amount} disabled={busy} onChange={setOpening} placeholder={t("留空仅查消费")} />
        </label>
      </div>
      <small>{t("估算 = 起算日零点余额 − 此后组织消费。账单可能延迟，充值、赠金或过期后请重新校准。")}</small>
    </>}
    {(error || saved?.syncError) && <small role="alert">{error || saved?.syncError}</small>}
    {!disabled && changed && <div className={styles.balanceActions}>
      <Button size="small" loading={busy} disabled={loading || failed || (!saved && !adminKey.trim()) || !startDate || startDate > today || !Number.isFinite(Number(amount))}
        onClick={() => void queryCosts()}>{t("查询并保存")}</Button>
    </div>}
  </div>;
}
