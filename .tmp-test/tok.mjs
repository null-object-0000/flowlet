const { adminAuthConfigFromEnv, AdminAuth } = await import("../packages/flowlet-core/src/web/auth.ts");
const env = { FLOWLET_ADMIN_AUTH_MODE: "oidc", FLOWLET_PUBLIC_WEB_URL: "http://127.0.0.1:20881", FLOWLET_OIDC_ISSUER: "https://x.example.com", FLOWLET_OIDC_CLIENT_ID: "a", FLOWLET_OIDC_CLIENT_SECRET: "b", FLOWLET_OIDC_ALLOWED_SUBS: "1", FLOWLET_ADMIN_ALLOW_TOKEN_LOGIN: "1", FLOWLET_ADMIN_TOKEN: "0123456789abcdef01234567" };
const auth = AdminAuth.fromConfig(adminAuthConfigFromEnv(env));
console.log(auth.config.allowTokenLogin, auth.mode(), auth.staticToken()?.length, auth.authenticate({ authorization: "Bearer 0123456789abcdef01234567" }));
