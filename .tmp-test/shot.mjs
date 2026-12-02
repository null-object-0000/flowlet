// 单进程：演示宿主 → Chrome 截图 → 退出（绕开后台进程被回收的问题）。
import { spawn } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const host = spawn(process.execPath, [".tmp-test/serve.mjs"], { cwd: process.cwd(), env: { ...process.env, TMPDIR: `${process.cwd()}/.tmp-test` }, stdio: ["ignore", "pipe", "pipe"] });
host.stderr.on("data", (c) => process.stderr.write(c));
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("host timeout")), 60000);
  host.stdout.on("data", (chunk) => { if (String(chunk).includes("READY")) { clearTimeout(timer); resolve(); } });
});
const PORT = 9333;
const profile = ".tmp-test/chrome-profile";
rmSync(profile, { recursive: true, force: true });
const chrome = spawn("/usr/bin/google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-proxy-server", "--proxy-bypass-list=*", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1280,900", "about:blank"], { stdio: "ignore" });
let targets = null;
for (let i = 0; i < 60; i += 1) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch { /* retry */ }
  await wait(200);
}
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
});
const send = (method, params = {}) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); ws.send(JSON.stringify({ id: next, method, params })); });
const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.result?.value;
const shot = async (file) => { const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(file, Buffer.from(r.result.data, "base64")); };
const waitFor = async (expression, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await evalJs(expression)) return true; await wait(300); } return false; };

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

async function open(theme) {
  await send("Page.navigate", { url: "http://127.0.0.1:20881/" });
  await wait(1500);
  await send("Page.reload");
  await wait(1200);
  await send("Runtime.evaluate", { expression: `sessionStorage.setItem("flowlet.web.admin-token","0123456789abcdef012345678989");${theme ? `localStorage.setItem("flowlet.theme","${theme}");` : 'localStorage.removeItem("flowlet.theme");'} true` });
  await send("Page.navigate", { url: "http://127.0.0.1:20881/#/settings?tab=auth" });
  await wait(2500);
  // OIDC 实例不读 Bearer：在登录框里输入部署侧兜底凭据
  await evalJs(`(() => { const input = document.querySelector("input[type=password]"); return !!input; })()`);
  const setNative = `(() => {
    const input = document.querySelector("input[type=password]");
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, "0123456789abcdef0123456789");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`;
  await evalJs(setNative);
  await wait(300);
  console.log("typed value:", await evalJs(`document.querySelector("input[type=password]")?.value`));
  await evalJs(`Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === "登录")?.click(); true`);
  await wait(1500);
  console.log("after login head:", (await evalJs("document.body.innerText.slice(0,80)"))?.replace(/\n/g, " | "));
  const ready = await waitFor(`document.body.innerText.includes("绑定 GitLab 应用")`, 15000);
  console.log("ready:", ready, "text head:", (await evalJs("document.body.innerText.slice(0,120)"))?.replace(/\n/g, " | "));
  await wait(600);
}

await open();
await shot(".tmp-test/auth-light.png");
await evalJs(`(() => { const el = document.querySelector("[class*='_panelBody']"); if (el) el.scrollTop = el.scrollHeight; })()`);
await wait(500);
await shot(".tmp-test/auth-light-bottom.png");
await evalJs(`document.querySelector("details")?.setAttribute("open",""); document.querySelector("details")?.scrollIntoView({block:"center"}); true`);
await wait(400);
await shot(".tmp-test/auth-advanced.png");
await open("dark");
await shot(".tmp-test/auth-dark.png");
console.log("console errors:", JSON.stringify(errors.slice(0, 5)));
ws.close(); chrome.kill("SIGKILL"); host.kill("SIGKILL");
process.exit(0);
