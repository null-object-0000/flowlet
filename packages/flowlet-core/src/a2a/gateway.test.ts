import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { before, after, describe, it } from "node:test";
import { SqliteStorage } from "../storage/index.ts";
import { SecretBox } from "../storage/secret-box.ts";
import { createWebHost, type WebHost } from "../web/index.ts";
import { AdminAuth } from "../web/auth.ts";
import { validateAddress } from "./network.ts";
import { A2aObserver, a2aGateway } from "./gateway.ts";
import {
  client,
  methods,
  type SessionUpdate,
  type RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import { createAcpBridge } from "../../../flowlet-cred/src/acp.ts";
import { RemoteAcp } from "../../../flowlet-cred/src/acp-remote.ts";

const ADMIN = "a2a-test-admin-credential";
const UPSTREAM = "a2a-test-upstream-private-token";
let server: Server;
let upstream = "";
let web: WebHost;
let base = "";
let storage: SqliteStorage;
let directory = "";
let key = "";
let keyId = "";
let received: { body: string; authorization?: string }[] = [];
let behavior = "normal";
let endpointOrigin: string | null = null;
let streamBytes = "";
let capabilities: Record<string, unknown> = {
  streaming: true,
  pushNotifications: true,
  extendedAgentCard: true,
};
let extensionHeader: string | undefined;

function input(id = "research") {
  return {
    id,
    name: "Research",
    cardUrl: `${upstream}/.well-known/agent-card.json`,
    enabled: true,
    allowPrivateNetwork: true,
    timeoutSeconds: 10,
    upstreamToken: UPSTREAM,
  };
}
async function command(name: string, args = {}): Promise<any> {
  const res = await fetch(`${base}/api/commands/${name}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ADMIN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body;
}
async function call(
  method: string,
  token = key,
  agent = "research",
  params: unknown = {
    message: {
      role: "ROLE_USER",
      messageId: "msg-1",
      parts: [{ text: "你好" }],
    },
  },
) {
  return fetch(`${base}/a2a/${agent}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "a2a-version": "1.0",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "rpc-1", method, params }),
  });
}

