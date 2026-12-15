import { isDesktopClient, isDesktopHost } from "../../platform/desktop/mode";
import { invokeCommand } from "../../platform/host/client";
import { proxyCommands } from "../../domains/proxy/commands";
import { copyText } from "../../shared/ui/copyText";
import { pickConnectionBaseUrl } from "../../web/connectionBaseUrl";

export async function copyConnection(action: string) {
  const token = action === "copy-token";
  let text: string | null | undefined;
  if (isDesktopHost && !isDesktopClient) {
    const bind = await proxyCommands.bindConfig();
    text = token ? bind.default_client_token : "http://127.0.0.1:" + bind.port;
  } else {
    const data = await invokeCommand<{base_urls?: string[]; base_url: string; client_token: string}>("web_connection_info");
    text = token ? data.client_token : pickConnectionBaseUrl(data.base_urls, data.base_url, isDesktopClient ? "" : location.origin);
  }
  if (!text) throw new Error("Missing endpoint");
  await copyText(token ? text : text.replace(/\/$/, "") + "/v1");
}
