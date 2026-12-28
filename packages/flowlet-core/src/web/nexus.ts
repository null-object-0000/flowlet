import { Agent, request } from "undici";
import type { CredentialCheck } from "./credentials.ts";

export function normalizeNexusUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("请填写完整的 Nexus npm 仓库地址");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      /[?#]/.test(url.href) || !/^(?:\/[\w.~-]+)*\/repository\/[\w.~-]+\/?$/.test(url.pathname)) {
    throw new Error("Nexus npm 地址应以 /repository/仓库名/ 结尾，不能包含凭据、查询参数或片段");
  }
  return url.href.replace(/\/$/, "") + "/";
}

export async function checkNexus(base: string, username: string, password: string, insecure: boolean): Promise<CredentialCheck> {
  const failed = (error: string): CredentialCheck => ({ ok: false, username: null, version: null, detail: null, error });
  const dispatcher = new Agent({ connect: { rejectUnauthorized: !insecure }, maxResponseSize: 1024 * 1024 });
  const signal = AbortSignal.timeout(10000);
  const auth = "Basic " + Buffer.from(username + ":" + password).toString("base64");
  const get = (path: string, authenticated: boolean) => request(new URL(path, normalizeNexusUrl(base)), {
    dispatcher, signal,
    headers: authenticated ? { authorization: auth } : {},
  });
  try {
    const response = await get("-/whoami", true);
    if (response.statusCode === 200) {
      const identity = await response.body.json() as { username?: unknown };
      if (identity?.username !== username) return failed("Nexus 返回的用户名与填写的用户名不一致");
    } else {
      await response.body.dump();
      if (![404, 405].includes(response.statusCode)) return failed("Nexus 身份校验失败，HTTP " + response.statusCode);
      // 部分 Nexus 版本不提供 whoami。公开的 ping 不能证明凭据有效。
      const anonymous = await get("-/ping", false);
      await anonymous.body.dump();
      if ([404, 405].includes(anonymous.statusCode)) {
        // Nexus 3.9 不实现 npm 身份接口。比较匿名与登录后可见的仓库集合，
        // 仅在权限确实发生变化且目标 npm 仓库可见时确认凭据生效。
        const repository = new URL(normalizeNexusUrl(base)).pathname.split("/").at(-2)!;
        const visible = async (authenticated: boolean) => {
          const result = await get("../../service/rest/beta/repositories", authenticated);
          if (result.statusCode !== 200) {
            await result.body.dump();
            if (!authenticated && [401, 403].includes(result.statusCode)) return new Set<string>();
            throw new Error("Repository list unavailable");
          }
          const rows = await result.body.json();
          if (!Array.isArray(rows)) throw new Error("Invalid repository list");
          return new Set<string>(rows.map(row => {
            if (typeof row?.name !== "string" || typeof row.format !== "string") throw new Error("Invalid repository");
            return row.format + ":" + row.name;
          }));
        };
        const signedIn = await visible(true);
        if (!signedIn.has("npm:" + repository)) return failed("Nexus 账号不可见该 npm 仓库");
        const guest = await visible(false);
        if (guest.size === signedIn.size && [...guest].every(key => signedIn.has(key))) {
          return failed("Nexus 匿名与认证仓库列表一致，无法确认身份");
        }
        return { ok: true, username, version: null, detail: "Nexus 已确认认证权限变化及 npm 仓库可见性", error: null };
      }
      if (![401, 403].includes(anonymous.statusCode)) return failed("Nexus 不支持 whoami，无法通过匿名对照确认身份");
      const ping = await get("-/ping", true);
      await ping.body.dump();
      if (ping.statusCode !== 200) return failed("Nexus 仓库校验失败，HTTP " + ping.statusCode);
    }
    return { ok: true, username, version: null, detail: "Nexus npm 认证成功", error: null };
  } catch {
    return failed("Nexus 请求失败或响应无效，请检查仓库地址、网络及证书");
  } finally {
    await dispatcher.destroy();
  }
}
