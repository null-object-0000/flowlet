const { adminAuthConfigFromEnv, AdminAuth } = await import("../packages/flowlet-core/src/web/auth.ts");
const m = await import("../packages/flowlet-core/src/web/auth-oidc-provider.ts");
const ENV = {
  FLOWLET_ADMIN_AUTH_MODE: "oidc", FLOWLET_PUBLIC_WEB_URL: "http://10.0.0.5:20134",
  FLOWLET_OIDC_ISSUER: "http://git.intra.example.com",
  FLOWLET_OIDC_DISCOVERY_URL: "https://git.intra.example.com/.well-known/openid-configuration",
  FLOWLET_OIDC_ALLOW_HTTP_ISSUER: "1", FLOWLET_OIDC_CLIENT_ID: "app-id", FLOWLET_OIDC_CLIENT_SECRET: "app-secret",
  FLOWLET_OIDC_ALLOWED_SUBS: "94", FLOWLET_OIDC_ADMIN_SUBS: "94",
};
const box = { encrypt: (p) => `v1:${Buffer.from(p).toString("base64")}`, decrypt: (e) => Buffer.from(e.slice(3), "base64").toString() };
const meta = new Map();
const storage = { getAppMeta: (k) => meta.get(k) ?? null, setAppMeta: (k, v) => meta.set(k, v) };
const first = AdminAuth.fromConfig(adminAuthConfigFromEnv(ENV));
const r = m.saveOidcProvider(storage, box, { issuer: "https://git.company.com", client_id: "cfg", client_secret: "secret-2", allowed_groups: ["a/b"], admin_subs: ["7"] }, { envConfig: first.oidcDeployment, publicWebUrls: first.config.publicWebUrls });
first.applyOidcConfig(r.config);
const restarted = AdminAuth.fromConfig(adminAuthConfigFromEnv(ENV));
console.log("before restore deployment:", restarted.oidcDeployment?.issuer);
const res = m.applyStoredOidcOnStartup(restarted, storage, box);
console.log("restore:", res, "deployment:", restarted.oidcDeployment?.issuer, restarted.oidcDeployment?.source);
const { oidcConfigFromStored } = m;
console.log("debug?", typeof oidcConfigFromStored);
