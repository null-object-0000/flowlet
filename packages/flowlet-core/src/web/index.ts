import { AccessPolicyStore } from "./access-policy.ts";
import { commandPermission } from "./permissions.ts";
// Web Host（管理界面 + 命令 API）。Owner: node-web.
//
// 契约：docs/archive/tauri-migration/node-host.md §2、docs/admin-sso-design.md §6/§9；权威 Node Host 实现：
// packages/flowlet-core/src/web/{packages/flowlet-core/src/web/auth.ts,packages/flowlet-core/src/desktop/commands.ts,packages/flowlet-core/src/web/auth.ts} 与 packages/flowlet-core/src/index.ts。
//
// 路由与鉴权（与 Node Host axum router 逐条对齐）：
//   公开：GET|HEAD /health、/api/auth/config、/api/auth/login、/api/auth/callback、静态资源
//   受保护（auth 中间件 + 非安全方法 CSRF）：GET|HEAD /api/session、
//     POST /api/auth/logout、POST /api/commands/{cmd}
//   其他 /api/*：404 空 body（绝不回退 SPA）；错误方法 405（allow 与 axum 一致）
//   token 模式：Bearer + HMAC 常量时间比较；OIDC 模式：HttpOnly Cookie 会话 + CSRF。
//   受保护响应统一 Cache-Control: no-store（401/403 由中间件提前返回，不带该头，保持既有兼容行为）。
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { a2aGateway, closeA2aGateway } from "../a2a/gateway.ts";

import type {
  DeviceIdentity,
  JsonRow,
  ProxyBindConfig,
  ProxyController,
  RuntimeConfigStore,
} from "../types.ts";
import { CommandError } from "../types.ts";
import type { SqliteStorage } from "../storage/index.ts";
import { AdminAuth, viewerCanRunCommand, type AuthProviderId, type AuthResponse } from "./auth.ts";
import { hasStoredGithubProvider, readGithubProvider } from "./auth-providers.ts";
import { applyStoredOidcOnStartup, readLoginMode } from "./auth-oidc-provider.ts";
import { CLI_ALLOWED_COMMANDS, createCliAuth, type CliAuthStorage } from "./cli-auth.ts";
import {
  prepareEnvPrefixTarget,
  streamEnvPrefixSegment,
  type EnvPrefixStreamEvent,
} from "./env-prefix.ts";
import { dispatch } from "./commands.ts";
import { dispatchDesktop, hasDesktopCommand } from "../desktop/commands.ts";
import type { DesktopRuntime } from "../desktop/types.ts";
import type { SecretBoxLike, WebContext } from "./context.ts";
import {
  readChannelsConfig,
  readConfigJson,
  resolveLogCaptureConfig,
  resolveUpstreamProxyConfig,
} from "./config-state.ts";
import { serveStatic } from "./static.ts";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface WebHostOptions {
  storage: SqliteStorage;
  proxy: ProxyController;
  runtimeConfig: RuntimeConfigStore;
  bindConfig: ProxyBindConfig;
  catalogDir: string;
  configPath: string;
  /**
   * 已合并内置渠道模板的 `channels_config`（由 index.ts 的 `loadChannelsConfig` 产出）。
   * 缺省时退回读取 configPath 的原始值；生产入口必须传入，否则数据卷里过旧的
   * config.json 会让 `fetch_channel_models` / `query_balance` 找不到渠道。
   */
  channelsConfig?: JsonRow;
  adminToken: string;
  /** index.ts 在打开 DB 之前创建的 AdminAuth（fail-fast）；缺省时自己 fromEnv。 */
  auth?: AdminAuth;
  /** index.ts 传入的三方服务凭据静态加密（数据卷 secret.key）。 */
  secrets: SecretBoxLike;
  clientToken: string;
  staticDir: string;
  publicProxyUrl: string;
  deviceIdentity: DeviceIdentity;
  /**
   * 桌面（Electron）宿主能力。提供时命令面升级为「桌面超集」：
   * 桌面注册表命中优先，其余回落到 Web 命令。Web Host / Docker 不传。
   */
  desktop?: DesktopRuntime;
}