before(async () => {
  server = createServer(async (req, res) => {
    if (req.method === "GET") {
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/.well-known/agent-card.json" });
        res.end();
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          name: "Research",
          description: "A generic independent agent",
          version: "1.0.0",
          defaultInputModes: ["text/plain"],
          defaultOutputModes: ["text/plain"],
          supportedInterfaces: [
            {
              url: `${endpointOrigin ?? upstream}/rpc`,
              protocolBinding: "JSONRPC",
              protocolVersion: "1.0",
            },
          ],
          capabilities,
          skills: [
            {
              id: "research",
              name: "Research",
              description: "Research",
              tags: [],
            },
          ],
          signatures: [{ signature: "invalid-after-rewrite" }],
        }),
      );
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    received.push({ body, authorization: req.headers.authorization });
    assert.equal(req.headers.authorization, `Bearer ${UPSTREAM}`);
    const rpc = JSON.parse(body);
    extensionHeader = req.headers["a2a-extensions"] as string | undefined;
    if (behavior === "missing-method") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          error: { code: -32601, message: "not implemented" },
        }),
      );
      return;
    }
    if (behavior === "specific-error") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          error: {
            code: -32007,
            message: "ExtendedAgentCardNotConfiguredError",
            data: [{ "@type": "example", detail: "not configured" }],
          },
        }),
      );
      return;
    }
    if (rpc.method === "GetExtendedAgentCard") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            name: "Extended Research",
            description: "Extended private skills",
            version: "1.0",
            defaultInputModes: ["text/plain"],
            defaultOutputModes: ["text/plain"],
            capabilities,
            supportedInterfaces: [
              {
                url: upstream + "/rpc",
                protocolBinding: "JSONRPC",
                protocolVersion: "1.0",
              },
            ],
            signatures: [{ signature: "upstream" }],
            securitySchemes: { private: {} },
            security: [{ private: [] }],
            skills: [
              {
                id: "private-skill",
                name: "Private skill",
                description: "Private skill",
                tags: [],
              },
            ],
          },
        }),
      );
      return;
    }
    if (behavior === "empty-error") {
      res.writeHead(429);
      res.end();
      return;
    }
    if (behavior === "partial" || behavior === "hang") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        "data: " +
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              task: {
                id: "partial",
                contextId: "partial-context",
                status: { state: "TASK_STATE_WORKING" },
              },
            },
          }) +
          "\n\n",
      );
      if (behavior === "partial") res.end();
      return;
    }
    if (behavior === "invalid-json") {
      res.setHeader("content-type", "application/json");
      res.end("{broken");
      return;
    }
    if (behavior === "echo") {
      res.setHeader("content-type", "application/json");
      res.setHeader("a2a-extensions", "https://example.com/ext");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: { message: { ...rpc.params.message, role: "ROLE_AGENT" } },
        }),
      );
      return;
    }
    if (behavior === "error") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          error: { code: -32602, message: "invalid task" },
        }),
      );
      return;
    }
    if (
      rpc.method === "SendStreamingMessage" ||
      rpc.method === "SubscribeToTask"
    ) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      streamBytes =
        ": keepalive\n\ndata: " +
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            task: {
              id: "t-stream",
              contextId: "c-stream",
              status: { state: "TASK_STATE_WORKING" },
            },
          },
        }) +
        "\n\ndata: " +
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            statusUpdate: {
              taskId: "t-stream",
              contextId: "c-stream",
              status: {
                state: "TASK_STATE_COMPLETED",
                message: { parts: [{ text: "你好世界" }] },
              },
            },
          },
        }) +
        "\n\n: done\n\n";
      // Split inside UTF-8 and JSON boundaries.
      const bytes = Buffer.from(streamBytes);
      for (let i = 0; i < bytes.length; i += 7)
        res.write(bytes.subarray(i, i + 7));
      res.end();
      return;
    }
    res.setHeader("content-type", "application/json");
    const result =
      rpc.method === "ListTasks"
        ? { tasks: [] }
        : {
            task: {
              id: "task-1",
              contextId: "context-1",
              status: {
                state:
                  rpc.method === "CancelTask"
                    ? "TASK_STATE_CANCELED"
                    : "TASK_STATE_COMPLETED",
              },
              artifacts: [{ artifactId: "answer", parts: [{ text: "你好" }] }],
            },
          };
    res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  upstream = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  directory = mkdtempSync(path.join(tmpdir(), "flowlet-a2a-"));
  writeFileSync(path.join(directory, "config.json"), "{}");
  storage = new SqliteStorage(path.join(directory, "test.db"));
  const bindConfig = {
    host: "127.0.0.1",
    port: 0,
    allow_lan: false,
    default_client_token: "model-token",
  };
  const snapshot = {
    channels: [],
    accounts: [],
    routes: [],
    rules: [],
    virtual_models: [],
  };
  web = createWebHost({
    storage,
    secrets: SecretBox.loadOrCreate(directory),
    proxy: {
      start: async () => {},
      stop: async () => {},
      status: () => ({
        running: false,
        bind_addr: "127.0.0.1:0",
        started_at: null,
      }),
      bindConfig: () => bindConfig,
      setBindConfig: () => {},
    },
    runtimeConfig: {
      snapshot: () => snapshot,
      replace: () => {},
      update: (fn) => fn(snapshot),
    },
    bindConfig,
    configPath: path.join(directory, "config.json"),
    catalogDir: directory,
    staticDir: directory,
    adminToken: ADMIN,
    auth: AdminAuth.fromEnv({
      FLOWLET_ADMIN_AUTH_MODE: "token",
      FLOWLET_ADMIN_TOKEN: ADMIN,
    }),
    clientToken: "model-token",
    publicProxyUrl: "",
    deviceIdentity: {
      schema_version: 1,
      device_id: "test",
      created_at: "2026-11-12",
      display_name: "Test",
      platform: "linux",
      app_version: "test",
    },
  });
  await web.listen("127.0.0.1:0");
  base = `http://127.0.0.1:${web.address()!.port}`;
});
after(async () => {
  await web?.close();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  storage?.close();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe("generic A2A gateway through real Host command and HTTP boundaries", () => {
  it("observes multiline SSE frames split inside UTF-8 without changing payloads", () => {
    const observer = new A2aObserver();
    const event =
      JSON.stringify(
        {
          result: {
            task: {
              id: "task-unicode",
              contextId: "中文",
              status: { state: "TASK_STATE_COMPLETED" },
            },
          },
        },
        null,
        2,
      )
        .split("\n")
        .map((line) => `data: ${line}`)
        .join("\r\n") + "\r\n\r\n";
    for (const byte of Buffer.from(event)) observer.feed(Buffer.from([byte]));
    assert.equal(observer.contextId, "中文");
    assert.equal(observer.taskId, "task-unicode");
    assert.equal(observer.finished, true);
  });
  it("rejects private/metadata/tunneled destinations unless explicitly allowed", () => {
    assert.throws(() => validateAddress("127.0.0.1", false));
    assert.doesNotThrow(() => validateAddress("10.1.2.3", true));
    for (const ip of [
      "169.254.169.254",
      "0.0.0.0",
      "::ffff:127.0.0.1",
      "fe80::1",
      "ff02::1",
    ])
      assert.throws(() => validateAddress(ip, true));
  });
  it("registers a card, encrypts upstream credentials and returns no secret", async () => {
    const agent = await command("save_a2a_agent", { input: input() });
    assert.equal(agent.endpoint, `${upstream}/rpc`);
    assert.equal(agent.hasUpstreamToken, true);
    assert.ok(!JSON.stringify(agent).includes(UPSTREAM));
    assert.ok(!("tokenCipher" in agent));
    const stored = storage
      .database()
      .prepare("SELECT value FROM a2a_agents")
      .get()!;
    assert.ok(!String(stored.value).includes(UPSTREAM));
    const created = await command("create_a2a_key", {
      name: "Hermes",
      agentIds: ["research"],
    });
    key = created.token;
    keyId = created.id;
    assert.ok(
      !JSON.stringify(
        storage.database().prepare("SELECT * FROM a2a_keys").all(),
      ).includes(key),
    );
  });
  it("rejects cross-origin endpoints and card redirects without following them", async () => {
    endpointOrigin = "https://other.example.com";
    const bad = await fetch(`${base}/api/commands/save_a2a_agent`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ADMIN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ input: input("other") }),
    });
    assert.equal(bad.status, 400);
    endpointOrigin = null;
    const redirect = await fetch(`${base}/api/commands/inspect_a2a_agent`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ADMIN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        input: { ...input(), cardUrl: `${upstream}/redirect` },
      }),
    });
    assert.equal(redirect.status, 400);
  });
  it("accepts the model Client Token and retains legacy scoped-key compatibility", async () => {
    for (const token of ["", ADMIN, "wrong-token"])
      assert.equal((await call("SendMessage", token)).status, 401);
    await command("save_a2a_agent", { input: input("second") });
    assert.equal((await call("SendMessage", "model-token")).status, 200);
    assert.equal(
      (await call("SendMessage", "model-token", "second")).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${base}/a2a/research/.well-known/agent-card.json`, {
          headers: { authorization: "Bearer model-token" },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${base}/api/commands/list_a2a_agents`, {
          method: "POST",
          headers: { authorization: "Bearer model-token" },
          body: "{}",
        })
      ).status,
      401,
    );
    const live = web.context.proxy.bindConfig();
    const previous = live.default_client_token;
    try {
      live.default_client_token = "rotated-client-token";
      assert.equal((await call("SendMessage", "model-token")).status, 401);
      assert.equal(
        (await call("SendMessage", "rotated-client-token")).status,
        200,
      );
      live.default_client_token = "";
      assert.equal(
        (await call("SendMessage", "rotated-client-token")).status,
        401,
      );
      assert.equal((await call("SendMessage", "")).status, 401);
    } finally {
      live.default_client_token = previous;
    }

    assert.equal((await call("SendMessage", key, "second")).status, 401);
    assert.equal(
      (
        await fetch(`${base}/api/commands/list_a2a_agents`, {
          method: "POST",
          headers: { authorization: `Bearer ${key}` },
          body: "{}",
        })
      ).status,
      401,
    );
  });
  it("rewrites discovery to gateway URLs/security and drops invalid signatures", async () => {
    const r = await fetch(`${base}/a2a/research/.well-known/agent-card.json`, {
      headers: { authorization: `Bearer ${key}` },
    });
    const card: any = await r.json();
    assert.equal(card.supportedInterfaces[0].url, `${base}/a2a/research`);
    assert.equal(card.signatures, undefined);
    assert.deepEqual(card.securityRequirements, [
      { schemes: { flowlet: { list: [] } } },
    ]);
    assert.deepEqual(
      card.skills[0].securityRequirements,
      card.securityRequirements,
    );
    assert.equal(card.capabilities.pushNotifications, true);
    assert.equal(
      card.securitySchemes.flowlet.httpAuthSecurityScheme.scheme,
      "bearer",
    );
  });
  it("passes IDs and payload unchanged, replaces credentials, observes real task state", async () => {
    const res = await call("SendMessage");
    const result: any = await res.json();
    assert.equal(result.result.task.id, "task-1");
    assert.equal(JSON.parse(received.at(-1)!.body).id, "rpc-1");
    assert.equal(received.at(-1)!.authorization, `Bearer ${UPSTREAM}`);
    const logs = await command("list_a2a_calls");
    assert.equal(logs[0].taskId, "task-1");
    assert.equal(logs[0].contextId, "context-1");
    assert.equal(logs[0].state, "TASK_STATE_COMPLETED");
  });
  it("streams exact bytes, including keepalives, and observes the terminal event", async () => {
    const res = await call("SendStreamingMessage");
    assert.equal(await res.text(), streamBytes);
    const logs = await command("list_a2a_calls");
    assert.equal(logs[0].taskId, "t-stream");
    assert.equal(logs[0].state, "TASK_STATE_COMPLETED");
    assert.equal(logs[0].error, null);
  });
  it("forwards task query, listing and cancellation without creating another task", async () => {
    for (const method of ["GetTask", "ListTasks", "CancelTask"]) {
      const res = await call(method, key, "research", {
        id: "task-1",
        contextId: "context-1",
      });
      assert.equal(res.status, 200);
      await res.arrayBuffer();
      assert.equal(JSON.parse(received.at(-1)!.body).method, method);
    }
  });
  it("subscribes without issuing a new message and preserves SSE bytes", async () => {
    const response = await call("SubscribeToTask", key, "research", {
      id: "t-stream",
    });
    assert.equal(await response.text(), streamBytes);
    assert.equal(JSON.parse(received.at(-1)!.body).method, "SubscribeToTask");
  });
  it("passes raw files, URLs, structured data and asynchronous configuration unchanged", async () => {
    behavior = "echo";
    const params = {
      message: {
        messageId: "multipart",
        role: "ROLE_USER",
        contextId: "context-1",
        referenceTaskIds: ["old-task"],
        parts: [
          { raw: "aGVsbG8=", mediaType: "image/png", filename: "tiny.png" },
          {
            url: "https://files.example/document.pdf",
            mediaType: "application/pdf",
          },
          { data: { severity: "low", rows: [1, 2] } },
        ],
      },
      configuration: {
        returnImmediately: true,
        historyLength: 0,
        acceptedOutputModes: ["application/json"],
      },
      metadata: { trace: "opaque" },
    };
    const response = await call("SendMessage", key, "research", params);
    assert.equal(
      response.headers.get("a2a-extensions"),
      "https://example.com/ext",
    );
    const value = (await response.json()) as any;
    assert.deepEqual(value.result.message.parts, params.message.parts);
    assert.deepEqual(JSON.parse(received.at(-1)!.body).params, params);
    behavior = "normal";
  });
  it("distinguishes invalid upstream responses from specific protocol errors", async () => {
    behavior = "invalid-json";
    assert.equal(
      ((await (await call("GetTask")).json()) as any).error.code,
      -32006,
    );
    behavior = "specific-error";
    const response = await call("GetExtendedAgentCard");
    const value = (await response.json()) as any;
    assert.equal(value.error.code, -32007);
    assert.equal(value.error.data[0].detail, "not configured");
    behavior = "normal";
    for (const state of [
      "TASK_STATE_INPUT_REQUIRED",
      "TASK_STATE_AUTH_REQUIRED",
    ]) {
      const observer = new A2aObserver();
      observer.observe({
        result: { statusUpdate: { taskId: "awaiting", status: { state } } },
      });
      assert.equal(observer.finished, true);
      assert.equal(observer.state, state);
    }
  });
  it("forwards every push configuration operation with its original payload", async () => {
    for (const method of [
      "CreateTaskPushNotificationConfig",
      "GetTaskPushNotificationConfig",
      "ListTaskPushNotificationConfigs",
      "DeleteTaskPushNotificationConfig",
    ]) {
      const params = {
        taskId: "task-1",
        id: "notify-1",
        url: "https://callback.example/notify",
        token: "callback-credential",
        authentication: { scheme: "Bearer", credentials: "callback-secret" },
      };
      const response = await call(method, key, "research", params);
      assert.equal(response.status, 200);
      await response.text();
      assert.deepEqual(JSON.parse(received.at(-1)!.body).params, params);
    }
  });
  it("rewrites authenticated extended cards while preserving private skills", async () => {
    const response = await call(
      "GetExtendedAgentCard",
      key,
      "research",
      undefined,
    );
    const card = ((await response.json()) as any).result;
    assert.equal(card.name, "Extended Research");
    assert.equal(card.skills[0].id, "private-skill");
    assert.equal(card.supportedInterfaces[0].url, base + "/a2a/research");
    assert.equal(card.signatures, undefined);
    assert.deepEqual(card.security, [{ flowlet: [] }]);
    const noParams = await fetch(base + "/a2a/research", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "a2a-version": "1.0" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 88,
        method: "GetExtendedAgentCard",
      }),
    });
    assert.equal(
      ((await noParams.json()) as any).result.name,
      "Extended Research",
    );
  });
  it("returns canonical errors for optional capabilities and records local rejections", async () => {
    const previous = capabilities;
    capabilities = {};
    await command("save_a2a_agent", { input: input("limited") });
    const limitedKey = await command("create_a2a_key", {
      name: "limited",
      agentIds: ["limited"],
    });
    capabilities = previous;
    const count = received.length;
    for (const [method, code] of [
      ["SendStreamingMessage", -32004],
      ["SubscribeToTask", -32004],
      ["GetExtendedAgentCard", -32004],
      ["CreateTaskPushNotificationConfig", -32003],
      ["GetTaskPushNotificationConfig", -32003],
      ["ListTaskPushNotificationConfigs", -32003],
      ["DeleteTaskPushNotificationConfig", -32003],
    ] as const) {
      const response = await call(method, limitedKey.token, "limited");
      const value = (await response.json()) as any;
      assert.equal(value.error.code, code);
      assert.equal(value.id, "rpc-1");
    }
    const nested = await call("SendMessage", limitedKey.token, "limited", {
      message: { parts: [{ text: "hi" }] },
      configuration: {
        taskPushNotificationConfig: { url: "https://callback.example" },
      },
    });
    assert.equal(((await nested.json()) as any).error.code, -32003);
    assert.equal(received.length, count);
    const logs = await command("list_a2a_calls", { agentId: "limited" });
    assert.match(logs[0].error, /NotSupported|Unsupported/);
    behavior = "missing-method";
    const unsupported = await call("CancelTask");
    assert.equal(((await unsupported.json()) as any).error.code, -32004);
    behavior = "normal";
  });
  it("negotiates versions and required extensions without leaking arbitrary headers", async () => {
    const previous = capabilities;
    capabilities = {
      ...previous,
      extensions: [{ uri: "https://example.com/ext", required: true }],
    };
    await command("save_a2a_agent", { input: input("extended") });
    capabilities = previous;
    const extKey = await command("create_a2a_key", {
      name: "extensions",
      agentIds: ["extended"],
    });
    const count = received.length;
    for (const version of ["", "0.3", "2.0"]) {
      const response = await fetch(base + "/a2a/extended", {
        method: "POST",
        headers: {
          authorization: `Bearer ${extKey.token}`,
          "a2a-version": version,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ListTasks" }),
      });
      assert.equal(((await response.json()) as any).error.code, -32009);
    }
    const missing = await call("ListTasks", extKey.token, "extended", {});
    assert.equal(((await missing.json()) as any).error.code, -32008);
    assert.equal(received.length, count);
    const response = await fetch(base + "/a2a/extended", {
      method: "POST",
      headers: {
        authorization: `Bearer ${extKey.token}`,
        "a2a-version": "1.0",
        "a2a-extensions": "https://example.com/ext",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ListTasks" }),
    });
    assert.equal(((await response.json()) as any).result.tasks.length, 0);
    assert.equal(extensionHeader, "https://example.com/ext");
  });
  it("records JSON-RPC errors even when upstream HTTP status is 200; does not retry", async () => {
    behavior = "error";
    const count = received.length;
    const res = await call("GetTask");
    assert.equal(((await res.json()) as any).error.message, "invalid task");
    assert.equal(received.length, count + 1);
    behavior = "normal";
    const logs = await command("list_a2a_calls");
    assert.equal(logs[0].httpStatus, 200);
    assert.equal(logs[0].error, "invalid task");
  });
  it("honors capture switches, size limits and retention", async () => {
    web.context.logCapture.capture_req_body = false;
    web.context.logCapture.capture_res_body = false;
    await (await call("SendMessage")).arrayBuffer();
    let logs = await command("list_a2a_calls");
    assert.equal(logs[0].requestBody, null);
    assert.equal(logs[0].responseBody, null);
    web.context.logCapture.capture_req_body = true;
    web.context.logCapture.capture_res_body = true;
    web.context.logCapture.max_body_bytes = 20;
    await (await call("SendMessage")).arrayBuffer();
    logs = await command("list_a2a_calls");
    assert.ok(Buffer.byteLength(logs[0].requestBody) <= 20);
    assert.ok(Buffer.byteLength(logs[0].responseBody) <= 20);
    web.context.logCapture.body_retention_days = -1;
    web.context.logCapture.body_max_size_mb = 0;
    logs = await command("list_a2a_calls");
    assert.ok(
      logs[0].requestBody,
      "-1 day retention and 0 MB limit preserve bodies",
    );
    web.context.logCapture.body_retention_days = 0;
    logs = await command("list_a2a_calls");
    assert.ok(
      logs.every((l: { requestBody: unknown }) => l.requestBody === null),
    );
  });
  it("preserves empty error statuses and records unfinished SSE as incomplete", async () => {
    behavior = "empty-error";
    const empty = await call("SendMessage");
    assert.equal(empty.status, 429);
    assert.equal(await empty.text(), "");
    behavior = "partial";
    const partial = await call("SendStreamingMessage");
    await partial.text();
    behavior = "normal";
    const logs = await command("list_a2a_calls");
    assert.equal(logs[0].state, "TASK_STATE_WORKING");
    assert.match(logs[0].error, /未观察到终态/);
  });
  it("rejects invalid JSON/methods as JSON-RPC errors without invoking the agent", async () => {
    const count = received.length;
    const unknown = await call("NotAMethod");
    assert.equal(((await unknown.json()) as any).error.code, -32601);
    const invalid = await fetch(`${base}/a2a/research`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: "{",
    });
    assert.equal(((await invalid.json()) as any).error.code, -32700);
    assert.equal(received.length, count);
  });
  it("aborts the outgoing stream when the caller disconnects and records it", async () => {
    behavior = "hang";
    const controller = new AbortController();
    const res = await fetch(`${base}/a2a/research`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "a2a-version": "1.0" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "abort",
        method: "SendStreamingMessage",
        params: {},
      }),
      signal: controller.signal,
    });
    const reader = res.body!.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => {});
    behavior = "normal";
    for (let i = 0; i < 100; i++) {
      const logs = await command("list_a2a_calls");
      if (logs[0]?.error?.includes("中断")) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("caller disconnect was not recorded");
  });
  it("preserves stored credentials on edit, hot-disables and revokes keys", async () => {
    await command("save_a2a_agent", {
      input: { ...input(), upstreamToken: undefined, enabled: false },
    });
    assert.equal((await call("SendMessage")).status, 404);
    await command("save_a2a_agent", {
      input: { ...input(), upstreamToken: undefined },
    });
    assert.equal((await call("SendMessage")).status, 200);
    await command("revoke_a2a_key", { id: keyId });
    assert.equal((await call("SendMessage")).status, 401);
    await command("delete_a2a_agent", { id: "research" });
    assert.equal((await call("SendMessage")).status, 404);
    assert.ok((await command("list_a2a_calls")).length > 0);
  });
  it("registers ACP through the explicit management API and serves it with scoped A2A keys", async () => {
    const previous = process.env.FLOWLET_ENABLE_ACP;
    const fixture = fileURLToPath(
      new URL("../../../flowlet-agent-bridge/test-agent.mjs", import.meta.url),
    );
    const config = {
      ...input("acp-fixture"),
      syncUrl: "https://example.test/sync/test-only",
      protocol: "acp",
      upstreamToken: undefined,
      cardUrl: "",
      acp: {
        command: process.execPath,
        args: [fixture],
        cwd: path.dirname(fixture),
      },
    };
    delete process.env.FLOWLET_ENABLE_ACP;
    try {
      assert.equal(
        (await command("get_agent_gateway_capabilities")).acpRegistration,
        false,
      );
      const blocked = await fetch(`${base}/api/commands/save_a2a_agent`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${ADMIN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ input: config }),
      });
      assert.equal(blocked.status, 403);
      process.env.FLOWLET_ENABLE_ACP = "1";
      assert.equal(
        (await command("get_agent_gateway_capabilities")).acpRegistration,
        true,
      );
      const saved = await command("save_a2a_agent", { input: config });
      assert.equal(saved.protocol, "acp");
      assert.equal(saved.syncUrl, config.syncUrl);
      assert.ok(!("syncUrlCipher" in saved));
      const agents = await command("list_a2a_agents");
      assert.equal(agents.find((a: { id: string }) => a.id === config.id).syncUrl, config.syncUrl);
      const observed = a2aGateway(web.context).list(false).find(a => a.id === config.id)!;
      assert.ok(observed && !("syncUrl" in observed) && !("syncUrlCipher" in observed));
      const credential = await command("create_a2a_key", {
        name: "ACP test",
        agentIds: [config.id],
      });
      assert.equal((await call("SendMessage", ADMIN, config.id)).status, 401);
      const result = (await (
        await call("SendMessage", credential.token, config.id)
      ).json()) as any;
      assert.equal(result.result.task.status.state, "TASK_STATE_COMPLETED");
      assert.match(JSON.stringify(result), /你好/);
      await command("save_a2a_agent", { input: { ...config, enabled: false } });
      assert.equal(
        (await call("SendMessage", credential.token, config.id)).status,
        404,
      );
      assert.ok(
        (await command("list_a2a_calls", { agentId: config.id })).length > 0,
      );
    } finally {
      await command("delete_a2a_agent", { id: config.id });
      if (previous === undefined) delete process.env.FLOWLET_ENABLE_ACP;
      else process.env.FLOWLET_ENABLE_ACP = previous;
    }
  });
  it("reveals encrypted keys only through explicit management and preserves hash-only keys", async () => {
    const created = await command("create_a2a_key", {
      name: "reveal-test",
      agentIds: ["second"],
    });
    const gateway = a2aGateway(web.context);
    assert.ok(gateway.store.keySecret(created.id)?.cipher);
    assert.ok(
      !gateway.store.keySecret(created.id)!.cipher!.includes(created.token),
    );
    const listed = await command("list_a2a_keys");
    assert.equal(
      listed.find((row: any) => row.id === created.id).canReveal,
      true,
    );
    assert.ok(!JSON.stringify(listed).includes(created.token));
    assert.equal(
      (await command("reveal_a2a_key", { id: created.id })).token,
      created.token,
    );
    assert.equal(
      (
        await fetch(`${base}/api/commands/reveal_a2a_key`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: created.id }),
        })
      ).status,
      401,
    );
    gateway.store.createKey("legacy", "legacy", "legacy-hash", ["second"]);
    assert.equal(
      gateway.store.keys().find((row) => row.id === "legacy")?.canReveal,
      false,
    );
    assert.throws(() => gateway.revealKey("legacy"), /仅保存了哈希/);
    assert.equal(gateway.store.authorize("legacy-hash", "second"), "legacy");
    await command("revoke_a2a_key", { id: created.id });
    assert.equal(gateway.store.keySecret(created.id), null);
    assert.throws(() => gateway.revealKey(created.id), /已撤销/);
    gateway.store.revokeKey("legacy");
  });
  it(
    "retains real ACP models and switching without delegating local files, terminals or MCP",
    { timeout: 30_000 },
    async () => {
      const previous = process.env.FLOWLET_ENABLE_ACP;
      process.env.FLOWLET_ENABLE_ACP = "1";
      const fixture = fileURLToPath(
        new URL(
          "../../../flowlet-agent-bridge/test-agent.mjs",
          import.meta.url,
        ),
      );
      try {
        await command("save_a2a_agent", {
          input: {
            id: "native",
            name: "Native",
            protocol: "acp",
            acp: {
              command: process.execPath,
              args: [fixture],
              cwd: path.dirname(fixture),
            },
            enabled: true,
            allowPrivateNetwork: false,
            timeoutSeconds: 10,
          },
        });
        const url = `${base}/a2a/native`;
        const remote = new RemoteAcp(url, "model-token");
        await assert.rejects(
          new RemoteAcp(url, "wrong").call(
            "initialize",
            {},
            AbortSignal.timeout(1000),
          ),
          /401/,
        );
        await assert.rejects(
          new RemoteAcp(`${base}/a2a/research`, "model-token").call(
            "initialize",
            {},
            AbortSignal.timeout(1000),
          ),
          /404/,
        );
        const updates: SessionUpdate[] = [];
        let localTools = 0,
          permissionRequests = 0;
        let asked!: () => void;
        let answer!: (value: RequestPermissionResponse) => void;
        const permissionAsked = new Promise<void>((resolve) => {
          asked = resolve;
        });
        const app = client({ name: "native-test" })
          .onNotification(methods.client.session.update, ({ params }) => {
            updates.push(params.update);
          })
          .onRequest("fs/read_text_file", () => {
            localTools++;
            return { content: "LOCAL SECRET" };
          })
          .onRequest("terminal/create", () => {
            localTools++;
            return { terminalId: "local" };
          })
          .onRequest(methods.client.session.requestPermission, () => {
            permissionRequests++;
            return new Promise<RequestPermissionResponse>((resolve) => {
              answer = resolve;
              asked();
            });
          });
        await app.connectWith(
          createAcpBridge({
            url,
            token: "model-token",
            prefix: "TEST",
            dir: directory,
            timeoutSeconds: 10,
            ignoreClientMcp: true,
          }),
          async (peer) => {
            const init = await peer.request(methods.agent.initialize, {
              protocolVersion: 1,
              clientCapabilities: {
                fs: { readTextFile: true, writeTextFile: true },
                terminal: true,
              },
            });
            assert.deepEqual(init.agentCapabilities?.mcpCapabilities, {});
            assert.deepEqual(
              init.agentCapabilities?.sessionCapabilities?.list,
              {},
            );
            const archived = "archived-fixture";
            const listed = await peer.request(methods.agent.session.list, {});
            assert.ok(listed.sessions.some((s) => s.sessionId === archived));
            await peer.request(methods.agent.session.load, {
              sessionId: archived,
              cwd: "/private",
              mcpServers: [],
            });
            await peer.request(methods.agent.session.close, {
              sessionId: archived,
            });
            await peer.request(methods.agent.session.resume, {
              sessionId: archived,
              cwd: "/private",
              mcpServers: [],
            });
            await peer.request(methods.agent.session.delete, {
              sessionId: archived,
            });
            await assert.rejects(
              peer.request(methods.agent.session.load, {
                sessionId: archived,
                cwd: "/private",
                mcpServers: [],
              }),
            );

            const session = await peer.request(methods.agent.session.new, {
              cwd: "/client/private-workspace",
              mcpServers: [
                {
                  name: "must-not-run",
                  command: "touch",
                  args: ["/tmp/flowlet-client-mcp-executed"],
                  env: [],
                },
              ],
            });
            assert.equal(session.configOptions?.length, 2);
            assert.match(
              JSON.stringify(session.configOptions),
              /fixture-small/,
            );
            assert.match(
              JSON.stringify(session.configOptions),
              /fixture-large/,
            );
            assert.doesNotMatch(
              JSON.stringify(session.configOptions),
              /bypass/,
            );
            const thought = await peer.request(
              methods.agent.session.setConfigOption,
              {
                sessionId: session.sessionId,
                configId: "thinking",
                value: "deep",
              },
            );
            assert.equal(
              thought.configOptions.find((o) => o.id === "thinking")
                ?.currentValue,
              "deep",
            );
            const switched = await peer.request(
              methods.agent.session.setConfigOption,
              {
                sessionId: session.sessionId,
                configId: "model",
                value: "fixture-large",
              },
            );
            assert.equal(
              switched.configOptions[0].currentValue,
              "fixture-large",
            );
            await assert.rejects(
              peer.request(methods.agent.session.setConfigOption, {
                sessionId: session.sessionId,
                configId: "mode",
                value: "bypass",
              }),
              { code: -32602 },
            );
            await assert.rejects(
              peer.request(methods.agent.session.setConfigOption, {
                sessionId: session.sessionId,
                configId: "model",
                value: "invented",
              }),
              { code: -32602 },
            );
            await peer.request(methods.agent.session.prompt, {
              sessionId: session.sessionId,
              prompt: [{ type: "text", text: "model" }],
            });
            assert.ok(
              updates.some(
                (update) =>
                  update.sessionUpdate === "agent_message_chunk" &&
                  update.content.type === "text" &&
                  update.content.text === "fixture-large",
              ),
            );
            const independent = await peer.request(methods.agent.session.new, {
              cwd: "/client/private-workspace",
              mcpServers: [],
            });
            assert.equal(
              independent.configOptions?.[0].currentValue,
              "fixture-small",
            );
            assert.doesNotMatch(JSON.stringify(updates), /bypass/);
            await peer.request(methods.agent.session.prompt, {
              sessionId: session.sessionId,
              prompt: [{ type: "text", text: "client-tools" }],
            });
            const text = JSON.stringify(updates);
            assert.match(text, /fs\/read_text_file/);
            assert.match(text, /terminal\/create/);
            assert.match(text, /mcpServers/);
            assert.doesNotMatch(
              text,
              /must-not-run|LOCAL SECRET|client\/private-workspace/,
            );
            assert.equal(localTools, 0);
            await assert.rejects(
              peer.request(methods.agent.session.prompt, {
                sessionId: session.sessionId,
                prompt: [
                  {
                    type: "resource_link",
                    uri: "file:///client/private",
                    name: "private",
                  },
                ],
              }),
              { code: -32602 },
            );
            let permissionFinished = false;
            const permission = peer
              .request(methods.agent.session.prompt, {
                sessionId: session.sessionId,
                prompt: [{ type: "text", text: "permission" }],
              })
              .then((result) => {
                permissionFinished = true;
                return result;
              });
            await permissionAsked;
            assert.equal(
              permissionFinished,
              false,
              "must wait for the caller's explicit answer",
            );
            answer({ outcome: { outcome: "selected", optionId: "deny" } });
            await permission;
            assert.equal(permissionRequests, 1);
            assert.match(JSON.stringify(updates), /deny/);
            const loaded = await peer.request(methods.agent.session.load, {
              sessionId: session.sessionId,
              cwd: "/client/private-workspace",
              mcpServers: [],
            });
            assert.equal(
              loaded.configOptions?.[0].currentValue,
              "fixture-large",
            );
            const pending = peer.request(methods.agent.session.prompt, {
              sessionId: session.sessionId,
              prompt: [{ type: "text", text: "hold" }],
            });
            for (
              let i = 0;
              i < 100 && !JSON.stringify(updates).includes("waiting");
              i++
            )
              await new Promise((resolve) => setTimeout(resolve, 10));
            await peer.notify(methods.agent.session.cancel, {
              sessionId: session.sessionId,
            });
            assert.equal((await pending).stopReason, "cancelled");
          },
        );
        assert.doesNotMatch(
          JSON.stringify(updates),
          /客户端附带的 MCP 配置未传递给上游/,
        );
        const logs = a2aGateway(web.context).calls("native", true);
        assert.ok(
          logs.some(
            (log) =>
              log.method === "session/prompt" &&
              log.state === "TASK_STATE_CANCELED",
          ),
        );
        await command("delete_a2a_agent", { id: "native" });
        await assert.rejects(
          remote.call("initialize", {}, AbortSignal.timeout(1000)),
          /404/,
        );
      } finally {
        await a2aGateway(web.context).acp.stop("native");
        if (previous === undefined) delete process.env.FLOWLET_ENABLE_ACP;
        else process.env.FLOWLET_ENABLE_ACP = previous;
      }
    },
  );
  it(
    "hosts a detached native turn through the real HTTP boundary and records background completion",
    { timeout: 15000 },
    async () => {
      const previous = process.env.FLOWLET_ENABLE_ACP;
      process.env.FLOWLET_ENABLE_ACP = "1";
      const fixture = fileURLToPath(
        new URL(
          "../../../flowlet-agent-bridge/test-agent.mjs",
          import.meta.url,
        ),
      );
      try {
        await command("save_a2a_agent", {
          input: {
            id: "managed",
            name: "Managed",
            protocol: "acp",
            acp: {
              command: process.execPath,
              args: [fixture],
              cwd: path.dirname(fixture),
            },
            enabled: true,
            allowPrivateNetwork: false,
            timeoutSeconds: 10,
          },
        });
        const remote = new RemoteAcp(`${base}/a2a/managed`, "model-token"),
          signal = AbortSignal.timeout(10000);
        await remote.call("initialize", {}, signal);
        const { sessionId } = await remote.call("session/new", {}, signal);
        const result = await remote.call(
          "session/start",
          { sessionId, prompt: [{ type: "text", text: "background-count" }] },
          signal,
        );
        const meta = (result._meta as any)["urn:flowlet:managed-acp:1"];
        const abort = new AbortController();
        await assert.rejects(
          remote.call(
            "session/subscribe",
            { sessionId, runId: meta.runId, cursor: 0 },
            abort.signal,
            async () => {
              abort.abort();
            },
          ),
        );
        const logs = await command("list_a2a_calls", { agentId: "managed" });
        assert.ok(
          logs.some(
            (c: any) =>
              c.method === "session/prompt" &&
              !c.finishedAt &&
              c.state === "TASK_STATE_WORKING",
          ),
        );
        const updates: any[] = [];
        const restored = await remote.call(
          "session/load",
          { sessionId },
          signal,
          async (f) => {
            updates.push(f);
          },
        );
        const snapshot = (restored._meta as any)["urn:flowlet:managed-acp:1"];
        assert.equal(snapshot.state, "running");
        await remote.call(
          "session/subscribe",
          { sessionId, runId: snapshot.runId, cursor: snapshot.cursor },
          signal,
          async (f) => {
            updates.push(f);
          },
        );
        const text = updates
          .filter(
            (f) =>
              f.type === "update" &&
              f.params.update.sessionUpdate === "agent_message_chunk",
          )
          .map((f) => f.params.update.content.text)
          .join("");
        assert.equal(
          text,
          Array.from({ length: 8 }, (_, i) => `turn=1,step=${i + 1};`).join(""),
        );
        const completed = await command("list_a2a_calls", {
          agentId: "managed",
        });
        assert.ok(
          completed.some(
            (c: any) =>
              c.method === "session/prompt" &&
              c.finishedAt &&
              c.state === "TASK_STATE_COMPLETED",
          ),
        );
      } finally {
        if (previous === undefined) delete process.env.FLOWLET_ENABLE_ACP;
        else process.env.FLOWLET_ENABLE_ACP = previous;
      }
    },
  );
  it(
    "isolates ACP account authentication, requires URL consent and excludes authentication content from logs",
    { timeout: 30000 },
    async () => {
      const previous = process.env.FLOWLET_ENABLE_ACP;
      process.env.FLOWLET_ENABLE_ACP = "1";
      const fixture = fileURLToPath(
        new URL(
          "../../../flowlet-agent-bridge/test-auth-agent.mjs",
          import.meta.url,
        ),
      );
      try {
        await command("save_a2a_agent", {
          input: {
            id: "auth-native",
            name: "Auth",
            protocol: "acp",
            acp: {
              command: process.execPath,
              args: [fixture],
              cwd: path.dirname(fixture),
            },
            enabled: true,
            allowPrivateNetwork: false,
            timeoutSeconds: 15,
          },
        });
        const make = (dir: string) =>
          createAcpBridge({
            url: `${base}/a2a/auth-native`,
            token: "model-token",
            prefix: "TEST",
            dir,
            timeoutSeconds: 15,
          });
        let consent = true,
          interactions = 0;
        const a = client({ name: "account-a" }).onRequest(
          methods.client.elicitation.create,
          ({ params }) => {
            assert.equal(params.mode, "url");
            assert.equal(params.url, "https://fixture.example/login");
            assert.ok("requestId" in params);
            interactions++;
            return { action: consent ? "accept" : "decline" };
          },
        );
        const b = client({ name: "account-b" }).onRequest(
          methods.client.elicitation.create,
          () => ({ action: "accept" }),
        );
        const init: import("@agentclientprotocol/sdk").InitializeRequest = {
          protocolVersion: 1,
          clientCapabilities: { elicitation: { url: {} } },
        };
        const newParams: import("@agentclientprotocol/sdk").NewSessionRequest =
          { cwd: "/client", mcpServers: [] };
        await a.connectWith(
          make(path.join(directory, "auth-a")),
          async (pa) => {
            const advertised = await pa.request(methods.agent.initialize, init);
            assert.equal(advertised.authMethods?.[0].id, "personal");
            assert.deepEqual(advertised.agentCapabilities?.auth?.logout, {});
            await assert.rejects(
              pa.request(methods.agent.session.new, newParams),
              { code: -32000 },
            );
            consent = false;
            await assert.rejects(
              pa.request(methods.agent.authenticate, { methodId: "personal" }),
              { code: -32000 },
            );
            await assert.rejects(
              pa.request(methods.agent.session.new, newParams),
              { code: -32000 },
            );
            consent = true;
            assert.deepEqual(
              await pa.request(methods.agent.authenticate, {
                methodId: "personal",
              }),
              {},
            );
            const sa = await pa.request(methods.agent.session.new, newParams);
            await b.connectWith(
              make(path.join(directory, "auth-b")),
              async (pb) => {
                await pb.request(methods.agent.initialize, init);
                await assert.rejects(
                  pb.request(methods.agent.session.new, newParams),
                  { code: -32000 },
                );
                await pb.request(methods.agent.authenticate, {
                  methodId: "personal",
                });
                await assert.rejects(
                  pb.request(methods.agent.session.load, {
                    ...newParams,
                    sessionId: sa.sessionId,
                  }),
                );
                await pa.request(methods.agent.logout, {});
                await assert.rejects(
                  pa.request(methods.agent.session.new, newParams),
                  { code: -32000 },
                );
                assert.ok(
                  (await pb.request(methods.agent.session.new, newParams))
                    .sessionId,
                );
              },
            );
          },
        );
        await b.connectWith(
          make(path.join(directory, "auth-b")),
          async (pb) => {
            await pb.request(methods.agent.initialize, init);
            assert.ok(
              (await pb.request(methods.agent.session.new, newParams))
                .sessionId,
            );
            await pb.request(methods.agent.logout, {});
          },
        );
        assert.equal(interactions, 2);
        const logs = a2aGateway(web.context).calls("auth-native", true);
        for (const log of logs.filter((l) =>
          ["authenticate", "logout", "elicitation/reply"].includes(l.method),
        )) {
          assert.equal(log.requestBody, null);
          assert.equal(log.responseBody, null);
          assert.doesNotMatch(
            JSON.stringify(log),
            /PRIVATE_AUTH_ERROR|DO_NOT_CAPTURE|fixture.example/,
          );
        }
        const publicRuntime = new RemoteAcp(
          `${base}/a2a/auth-native`,
          "model-token",
        );
        assert.deepEqual(
          (
            await publicRuntime.call(
              "initialize",
              {},
              AbortSignal.timeout(5000),
            )
          ).authMethods,
          [],
        );
        await assert.rejects(
          publicRuntime.call(
            "authenticate",
            { methodId: "personal" },
            AbortSignal.timeout(5000),
          ),
          { code: -32601 },
        );
      } finally {
        await command("delete_a2a_agent", { id: "auth-native" });
        if (previous === undefined) delete process.env.FLOWLET_ENABLE_ACP;
        else process.env.FLOWLET_ENABLE_ACP = previous;
      }
    },
  );
  it("drains aborted A2A work before the Host closes its database", async () => {
    const created = await command("create_a2a_key", {
      name: "shutdown",
      agentIds: ["second"],
    });
    behavior = "hang";
    const res = await call("SendStreamingMessage", created.token, "second");
    const reading = res.text().catch(() => "disconnected");
    await web.close();
    await reading;
    const logs = a2aGateway(web.context).calls("second");
    assert.match(logs[0].error!, /中断/);
  });
});
