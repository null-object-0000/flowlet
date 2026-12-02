import { parseArgs } from "node:util";

const URL_ENV = "FLOWLET_API_URL";
const TOKEN_ENV = "FLOWLET_CLIENT_TOKEN";

export const MODEL_API_USAGE = `Flowlet 模型 API（适用于 Agent 与其他客户端）
  flowlet api guide [--base-url=URL] [--json]    输出 Base URL、端点和接入步骤
  flowlet api models [--base-url=URL] [--protocol=openai|anthropic] [--json]
                                                只读查询实际开放的模型 ID
  地址也可由 ${URL_ENV} 提供。models 从 ${TOKEN_ENV} 读取模型凭据。
`;

const OPENAI_MODELS_PATH = "/v1/models";
const ANTHROPIC_MODELS_PATH = "/anthropic/v1/models";

function proxyBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("模型入口须为完整的 http(s) URL");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username || url.password || url.search || url.hash
  ) {
    throw new Error("模型入口须为不含凭据、查询参数或片段的 http(s) URL");
  }
  // Accept the API base URLs copied from Overview as well as the proxy root.
  const rootPath = url.pathname.replace(/\/+$/, "").replace(/\/(?:openai\/v1|anthropic|v1)$/, "");
  return url.origin + rootPath;
}

function guide(base: string | null) {
  const endpoint = (path: string) => (base ?? "") + path;
  const protocols = {
    openai: {
      baseUrl: endpoint("/v1"),
      authorization: "Authorization: Bearer ${FLOWLET_CLIENT_TOKEN}",
      models: endpoint(OPENAI_MODELS_PATH),
      chatCompletions: endpoint("/v1/chat/completions"),
      responses: endpoint("/v1/responses"),
      imageGenerations: endpoint("/v1/images/generations"),
      imageEdits: endpoint("/v1/images/edits"),
      systemOne: endpoint("/v1/systemone"),
    },
    anthropic: {
      baseUrl: endpoint("/anthropic"),
      authorization: "x-api-key: ${FLOWLET_CLIENT_TOKEN}",
      version: "anthropic-version: 2023-06-01",
      models: endpoint(ANTHROPIC_MODELS_PATH),
      messages: endpoint("/anthropic/v1/messages"),
    },
  };
  const steps = [
    "在 Flowlet 概览复制客户端接入地址和 Client Token。Web Host 也可用具有 models:invoke 权限的个人 API 凭据。",
    "查询模型时，将模型凭据通过 FLOWLET_CLIENT_TOKEN 注入 Flowlet CLI。flowlet login 的 CLI 授权和管理凭据用于各自的管理入口。",
    "运行 flowlet api models 查询规范模型 ID。Anthropic 客户端加 --protocol=anthropic。",
    "模型列表为空时，在渠道账号里拉取模型列表，勾选要开放的模型并保存。",
    "OpenAI 的模型列表可能同时包含对话与图片模型。Responses 和 Images 调用需要各自协议下已开放的模型。",
  ];
  const clients = {
    openaiSdk: "设置 OPENAI_BASE_URL 和 OPENAI_API_KEY，分别使用上面的 OpenAI Base URL 和模型凭据。",
    claudeCode: "设置 ANTHROPIC_BASE_URL、ANTHROPIC_AUTH_TOKEN 和 ANTHROPIC_MODEL，使用 Anthropic Base URL、模型凭据和 Anthropic 模型 ID。",
    codex: '使用 OpenAI Base URL 和 wire_api = "responses"。在 Flowlet 的 AI Agent 接入抽屉选择 Responses 模型，复制 Codex 配置及对应的模型目录片段。',
  };
  return { proxyBaseUrl: base, baseUrlEnv: URL_ENV, tokenEnv: TOKEN_ENV, protocols, steps, clients };
}