export interface WebHost {
  listen(addr: string): Promise<void>;
  /** 实际监听地址；端口传 0 时由系统分配，桌面宿主靠它拿真实端口。未监听时为 null。 */
  address(): { host: string; port: number } | null;
  close(): Promise<void>;
  /** Host 维护任务（余额/目录/清理）共享的上下文。 */
  context: WebContext;
}

function parseAddr(addr: string): { host: string; port: number } {
  const index = addr.lastIndexOf(":");
  if (index <= 0) throw new Error(`无效的 Web 监听地址：${addr}`);
  const host = addr.slice(0, index);
  const port = Number(addr.slice(index + 1));
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`无效的 Web 监听地址：${addr}`);
  }
  return { host, port };
}

function jsonBody(value: unknown): Buffer {
  const text = value === undefined ? "null" : JSON.stringify(value);
  return Buffer.from(text, "utf8");
}

function sendJson(
  response: ServerResponse,
  status: number,
  value: unknown,
  options: { noStore: boolean; head: boolean; extraHeaders?: Record<string, string> },
): void {
  const body = jsonBody(value);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "content-length": String(body.length),
    ...(options.extraHeaders ?? {}),
  };
  if (options.noStore) headers["cache-control"] = "no-store";
  response.writeHead(status, headers);
  response.end(options.head ? undefined : body);
}

function sendText(
  response: ServerResponse,
  status: number,
  text: string,
  options: { noStore: boolean; head: boolean },
): void {
  const body = Buffer.from(text, "utf8");
  const headers: Record<string, string> = {
    "content-type": "text/plain; charset=utf-8",
    "content-length": String(body.length),
  };
  if (options.noStore) headers["cache-control"] = "no-store";
  response.writeHead(status, headers);
  response.end(options.head ? undefined : body);
}

function sendEmpty(
  response: ServerResponse,
  status: number,
  extraHeaders: Record<string, string> = {},
): void {
  response.writeHead(status, { "content-length": "0", ...extraHeaders });
  response.end();
}

/** CLI 授权页：独立 HTML（不依赖 SPA），禁止缓存/嵌框/外链资源。 */
function sendHtml(response: ServerResponse, status: number, html: string, head: boolean): void {
  const body = Buffer.from(html, "utf8");
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "content-length": String(body.length),
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'",
  });
  response.end(head ? undefined : body);
}

/** 读取 body；超过 4 MiB → 413，非法 JSON → 400（文本错误与 axum JsonRejection 对齐）。 */
async function readJsonBody(
  request: IncomingMessage,
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; text: string }> {
  const contentType = request.headers["content-type"];
  const isJson =
    typeof contentType === "string" &&
    /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;.*)?$/i.test(contentType.trim());
  if (!isJson) {
    return { ok: false, status: 415, text: "Expected request with `Content-Type: application/json`" };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      break;
    }
    chunks.push(buffer);
  }
  if (tooLarge) {
    request.resume();
    return {
      ok: false,
      status: 413,
      text: "Failed to buffer the request body: length limit exceeded",
    };
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") {
    return {
      ok: false,
      status: 400,
      text: "Failed to parse the request body as JSON: EOF while parsing a value at line 1 column 0",
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, status: 400, text: `Failed to parse the request body as JSON: ${detail}` };
  }
}

function unauthorized(response: ServerResponse, extraHeaders: Record<string, string> = {}): void {
  sendJson(
    response,
    401,
    { code: "unauthorized", message: "管理凭据无效，请重新登录" },
    { noStore: false, head: false, extraHeaders },
  );
}

function writeAuthResponse(
  response: ServerResponse,
  payload: AuthResponse,
  head: boolean,
  forceNoStore: boolean,
): void {
  const headers: Record<string, string | string[]> = { ...payload.headers };
  if (forceNoStore) headers["cache-control"] = "no-store";
  response.writeHead(payload.status, headers);
  response.end(head || payload.body.length === 0 ? undefined : payload.body);
}

