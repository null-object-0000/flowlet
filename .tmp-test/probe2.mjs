import { spawn } from "node:child_process";
const host = spawn(process.execPath, [".tmp-test/serve.mjs"], { cwd: process.cwd(), env: { ...process.env, TMPDIR: `${process.cwd()}/.tmp-test` }, stdio: ["ignore", "pipe", "pipe"] });
let out = "";
host.stdout.on("data", (c) => { out += String(c); });
host.stderr.on("data", (c) => { process.stderr.write(c); });
await new Promise((resolve) => { const t = setInterval(() => { if (out.includes("READY")) { clearInterval(t); resolve(); } }, 100); });
const base = "http://127.0.0.1:20881";
for (const path of ["/api/session", "/api/commands/get_admin_login_mode"]) {
  for (const auth of ["Bearer 0123456789abcdef0123456789", "Bearer 0123456789abcdef012345678989"]) {
    const r = await fetch(base + path, { method: path.includes("commands") ? "POST" : "GET", headers: { authorization: auth, "content-type": "application/json" }, body: path.includes("commands") ? "{}" : undefined });
    console.log(path, auth.slice(7, 15), r.status);
  }
}
host.kill("SIGKILL");
process.exit(0);