function printGuide(base: string | null, json: boolean): void {
  const result = guide(base);
  if (json) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }
  const { openai, anthropic } = result.protocols;
  const { openaiSdk, claudeCode, codex } = result.clients;
  process.stdout.write(`Flowlet 模型 API 接入

模型入口  ${base ?? "从 Flowlet 概览复制，或通过 --base-url / FLOWLET_API_URL 提供"}
OpenAI Base URL  ${openai.baseUrl}
  ${openai.authorization}
  GET  ${openai.models}
  POST ${openai.chatCompletions}
  POST ${openai.responses}（无状态）
  POST ${openai.imageGenerations}
  POST ${openai.imageEdits}
  POST ${openai.systemOne}

Anthropic Base URL  ${anthropic.baseUrl}
  ${anthropic.authorization}
  ${anthropic.version}
  GET  ${anthropic.models}
  POST ${anthropic.messages}

${result.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}

OpenAI SDK  ${openaiSdk}
Claude Code  ${claudeCode}
Codex CLI  ${codex}
`);
}

async function listModels(base: string, protocol: "openai" | "anthropic", json: boolean): Promise<void> {
  const token = process.env[TOKEN_ENV]?.trim();
  if (!token) throw new Error(`缺少 ${TOKEN_ENV}，请注入 Client Token 或 models:invoke 个人凭据`);
  const anthropic = protocol === "anthropic";
  const url = base + (anthropic ? ANTHROPIC_MODELS_PATH : OPENAI_MODELS_PATH);
  const headers: Record<string, string> = anthropic
    ? { "x-api-key": token, "anthropic-version": "2023-06-01" }
    : { authorization: `Bearer ${token}` };
  let response: Response;
  try {
    response = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error("无法访问模型列表，请检查模型入口地址、网络和 TLS 配置");
  }
  if (!response.ok) {
    await response.body?.cancel();
    const hint = response.status === 401 || response.status === 403
      ? "，请检查模型凭据是否有效"
      : "，请确认地址指向模型代理端口";
    throw new Error(`读取模型列表失败（HTTP ${response.status}）${hint}`);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (payload === null || typeof payload !== "object" || !("data" in payload) || !Array.isArray(payload.data)) {
    throw new Error("模型代理返回了无效的模型列表");
  }
  const models = payload.data.map((entry: unknown) => {
    if (entry === null || typeof entry !== "object" || !("id" in entry) || typeof entry.id !== "string" || !entry.id.trim()) {
      throw new Error("模型列表包含无效的模型 ID");
    }
    return entry.id;
  });
  if (json) {
    process.stdout.write(JSON.stringify({ protocol, models }, null, 2) + "\n");
  } else {
    process.stdout.write(models.length > 0 ? models.join("\n") + "\n" : "当前协议暂无可用的开放模型。\n");
  }
}

export async function modelApiCommand(args: string[]): Promise<number> {
  const [subcommand, ...rest] = args;
  if (subcommand === undefined || ["help", "--help", "-h"].includes(subcommand)) {
    process.stdout.write(MODEL_API_USAGE);
    return 0;
  }
  if (subcommand !== "guide" && subcommand !== "models") {
    throw new Error("未知的 api 子命令，请运行 flowlet api --help");
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      "base-url": { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      ...(subcommand === "models" ? { protocol: { type: "string" as const } } : {}),
    },
  });
  if (values.help) {
    process.stdout.write(MODEL_API_USAGE);
    return 0;
  }
  const rawBase = values["base-url"] ?? process.env[URL_ENV];
  const base = rawBase === undefined ? null : proxyBaseUrl(rawBase);
  if (subcommand === "guide") {
    printGuide(base, values.json ?? false);
  } else {
    const protocol = values.protocol ?? "openai";
    if (protocol !== "openai" && protocol !== "anthropic") {
      throw new Error("--protocol 只接受 openai 或 anthropic");
    }
    if (base === null) throw new Error(`请通过 --base-url 或 ${URL_ENV} 指定 Flowlet 模型入口`);
    await listModels(base, protocol, values.json ?? false);
  }
  return 0;
}