export function createWebHost(options: WebHostOptions): WebHost {
  const config = readConfigJson(options.configPath);
  const auth = options.auth ?? AdminAuth.fromEnv(process.env, options.adminToken);
  const userAllowed = (id: string) => { const user=auth.userDirectory?.find(id); return Boolean(user?.enabled && user.role === "admin"); };
  const cliAuth = createCliAuth(options.storage as unknown as CliAuthStorage, Date.now, {
    bindOwner: (id, userId) => { if (userId) auth.userDirectory!.security.bindCli(id, userId); },
    userAllowed,
    ownerAllowed: id => { const userId=auth.userDirectory?.security.cliOwner(id); return !userId || userAllowed(userId); },
  });
  const ctx: WebContext = {
    storage: options.storage,
    proxy: options.proxy,
    runtimeConfig: options.runtimeConfig,
    catalogDir: options.catalogDir,
    configPath: options.configPath,
    adminToken: options.adminToken,
    clientToken: options.clientToken,
    staticDir: options.staticDir,
    publicProxyUrl: options.publicProxyUrl,
    deviceIdentity: options.deviceIdentity,
    config,
    channelsConfig: options.channelsConfig ?? readChannelsConfig(config),
    logCapture: resolveLogCaptureConfig(options.storage, config),
    upstreamProxy: resolveUpstreamProxyConfig(options.storage, config),
    customScrapeChannels: null,
    secrets: options.secrets,
    cliAuth,
    desktop: options.desktop,
  };

  // GitHub 登录的 token 交换要跟模型请求走同一个上游代理：
  // Node 全局 fetch 不读 HTTP(S)_PROXY，墙内机器调 github.com 会超时，登录表现为 provider_unavailable。
  auth.setUpstreamProxy(ctx.upstreamProxy);

  // 库里有记录（含「已关闭」的墓碑）就以库为准，没有记录才用环境变量当种子。
  if (hasStoredGithubProvider(options.storage)) {
    auth.applyGithubConfig(readGithubProvider(options.storage, options.secrets));
  }
  // OIDC 整份配置（issuer / client / 准入 / 角色）同理：库内记录完整接管，
  // 墓碑则关掉 OIDC 且不回落环境变量；没有记录时才继续用环境变量种子。
  const oidcRestore = applyStoredOidcOnStartup(auth, options.storage, options.secrets);
  if (oidcRestore.source === "invalid" || oidcRestore.source === "tombstone") {
    console.warn(`OIDC 登录方式：库内配置状态为 ${oidcRestore.source}，当前不可用`);
  }
  // 登录方式开关：从没保存过时跟随配置（旧部署行为不变）。
  const loginMode = readLoginMode(options.storage, {
    oidc: auth.oidcDeployed(),
    github: auth.config.github !== null,
  });
  if (loginMode.source === "stored") {
    const enabled: AuthProviderId[] = [];
    if (loginMode.mode.oidc) enabled.push("oidc");
    if (loginMode.mode.github) enabled.push("github");
    auth.setEnabledProviders(enabled);
  }
  if (auth.userDirectory) auth.accessPolicy = new AccessPolicyStore(options.storage, auth.userDirectory, auth.config);
  ctx.auth = auth;

  let server: Server | null = null;

  const handler = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const rawUrl = request.url ?? "/";
    const url = new URL(rawUrl, "http://localhost");
    const pathname = url.pathname;
    const method = request.method ?? "GET";
    const head = method === "HEAD";
    const authInfo = { headers: request.headers, url: rawUrl };

    // A2A data plane lives on the Host port and uses dedicated scoped keys.
    // Never fall through to admin authentication or the SPA.
    if (pathname === "/a2a" || pathname.startsWith("/a2a/")) {
      return a2aGateway(ctx).handle(request, response, pathname);
    }

    // ── 公开 OIDC 路由（与 Node Host 的 public Router 一致：无鉴权、无 no-store 中间件） ──
    if (
      pathname === "/api/auth/config" ||
      pathname === "/api/auth/login" ||
      pathname === "/api/auth/callback" ||
      // 多提供方：/api/auth/callback/<provider>（GitHub 的回调必须逐个登记）。
      pathname.startsWith("/api/auth/callback/")
    ) {
      if (method !== "GET" && method !== "HEAD") {
        return sendEmpty(response, 405, { allow: "GET,HEAD" });
      }
      const payload =
        pathname === "/api/auth/config"
          ? auth.configHandler()
          : pathname === "/api/auth/login"
            ? await auth.loginHandler(authInfo)
            : await auth.callbackHandler(authInfo);
      return writeAuthResponse(response, payload, head, false);
    }

    // ── CLI 浏览器授权公开路由（`flowlet login`） ──────────────────────────
    // 授权页要能在「未登录」时打开并给出可读提示，因此不套管理鉴权；
    // 真正的授权动作是受保护的 POST /api/commands/create_cli_auth_code。
    if (pathname === "/api/auth/cli/start") {
      if (method !== "GET" && method !== "HEAD") {
        return sendEmpty(response, 405, { allow: "GET,HEAD" });
      }
      const page = cliAuth.startPage(url.searchParams);
      return sendHtml(response, page.status, page.html, head);
    }
    if (pathname === "/api/auth/cli/exchange") {
      if (method !== "POST") {
        request.resume();
        return sendEmpty(response, 405, { allow: "POST" });
      }
      const body = await readJsonBody(request);
      if (!body.ok) {
        return sendText(response, body.status, body.text, { noStore: true, head: false });
      }
      try {
        return sendJson(response, 200, cliAuth.exchange(body.value), { noStore: true, head: false });
      } catch (error) {
        if (error instanceof CommandError) {
          return sendJson(
            response,
            error.status,
            { code: error.code, message: error.message },
            { noStore: true, head: false },
          );
        }
        const message = error instanceof Error ? error.message : String(error);
        return sendJson(response, 400, { code: "invalid_request", message }, { noStore: true, head: false });
      }
    }

    // ── AI 生成环境前缀（SSE）：受保护、POST、逐条下发进度事件 ──────────────
    if (pathname === "/api/ai/env-prefix") {
      if (method !== "POST") {
        request.resume();
        return sendEmpty(response, 405, { allow: "POST" });
      }
      const context = auth.authenticate(request.headers);
      if (context === null) {
        request.resume();
        return unauthorized(response);
      }
      if (context.credentialScope || context.identity?.role === "viewer") {
        request.resume();
        return sendJson(response,403,{code:"forbidden",message:"当前身份无权调用 AI 生成功能"},{noStore:true,head:false});
      }
      if (!auth.verifyCsrf(request.headers, context)) {
        request.resume();
        return sendJson(
          response,
          403,
          { code: "csrf_rejected", message: "请求校验失败，请刷新页面后重试" },
          { noStore: false, head: false },
        );
      }
      const body = await readJsonBody(request);
      if (!body.ok) {
        return sendText(response, body.status, body.text, { noStore: true, head: false });
      }
      const args = body.value;
      if (args === null || typeof args !== "object" || Array.isArray(args)) {
        return sendJson(
          response,
          400,
          { code: "command_failed", message: "请求体必须是 JSON 对象" },
          { noStore: true, head: false },
        );
      }
      const record = args as Record<string, unknown>;
      const text = (key: string): string => (typeof record[key] === "string" ? (record[key] as string) : "");
      const input = {
        provider: text("provider"),
        providerDefault: text("providerDefault"),
        name: text("name"),
        note: typeof record.note === "string" ? (record.note as string) : null,
        used: Array.isArray(record.used)
          ? (record.used as unknown[]).filter((item): item is string => typeof item === "string")
          : [],
      };
      // 先在写 SSE 头之前完成入参/模型校验：失败仍返回正常 JSON 错误。
      try {
        prepareEnvPrefixTarget(ctx, input);
      } catch (error) {
        if (error instanceof CommandError) {
          return sendJson(
            response,
            error.status,
            { code: error.code, message: error.message },
            { noStore: true, head: false },
          );
        }
        const message = error instanceof Error ? error.message : String(error);
        return sendJson(response, 400, { code: "command_failed", message }, { noStore: true, head: false });
      }
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      const writeEvent = (event: EnvPrefixStreamEvent): void => {
        if (response.writableEnded) return;
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      try {
        await streamEnvPrefixSegment(ctx, input, writeEvent);
      } finally {
        if (!response.writableEnded) response.end();
      }
      return;
    }

    // ── 受保护路由：/api/session、/api/auth/logout、/api/commands/{cmd} ──────
    const commandEncoded = pathname.startsWith("/api/commands/")
      ? pathname.slice("/api/commands/".length)
      : null;
    const isCommandRoute = commandEncoded !== null && commandEncoded !== "" && !commandEncoded.includes("/");
    const isSession = pathname === "/api/session";
    const isLogout = pathname === "/api/auth/logout";

    if (isSession || isLogout || isCommandRoute) {
      const allowedMethods = isSession ? "GET,HEAD" : "POST";
      const methodAllowed =
        isSession ? method === "GET" || method === "HEAD" : method === "POST";
      // 命令名先解码，CLI token 作用域判断与 dispatch 用同一份。
      let command = commandEncoded ?? "";
      if (isCommandRoute) {
        try {
          command = decodeURIComponent(commandEncoded as string);
        } catch {
          /* 保留原文 */
        }
      }
      const context = auth.authenticate(request.headers);
      // CLI 凭据兜底：仅命令路由、仅 flwcli_ 前缀；它没有 Cookie，因此不参与 CSRF。
      const cliToken =
        context === null && isCommandRoute ? cliAuth.authenticate(request.headers) : null;
      if (context === null && cliToken === null) {
        request.resume();
        return unauthorized(response, methodAllowed ? {} : { allow: allowedMethods });
      }
      // axum 中间件：非 GET/HEAD/OPTIONS 先校验 CSRF（在方法路由之前），失败返回 403 且无 no-store。
      if (context !== null && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        if (!auth.verifyCsrf(request.headers, context)) {
          request.resume();
          return sendJson(
            response,
            403,
            { code: "csrf_rejected", message: "请求校验失败，请刷新页面后重试" },
            { noStore: false, head: false },
          );
        }
      }
      if (!methodAllowed) {
        request.resume();
        return sendEmpty(response, 405, {
          allow: allowedMethods,
          "cache-control": "no-store",
        });
      }

      if (isSession || isLogout) {
        // 非命令路由不接受 CLI 凭据（上面 cliToken 也只为命令路由计算）。
        if (context === null) {
          request.resume();
          return unauthorized(response);
        }
        if (isSession) {
          return writeAuthResponse(response, auth.sessionHandler(context), head, true);
        }
        request.resume();
        return writeAuthResponse(response, auth.logoutHandler(context), head, true);
      }

      const permission = commandPermission(command);
      if (!permission && !(ctx.desktop !== undefined && hasDesktopCommand(command))) {
        request.resume();
        return sendJson(response, 404, { code:"unknown_command",message:"未登记的命令" }, {noStore:true,head:false});
      }
      if (context?.credentialScope) {
        const allowed = context.credentialScope === "observe" ? permission === "observe" : context.credentialScope === "credentials:read" && command === "export_service_credentials";
        if (!allowed) {
          request.resume();
          auth.userDirectory?.security.audit(context.identity?.userId??null,context.credentialId??null,command,null,"denied");
          return sendJson(response,403,{code:"forbidden",message:"个人凭据作用域不允许此操作"},{noStore:true,head:false});
        }
      }
      // CLI 凭据只读服务凭据：其它命令一律 403（不能改配置、不能读日志）。
      if (cliToken !== null && !CLI_ALLOWED_COMMANDS.has(command)) {
        request.resume();
        return sendJson(
          response,
          403,
          { code: "forbidden", message: "CLI 凭据仅可用于凭据同步（export_service_credentials）" },
          { noStore: true, head: false },
        );
      }

      // 角色闸门：只读账号只能跑读类命令，写配置 / 读凭据一律 403。
      if (
        context !== null &&
        context.identity !== null &&
        (context.identity.role ?? "admin") === "viewer" &&
        !viewerCanRunCommand(command)
      ) {
        auth.userDirectory?.security.audit(context.identity.userId??null,context.credentialId??null,command,null,"denied");
        request.resume();
        return sendJson(
          response,
          403,
          { code: "forbidden", message: "当前账号只有只读权限，不能执行该操作" },
          { noStore: true, head: false },
        );
      }

      // 命令路由：鉴权通过后才读取 body（与 axum extractor 顺序一致）。
      const body = await readJsonBody(request);
      if (!body.ok) {
        return sendText(response, body.status, body.text, { noStore: true, head: false });
      }
      const actor = {
        canManageAgents: !context?.credentialScope && !cliToken && context?.identity?.role !== "viewer",
        userId:context?.identity?.userId ?? (cliToken ? auth.userDirectory?.security.cliOwner(String(cliToken.id)) ?? null : null), sessionKey:context?.sessionKey??null, credentialId:context?.credentialId??(cliToken ? String(cliToken.id) : null) };
      const requestArgs = body.value && typeof body.value === "object" && !Array.isArray(body.value) ? body.value as JsonRow : {};
      const audit = permission !== "observe" && command !== "list_security_audit" && !["list_my_sessions","list_my_tokens","list_my_cli_tokens"].includes(command)
        ? auth.userDirectory?.security.audit(actor.userId,actor.credentialId,command,typeof requestArgs.id === "string" ? String(requestArgs.id) : null,"pending") : undefined;
      try {
        const result =
          ctx.desktop !== undefined && hasDesktopCommand(command)
            ? await dispatchDesktop(ctx, command, body.value as JsonRow)
            : await dispatch(ctx, command, body.value, actor);
        if (audit) auth.userDirectory?.security.finishAudit(audit,"success");
        return sendJson(response, 200, result, { noStore: true, head: false });
      } catch (error) {
        if (audit) auth.userDirectory?.security.finishAudit(audit,"failed");
        if (error instanceof CommandError) {
          return sendJson(
            response,
            error.status,
            { code: error.code, message: error.message },
            { noStore: true, head: false },
          );
        }
        const message = error instanceof Error ? error.message : String(error);
        return sendJson(
          response,
          400,
          { code: "command_failed", message },
          { noStore: true, head: false },
        );
      }
    }

    // ── /health ─────────────────────────────────────────────────────────────
    if (pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        return sendEmpty(response, 405, { allow: "GET,HEAD" });
      }
      return sendJson(response, 200, { status: "ok" }, { noStore: false, head });
    }

    // ── 其他 /api/*：API 错误，绝不回退 SPA ─────────────────────────────────
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      if (method === "GET" || method === "HEAD" || method === "POST") {
        return sendEmpty(response, 404);
      }
      return sendEmpty(response, 405, { allow: "GET,HEAD,POST" });
    }

    // ── 静态资源 / SPA fallback ─────────────────────────────────────────────
    if (method !== "GET" && method !== "HEAD") {
      return sendEmpty(response, 405, { allow: "GET,HEAD" });
    }
    try {
      const range = typeof request.headers.range === "string" ? request.headers.range : undefined;
      const result = await serveStatic(options.staticDir, pathname, range);
      response.writeHead(result.status, result.headers);
      response.end(head ? undefined : result.body);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendText(response, 500, message, { noStore: false, head });
    }
  };

  return {
    context: ctx,
    listen(addr: string): Promise<void> {
      const { host, port } = parseAddr(addr);
      return new Promise((resolve, reject) => {
        server = createServer((request, response) => {
          void handler(request, response).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            if (!response.headersSent) {
              sendText(response, 500, message, { noStore: false, head: false });
            } else {
              response.end();
            }
          });
        });
        server.once("error", reject);
        server.listen(port, host, () => {
          console.log(`Flowlet Web Host 已启动：${addr}（静态界面 ${options.staticDir}）`);
          resolve();
        });
      });
    },
    address(): { host: string; port: number } | null {
      const bound = server?.address();
      if (bound === null || bound === undefined || typeof bound === "string") return null;
      return { host: bound.address, port: bound.port };
    },
    async close(): Promise<void> {
      await closeA2aGateway(ctx);
      const active = server;
      if (active === null) return Promise.resolve();
      return new Promise((resolve) => {
        active.close(() => resolve());
        active.closeAllConnections?.();
      });
    },
  };
}

/** 供 index.ts 记录启动信息时复用（与 Node Host headless tracing 行保持近似）。 */
export function webStartupSummary(publicProxyUrl: string, deviceId: string): JsonRow {
  return { public_proxy_url: publicProxyUrl, device_id: deviceId };
}
