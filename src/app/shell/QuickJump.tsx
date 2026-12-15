import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Modal } from "@douyinfe/semi-ui-19";
import { IconSearch, IconServer } from "@douyinfe/semi-icons";
import { useNavigate } from "react-router-dom";
import { canonicalModelId } from "../../domains/modelCatalog/identity";
import { useRouteCandidates } from "../../features/exposed-models/useModels";
import { APP_OVERLAY_Z_INDEX } from "../../shared/ui/overlayLayers";
import { useAppPreferences } from "../preferences/AppPreferences";
import styles from "./QuickJump.module.css";

type Destination = { to: string; label: string; icon: ReactNode };
type Props = { routes: Destination[] };

export function QuickJump({ routes }: Props) {
  const { t } = useAppPreferences();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (open && event.key === "Escape" && !event.isComposing) {
        setOpen(false);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
      if (!open && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open]);

  return <>
    <button className={styles.trigger} type="button" aria-label={t("快速跳转")} onClick={() => setOpen(true)}>
      <IconSearch />{t("快速跳转")}<kbd>{/Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
    </button>
    {open && <JumpDialog routes={routes} onClose={() => setOpen(false)} />}
  </>;
}

function JumpDialog({ routes, onClose }: Props & { onClose: () => void }) {
  const { t } = useAppPreferences();
  const navigate = useNavigate();
  const candidates = useRouteCandidates();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(needle);
  const results = routes.filter(route => matches(t(route.label)) || matches(route.to));
  const models = new Map<string, string>();
  if (routes.some(route => route.to === "/models")) {
    for (const route of candidates.data ?? []) {
      const id = canonicalModelId(route.virtual_model_id);
      if (!id || models.has(id)) continue;
      if (matches(id)) models.set(id, "");
      else if (matches(route.upstream_model)) models.set(id, route.upstream_model);
    }
  }
  for (const id of [...models.keys()].sort()) {
    results.push({ to: "/models?model=" + encodeURIComponent(id), label: id, icon: <IconServer /> });
  }
  const index = Math.min(cursor, results.length - 1);
  const choose = (item: Destination) => {
    onClose();
    navigate(item.to);
  };
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    document.getElementById(listId + index)?.scrollIntoView?.({ block: "nearest" });
  }, [index, listId, query]);

  return <Modal visible style={{ top: "14vh" }} bodyStyle={{ paddingBottom: 16 }} width="min(540px, 94vw)" title={t("快速跳转")} footer={null}
    zIndex={APP_OVERLAY_Z_INDEX.modal} onCancel={onClose}>
    <div className={styles.search}>
      <IconSearch />
      <input ref={input} role="combobox" aria-expanded aria-controls={listId}
        aria-activedescendant={index >= 0 ? listId + index : undefined}
        aria-label={t("搜索页面、模型或上游版本")} placeholder={t("搜索页面、模型或上游版本")}
        value={query} onChange={event => { setQuery(event.target.value); setCursor(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || index < 0) return;
          if (event.key === "Enter") choose(results[index]);
          else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setCursor((index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
          }
        }} />
      <kbd>Esc</kbd>
    </div>
    <div role="listbox" id={listId} className={styles.list} aria-label={t("快速跳转")}>
      {results.map((item, i) => <div role="option" key={item.to} id={listId + i} aria-selected={i === index}
        className={styles.option} onClick={() => choose(item)}>
        {item.icon}<span>{t(item.label)}{models.get(item.label) && <small>{models.get(item.label)}</small>}</span>{i === index && <kbd>↵</kbd>}
      </div>)}
    </div>
    {candidates.isError ? <p role="alert">{t("模型列表加载失败")}</p>
      : !results.length && <p role="status">{t(candidates.isLoading ? "正在读取可用模型…" : "没有匹配的页面或模型")}</p>}
  </Modal>;
}
