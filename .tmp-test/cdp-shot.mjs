// 用 Chrome DevTools Protocol 给「设置 → 登录与访问」拍图（避免额外依赖）。
import { spawn } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";

const CHROME = "/usr/bin/google-chrome";
const PORT = 9333;
const profile = `.tmp-test/chrome-profile`;
rmSync(profile, { recursive: true, force: true });
const child = spawn(CHROME, ["--headless=new", "--no-sandbox", "--no-proxy-server", "--proxy-bypass-list=*", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1280,900", "about:blank"], { stdio: "ignore" });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(1500);
let targets;
for (let i = 0; i < 50; i += 1) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch { /* retry */ }
  await wait(200);
}
const page = targets.find((t) => t.type === "page");
console.error("DEBUG targets:", JSON.stringify(targets.map((t) => [t.type, t.url])));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); ws.send(JSON.stringify({ id: next, method, params })); });

await send("Page.enable");
await send("Network.enable");
await send("Network.setBypassServiceWorker", { bypass: true });
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
const errors = [];
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
});

async function open(url, { theme } = {}) {
  await send("Page.navigate", { url: "http://127.0.0.1:20881/" });
  await wait(1500);
  await send("Runtime.evaluate", { expression: `sessionStorage.setItem("flowlet.web.admin-token","0123456789abcdef0123456789");${theme ? `localStorage.setItem("flowlet.theme","${theme}");` : ""}` });
  await send("Page.navigate", { url });
  await wait(2500);
}
async function shot(file) {
  const result = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(file, Buffer.from(result.result.data, "base64"));
}
async function evalJs(expression) { const r = await send("Runtime.evaluate", { expression, returnByValue: true }); return r.result?.result?.value; }

await open("http://127.0.0.1:20881/#/settings?tab=auth");
await shot(".tmp-test/auth-light.png");
await evalJs(`(() => { const el = document.querySelector("[class*='_panelBody']"); if (el) el.scrollTop = el.scrollHeight; return el?.scrollHeight; })()`);
await wait(600);
await shot(".tmp-test/auth-light-bottom.png");
await evalJs(`document.querySelector("details")?.setAttribute("open",""); document.querySelector("details")?.scrollIntoView(); true`);
await wait(500);
await shot(".tmp-test/auth-advanced.png");
await open("http://127.0.0.1:20881/#/settings?tab=auth", { theme: "dark" });
await shot(".tmp-test/auth-dark.png");
console.log("console errors:", JSON.stringify(errors.slice(0, 5)));
ws.close();
child.kill("SIGKILL");
process.exit(0);
