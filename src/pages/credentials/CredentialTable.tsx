import { useState } from "react";
import { Button, Checkbox, Dropdown, Pagination, Tooltip } from "@douyinfe/semi-ui-19";
import {
  IconActivity, IconAlertCircle, IconBox, IconGitlabLogo, IconGlobe, IconKey,
  IconLayers, IconMore, IconServer, IconTerminal,
} from "@douyinfe/semi-icons";
import { useAppPreferences } from "../../app/preferences/AppPreferences";
import { credentialScopes, type ServiceCredential } from "../../domains/credentials/types";
import { envKeyList, envKeysForProvider } from "../../domains/credentials/envPrefix";
import { formatTimestamp } from "../../shared/formatters/datetime";
import styles from "./CredentialsPage.module.css";

const PAGE_SIZE = 20;

const serviceIcons = {
  gitlab: IconGitlabLogo,
  dockhand: IconLayers,
  jenkins: IconTerminal,
  nexus: IconBox,
  registry: IconBox,
  beszel: IconServer,
  "uptime-kuma": IconActivity,
  "http-bearer": IconGlobe,
  "generic-aksk": IconKey,
};

type Props = {
  rows: ServiceCredential[];
  providerLabel: (id: string) => string;
  prefixOf: (credential: ServiceCredential) => string;
  selected: Set<string>;
  onSelect: (ids: string[], checked: boolean) => void;
  onTest: (credential: ServiceCredential) => void;
  onEdit: (credential: ServiceCredential) => void;
  onRemove: (credential: ServiceCredential) => void;
  testingId: string | null;
  batchRunning: boolean;
};

export function canVerify(credential: ServiceCredential) {
  return credential.provider !== "generic-aksk";
}

export function CredentialTable({
  rows, providerLabel, prefixOf, selected, onSelect, onTest, onEdit, onRemove, testingId, batchRunning,
}: Props) {
  const { t, language } = useAppPreferences();
  const [page, setPage] = useState(1);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
  const start = (currentPage - 1) * PAGE_SIZE;
  const selectable = rows.map((row) => row.id);
  const selectedCount = selectable.filter((id) => selected.has(id)).length;

  return (
    <div className={styles.tableFrame}>
      <div className={styles.tableScroll} key={currentPage}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.checkColumn}>
                {selectable.length > 0 && (
                  <>
                    <Tooltip content={t("全选筛选结果")}>
                      <span>
                        <Checkbox
                          aria-label={t("全选筛选结果")}
                          checked={selectedCount === selectable.length}
                          indeterminate={selectedCount > 0 && selectedCount < selectable.length}
                          disabled={batchRunning}
                          onChange={({ target }) => onSelect(selectable, Boolean(target.checked))}
                        />
                      </span>
                    </Tooltip>
                    <span className={styles.selectLabel}>{t("全选筛选结果")}</span>
                  </>
                )}
              </th>
              <th>{t("名称")}</th>
              <th className={styles.serviceColumn}>{t("服务与实例")}</th>
              <th className={styles.prefixColumn}>{t("环境前缀")}</th>
              <th className={styles.statusColumn}>{t("状态与校验")}</th>
              <th className={styles.actionColumn}>{t("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + PAGE_SIZE).map((row) => {
              const Icon = serviceIcons[row.provider as keyof typeof serviceIcons] ?? IconKey;
              const prefix = prefixOf(row);
              const service = providerLabel(row.provider);
              const active = testingId === row.id;
              const failed = canVerify(row) && row.lastError;
              const verified = row.lastVerifiedAt && formatTimestamp(row.lastVerifiedAt, language);
              const address = row.baseUrl.replace(/^https?:\/\//i, "");
              return (
                <tr key={row.id} className={selected.has(row.id) ? styles.selected : undefined}>
                  <td className={styles.checkColumn}>
                    <Checkbox
                      aria-label={t("选择凭据 {name}", { name: row.name })}
                      checked={selected.has(row.id)}
                      disabled={batchRunning}
                      onChange={({ target }) => onSelect([row.id], Boolean(target.checked))}
                    />
                  </td>
                  <td>
                    <strong className={styles.truncate} title={row.name}>{row.name}</strong>
                    <span className={styles.detail} title={row.note ?? undefined}>
                      {t(credentialScopes[row.scope ?? "unassigned"])}{row.note && ` · ${row.note}`}
                    </span>
                  </td>
                  <td>
                    <div className={styles.service}>
                      <Icon aria-hidden />
                      <div>
                        <span className={styles.truncate} title={service}>{service}</span>
                        {address && <span className={styles.detail} title={row.baseUrl}>{address}</span>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <Tooltip content={
                      <div className={styles.envKeyTooltip}>
                        {envKeyList(envKeysForProvider(prefix, row.provider, row.baseUrl)).map((key) => (
                          <code key={key}>{key}</code>
                        ))}
                      </div>
                    }>
                      <code className={styles.prefix}>{prefix}_*</code>
                    </Tooltip>
                    {row.username && <span className={styles.detail} title={row.username}>@{row.username}</span>}
                  </td>
                  <td>
                    <span className={row.enabled ? styles.enabled : styles.disabled}>
                      {row.enabled ? t("启用") : t("停用")}
                    </span>
                    {failed ? (
                      <Tooltip content={row.lastError}>
                        <span className={styles.error} tabIndex={0}>
                          <IconAlertCircle size="small" aria-hidden />
                          <span className={styles.truncate}>{row.lastError}</span>
                        </span>
                      </Tooltip>
                    ) : (
                      <span className={styles.detail} title={canVerify(row) ? t("最近校验") : t("无需连通性校验")}>
                        {canVerify(row) ? verified || t("从未校验") : t("无需连通性校验")}
                      </span>
                    )}
                  </td>
                  <td>
                    <div className={styles.actions}>
                      {canVerify(row) && (
                        <Button theme="borderless" size="small" loading={active} disabled={testingId !== null}
                          onClick={() => onTest(row)}>{t("测试")}</Button>
                      )}
                      <Button theme="borderless" size="small" disabled={batchRunning || active}
                        onClick={() => onEdit(row)}>{t("编辑")}</Button>
                      <Dropdown trigger="click" position="bottomRight" render={
                        <Dropdown.Menu>
                          <Dropdown.Item type="danger" disabled={batchRunning || active} onClick={() => onRemove(row)}>
                            {t("删除凭据")}
                          </Dropdown.Item>
                        </Dropdown.Menu>
                      }>
                        <Button size="small" theme="borderless" type="tertiary"
                          aria-label={t("更多操作")} icon={<IconMore />} />
                      </Dropdown>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_SIZE && (
        <div className={styles.pagination}>
          <Pagination size="small" currentPage={currentPage} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
