// 本地演示宿主：真实 Web Host + 假 GitLab IdP + 预置的「界面配置」OIDC 状态，供截图检查布局。
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";

const ROOT = process.cwd();
const dir = mkdtempSync(join(ROOT, ".tmp-test", "run-"));
const dataDir = join(dir, "data");
mkdirSync(dataDir, { recursive: true });
const staticDir = join(ROOT, "dist-web");

const idp = createServer((req, res) => {
  if (req.url === "/.well-known/openid-configuration") {
    const base = `http://127.0.0.1:${idp.address().port}`;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, jwks_uri: `${base}/oauth/discovery/keys`, code_challenge_methods_supported: ["S256"] }));
    return;
  }
  if (req.url === "/oauth/token") {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "invalid_grant" }));
    return;
  }
  res.statusCode = 404; res.end();
});
await new Promise((r) => idp.listen(0, "127.0.0.1", r));
const idpBase = `http://127.0.0.1:${idp.address().port}`;

Object.assign(process.env, {
  FLOWLET_DB_PATH: join(dataDir, "flowlet.sqlite"),
  FLOWLET_CONFIG_PATH: join(dataDir, "config.json"),
  FLOWLET_CATALOG_DIR: ROOT,
  FLOWLET_STATIC_DIR: staticDir,
  FLOWLET_RUNTIME_ROOT_URL: `file://${ROOT}/packages/flowlet-desktop/dist-host/runtime`,
  FLOWLET_WEB_ADDR: "127.0.0.1:20881",
  FLOWLET_BIND_ADDR: "127.0.0.1:0",
  FLOWLET_DISABLE_BACKGROUND_TASKS: "1",
  FLOWLET_ADMIN_AUTH_MODE: "oidc",
  FLOWLET_PUBLIC_WEB_URL: "http://10.100.217.60:20134",
  FLOWLET_OIDC_ISSUER: idpBase,
  FLOWLET_OIDC_DISCOVERY_URL: `${idpBase}/.well-known/openid-configuration`,
  FLOWLET_OIDC_ALLOW_HTTP_ISSUER: "1",
  FLOWLET_OIDC_INSECURE_HTTP: "1",
  FLOWLET_OIDC_CLIENT_ID: "app-id",
  FLOWLET_OIDC_CLIENT_SECRET: "app-secret",
  FLOWLET_OIDC_ALLOWED_SUBS: "94",
  FLOWLET_OIDC_ADMIN_SUBS: "94",
  FLOWLET_ADMIN_ALLOW_TOKEN_LOGIN: "1",
  FLOWLET_ADMIN_TOKEN: "0123456789abcdef01234567",
});

const { adminAuthConfigFromEnv } = await import(join(ROOT, "packages/flowlet-core/src/web/auth.ts"));
console.log("ADMIN_ALLOW_TOKEN_LOGIN:", process.env.FLOWLET_ADMIN_ALLOW_TOKEN_LOGIN, "token len:", (process.env.FLOWLET_ADMIN_TOKEN ?? "").length);
const { createWebHost } = await import(join(ROOT, "packages/flowlet-core/src/web/index.ts"));
const { dispatch } = await import(join(ROOT, "packages/flowlet-core/src/web/commands.ts"));
const { AdminAuth } = await import(join(ROOT, "packages/flowlet-core/src/web/auth.ts"));
const { SqliteStorage } = await import(join(ROOT, "packages/flowlet-core/src/storage/index.ts"));

const storage = new SqliteStorage(join(dataDir, "flowlet.sqlite"));
const auth = AdminAuth.fromEnv(process.env);
const secretsBox = { encrypt: (v) => `v1:${Buffer.from(v).toString("base64")}`, decrypt: (v) => Buffer.from(v.replace(/^v1:/, ""), "base64").toString() };
const host = createWebHost({
  storage, proxy: null, runtimeConfig: null, bindConfig: null, catalogDir: ROOT,
  configPath: join(dataDir, "config.json"), channelsConfig: {}, adminToken: process.env.FLOWLET_ADMIN_TOKEN,
  auth, secrets: secretsBox, clientToken: "client-token", staticDir, publicProxyUrl: "", deviceIdentity: {},
});
await host.listen("127.0.0.1:20881");
const ctx = host.context;
// 预置：先在 token 模式里把两份配置写进库，再切 oidc 模式——模拟「线上已经用过界面配置」的实例。
await dispatch(ctx, "set_github_auth_provider", { client_id: "gh-app", client_secret: "gh-secret", allowed_logins: ["changen"], admin_logins: ["changen"] });
await dispatch(ctx, "set_oidc_auth_provider", {
  issuer: idpBase, client_id: "app-id",
  allowed_subs: ["94", "101"], allowed_groups: ["platform/infra"], allowed_domains: ["company.com"],
  admin_subs: ["94"], allow_http_issuer: true, insecure_http: true,
});
// 浏览器仍然拿 Bearer（ALLOW_TOKEN_LOGIN=1），这样截图不需要走真实 GitLab 登录。
await dispatch(ctx, "set_admin_login_mode", { enabled: ["oidc", "github"] });
auth.applyOidcConfig(null); // 演示用：只留静态凭据 + GitHub 开关，避免依赖真实 GitLab 登录
console.log("allowTokenLogin:", auth.config.allowTokenLogin, "mode:", auth.mode());
console.log("READY http://127.0.0.1:20881/#/settings?tab=auth");
