import { useEffect, useState, type ReactNode } from "react";
import { invokeCommand } from "../../platform/host/client";
import { installHostCatalog, type ModelIdentityCatalog } from "./identity";

export function HostCatalog({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void invokeCommand<ModelIdentityCatalog>("get_model_identities").then(data => {
      if (active) installHostCatalog(data);
    }).catch(() => console.warn("Host catalog unavailable. Using bundled identities."))
      .finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);
  return ready ? children : <main aria-busy="true">Flowlet…</main>;
}
