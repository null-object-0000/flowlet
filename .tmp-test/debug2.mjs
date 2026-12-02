const { adminAuthConfigFromEnv, AdminAuth } = await import("../packages/flowlet-core/src/web/auth.ts");
const cfg = adminAuthConfigFromEnv({ FLOWLET_ADMIN_AUTH_MODE: "oidc", FLOWLET_PUBLIC_WEB_URL: "http://10.0.0.5:20134", FLOWLET_OIDC_ISSUER: "https://x.example.com", FLOWLET_OIDC_CLIENT_ID: "a", FLOWLET_OIDC_CLIENT_SECRET: "b", FLOWLET_OIDC_ALLOWED_SUBS: "1" });
const auth = AdminAuth.fromConfig(cfg);
console.log("seed source:", auth.oidcDeployment?.source, "config source:", auth.config.oidc?.source);
const stored = { ...structuredClone(cfg.oidc), source: "stored", issuer: "https://new" };
auth.applyOidcConfig(stored);
console.log("after apply, deployment:", auth.oidcDeployment?.issuer);
