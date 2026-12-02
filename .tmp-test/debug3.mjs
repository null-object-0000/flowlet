import { readFileSync } from "node:fs";
const src = readFileSync("packages/flowlet-core/src/web/auth.ts", "utf8");
const i = src.indexOf("signingAlgs,");
console.log(JSON.stringify(src.slice(i, i + 80)));
const auth = await import("../packages/flowlet-core/src/web/auth.ts?ts=3");
const cfg = auth.adminAuthConfigFromEnv({ FLOWLET_ADMIN_AUTH_MODE: "oidc", FLOWLET_PUBLIC_WEB_URL: "http://a", FLOWLET_OIDC_ISSUER: "https://x.example.com", FLOWLET_OIDC_CLIENT_ID: "a", FLOWLET_OIDC_CLIENT_SECRET: "b", FLOWLET_OIDC_ALLOWED_SUBS: "1" });
console.log(Object.keys(cfg.oidc), cfg.oidc.source);
