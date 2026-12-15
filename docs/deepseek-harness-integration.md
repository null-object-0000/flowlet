# DeepSeek Harness 接入说明

## 结论

DeepSeek Harness（DSH）在 Flowlet 中登记为本机 `web` Surface，而不是传统 CLI 或
Desktop：用户主要通过 `dsh web` 打开的本地浏览器界面使用它；npm/npx 是分发与启动方式，
不改变产品 Surface。

本次核对源码为 `D:\GitHub\deepseek-harness`，提交
`47f943859bef60e4160492346772ded9b24f765a`（2026-08-13）。仓库 manifest 为
`0.1.0-rc.5`，用户实际通过 npm 运行的是 `0.1.0-rc.6`；因此 Flowlet 只依赖已由源码和
已安装包共同确认的稳定边界，不推断未发布内部 API。

## 四类接入 Adapter 与可选 Runtime 能力

| Adapter | 当前能力 | 明确边界 |
|---|---|---|
| Environment | 分别检测 `$DSH_HOME`/`~/.dsh`、3080 Web 运行状态、PATH 中的 `dsh` 与包版本，并挂载可选 Runtime 能力 | 可只读识别无歧义的 `_npx/<hash>` 包版本并解析 bin 入口；多版本共存时要求全局安装。已安装不等于 Web 正在运行 |
| Global Config | 解析配置状态；直接安全合并官方 YAML，一键写入/恢复 Provider、所选默认模型和 Client Token；精确会话插件为默认关闭的高级能力 | 基础接入不依赖 DSH Web 或 Profile；复用 DSH 的文件锁协议，保留非受管配置和注释 |
| Session | 读取 `sessions/**/session.jsonl(.zstd)` v0–v4，展示最终消息、工具事件和原生 Token 用量 | DSH 预发布格式无迁移承诺；更高代际只降级该会话；打包 delta chunk 不作为最终消息展示 |
| Identity | 使用官方 User-Agent 识别客户端；读取 `x-flowlet-session`（受管桥接注入）或 DSH 原生 `x-deepseek-harness-session-id`，两者都只做归属、不剥离原生头 | 与其他 Agent 共用编译期 Identity Adapter registry，实时请求与历史修复规则一致 |
| Runtime（Environment 可选能力） | 在接入抽屉内启动、停止并展示 DSH Web 状态；全局 npm 安装执行 `dsh web --no-open`，npx 缓存安装执行 `npx @deepseek-ai/dsh web --no-open`；Windows 下托管子进程绑定 Job Object（KILL_ON_JOB_CLOSE），Flowlet 异常退出时由内核回收整棵进程树 | 只停止当前 Flowlet 启动并记录的子进程；手动或其他程序启动的 3080 进程仅显示为外部运行，不接管、不强杀；Job Object 只覆盖 Flowlet 自己启动的进程，孤儿进程仍需在原启动位置停止 |

## Flowlet Provider

DSH 的 `llm-pi-ai` Provider 使用 Flowlet OpenAI-compatible 端点：

```yaml
llm-pi-ai:
  providers:
    flowlet:
      displayName: Flowlet
      apiKeyEnv: FLOWLET_CLIENT_TOKEN
      api: openai-completions
      baseURL: http://127.0.0.1:18640/v1
      models:
        - id: deepseek-v4-pro
agent-default-model:
  provider: flowlet
  model: deepseek-v4-pro
```

聚合模型移除后，Flowlet 不再向 DSH Provider 的模型条目写入 `contextWindow` 或 `input` 等
模型规格声明；`models` 条目只写入用户在接入抽屉中显式选择的默认模型（示例为
`deepseek-v4-pro`），DSH 按该单一模型自身能力工作。字段约束核对自 DSH 官方
[`providers.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md)
与 [`config-catalog.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/config-catalog.md)，
对应本地上游提交 `99f6f02fecdb7dff40c3fbc9470f5907c29f74ca`。

代理不会只信任可能滞后的客户端声明：OpenAI Chat 的 `image_url`、Responses 的 `input_image`
以及 Anthropic 的 `image` 内容块都会触发候选过滤，只保留目录明确支持图片输入的上游。若原本
存在路由、但没有图片候选，代理返回 `400 model_input_modality_unsupported`；目录能力未知时按
仅文本处理。被过滤的候选会以“已跳过 · 不支持图像输入”的本地降级节点写入请求日志，不伪造
上游请求；实际命中的候选继续显示在其后。文本请求不改变现有候选顺序与降级逻辑。

模型规格声明（`contextWindow` / `input`，以及原为规避跨上游上限差异而不声明 `maxTokens` 的
整套逻辑）已随聚合模型移除：它依赖「一个聚合模型对应多个异构上游」的前提，该前提不存在后
声明单一上下文窗口无法同时成立。因此 DSH 高级配置区现在只保留**精确会话关联**与
**MCP 服务器**两项能力，两者默认关闭、可由用户独立开关与完整恢复；基础 Provider 接入不依赖
它们，也不要求 DSH Profile 已初始化。

凭据单独写入 `$DSH_HOME/.credentials.yaml`：

```yaml
version: 1
refs:
  FLOWLET_CLIENT_TOKEN: <Client Token>
```

DSH 0.1.1 使用上述 versioned credentials 文档。Flowlet 仍可读取旧预发布版的根级扁平凭据；
检测到 `version` / `refs` / `records` 任一新版字段时，只会在 `refs` 下写入受管 Token，并自动移除
旧版 Flowlet 曾误写的同名根级键，避免 DSH 因未知顶层字段拒绝启动。

### Anthropic 内容起始块兼容（代理层）

DSH 原生 DeepSeek Provider 指向 Flowlet `/anthropic` 时，部分中转渠道会返回
`content_block_start` / `content_block: {"type":"thinking"}`，省略初始 `thinking`
字符串。DSH 的 `startBlock` 严格读取该字段，会报
`DeepSeek Messages expected a string field`（`MALFORMED_RESPONSE`）并断开流，
即使上游返回 HTTP 200 且后续已有正常 `thinking_delta`。

同一渠道还可能省略 `tool_use` 起始块的 `input` 对象，DSH 在 `startBlock` 读取
`native.input` 时会报 `DeepSeek Messages expected a JSON object`，在首个工具调用处中断。
Flowlet 在 `packages/flowlet-core/src/proxy/anthropic-compat.ts` 中为上述起始块分别追加 `thinking: ""` 或
`input: {}`；工具参数仍来自后续 `input_json_delta`，不拼装、不改写增量内容。
范围为所有客户端的 Anthropic 未压缩（无 Content-Encoding 或 identity）SSE 响应；
不依赖模型、渠道或 UA，不做跨协议转换。仅修复完整单行 data JSON 中缺失的字段，
已有字段值（含 null 或非空 input）、signature、文本块、usage、错误和增量事件均原样保留。
解析支持跨网络 chunk、UTF-8 分片以及 LF / CRLF / CR；每行最多缓冲 64 KiB，
超长、无法解析、多行 JSON、不完整尾部和压缩响应原样透传。

兼容层位于 上游原文捕获阶段 之后，请求详情与用量解析仍基于上游原始字节；
仅发往客户端的响应补字段，并移除可能失效的 Content-Length。传输错误和空闲超时
继续向客户端传播。本行为是响应原样透传的受控例外，修改时须同步 `AGENTS.md`。
无需新增配置或数据库迁移；更新 Flowlet 可执行文件并重启应用后生效，DSH 无需改配置。

### reasoning_content 回传补全（代理层）

DeepSeek 推理（thinking）模型要求多轮会话中每条 `assistant` 消息都携带
`reasoning_content` 字段（允许空串），缺失时上游直接返回 400：`The reasoning_content
in the thinking mode must be passed back to the API.`。DSH 的 `llm-pi-ai` 适配器（pi-ai）
只在识别到 `api.deepseek.com` 类端点时才自动补该字段（`requiresReasoningContentOnAssistantMessages`
由 URL 探测决定，且 DSH 的 Provider 配置 schema 无法透传该开关）；经 Flowlet 本地端点
`http://127.0.0.1:18640/v1` 转发时识别不到，多轮会话就会被 DeepSeek 拒绝。

Flowlet 在代理层处理：`ensureReasoningContentPassback`（`packages/flowlet-core/src/proxy/http.ts`，由
`forward.ts` 在模型改写后调用）为转发到 DeepSeek 推理模型（按
`canonical_model_key` 归一后的 `deepseek-v4-flash` / `deepseek-v4.1-flash` /
`deepseek-v4-flash-vision-exp` / `deepseek-v4-pro`，覆盖千问 Token Plan
等渠道承载的 DeepSeek 模型）的 OpenAI chat/completions 请求中，缺失该字段的
`assistant` 消息补空串——仅追加、不改写已有值，与客户端直连 DeepSeek 时的行为一致，
对所有客户端生效。该行为是「不随意改写请求结构」的受控例外：按上游模型门控、仅
OpenAI chat/completions 生效，其余请求与协议原样透传。修改该行为须同步 `AGENTS.md`
第 5 节与本说明。

### Anthropic thinking 回传补全（代理层）

DeepSeek 官方 Anthropic Messages 端点在 `thinking.type == "enabled"` 时要求：**当前用户轮内**
（最后一条含 `text` 块的 `user` 消息之后）每条 `assistant` 消息都必须携带 `thinking` 内容块，
缺失时上游直接返回 400：

```text
The `content[].thinking` in the thinking mode must be passed back to the API.
```

（实测补充：已完成的历史轮次不受校验；空 `thinking: ""` 块、无 signature 均被接受。）

同一规范模型的候选池横跨不同上游时，这一校验会被触发：部分中转渠道既不返回 thinking
块（或只返回不带 signature 的 thinking），也不校验 thinking 回传；而 Anthropic Files API
按账号绑定的设计，会让带 `anthropic-beta: files-api-*` 且引用 file id 的请求在会话中途
pin 到 DeepSeek 官方账号。此时历史里由中转生成、缺少 thinking 块的 assistant 消息被原样
转发，就会得到上面的 400（2026-11-09 DSH 会话 `session-84c71256` 即此链路：turn 4 的
8 条 assistant 消息由 custom 渠道 "Friday" 生成且缺少 thinking，Files API 图片首次出现
后请求切到 DeepSeek 官方账号，第 82 步请求被拒；用户发出新的用户轮后旧历史不再被校验，
会话自动恢复）。

Flowlet 在代理层处理：`ensureAnthropicThinkingPassback`（`packages/flowlet-core/src/proxy/http.ts`，由
`forward.ts` 在模型改写与 reasoning 回传补全之后调用）为转发到
DeepSeek 推理模型（`canonical_model_key` 归一后的 `deepseek-v4-flash` /
`deepseek-v4.1-flash` / `deepseek-v4-flash-vision-exp` / `deepseek-v4-pro`）的 Anthropic
Messages 请求，在当前用户轮内缺失 `thinking` 块的 `assistant` 消息内容数组**最前**插入
`{"type":"thinking","thinking":""}`：仅追加、不改写已有 thinking 块与 signature，已完成
轮次、工具块、文本块与其他消息保持原样；客户端未开启 thinking（未声明或 `disabled`）时
原样透传。该行为是「不随意改写请求结构」的受控例外：按上游模型门控、仅 Anthropic
Messages 生效。修改该行为须同步 `AGENTS.md` 第 5 节与本说明。

该补全不能替代上游能力：它只补“缺失字段”，不伪造 thinking 内容（空串）也不补 signature；
跨上游 thinking 的语义仍以真实上游为准。Node 回归应覆盖当前轮补齐、已完成轮次不动、
非 DeepSeek/非 Anthropic/thinking 关闭时原样透传、别名归一，以及最终上游请求捕获一致性。
测试入口为 `packages/flowlet-core/src/proxy/__tests__/`，不要以旧宿主测试名当作当前覆盖证据。

### 流式限流与账号冷却

部分上游会先返回 HTTP 200 和 Responses 的 `response.created`、`response.in_progress`，
再用 SSE `error` 或 `response.failed` 报告限流。还有备用候选时，Flowlet 暂存未压缩
SSE 的开场元数据，最多 2 秒、1 MiB。开场期间收到明确的限流错误会丢弃该前缀，
优先换账号。请求日志保留上游 HTTP 200 和 `stream_rate_limited`，关联同一请求的后续尝试。
捕获正文仍受原有隐私配置约束。

收到文本、推理、工具调用、未知数据事件或超过缓冲限制后，Flowlet 开始透传，不重放该请求。
压缩流直接透传。已开始透传的流若识别到限流，仅影响后续请求。普通生成文本中的限流字样
不触发冷却。

模型请求的上游 HTTP 429 或明确 SSE 限流会使该账号在当前代理实例内跨模型、跨协议冷却。
默认 30 秒，正值 `Retry-After` 支持秒数和 HTTP 日期，最长 5 分钟。冷却不修改账号凭据状态、
开放模型列表或 Files API 绑定。所有匹配账号都在冷却时，代理直接返回 HTTP 429 和最早可重试的
`Retry-After`，请求日志记为 `rate_limit_exceeded`。冷却到期自动恢复，进程重启清空。

### Responses input.status 归一（代理层）

Responses 协议允许客户端把上一轮返回的 item（`reasoning` / `message` / `function_call` 等）
原样放进下一轮 `input` 回放。各家上游给出的 `status` 取值并不统一：有的写
`"completed"` / `"in_progress"` / `"incomplete"`，有的写 `null`，个别还会丢字段；而校验
严格的 Responses 上游只接受合法枚举，遇到 `null` 或空串直接返回 400：

```text
The parameter `input.status` specified in the request are not valid: unknown status: .
```

一旦历史里混入这种坏 item，客户端会**每一轮都把它回放出去**，于是该会话的后续请求全部
被拒、重试无效（2026-11-10 DSH 会话 `session-a07de002` 即此形态：turn 26 起上游返回了
69 个 `id` 形如 `msg_<uuid>`、`status: null`、`encrypted_content: null` 的 reasoning item，
turn 32/33 连续 400；用同一请求体直连可稳定复现，把 `status: null` 改成 `"completed"`
或删掉该键后立即 200）。Flowlet 的候选池又可能横跨不同上游，A 家吐出的 item 会被回放到
B 家，因此这类差异必须在网关归一。

Flowlet 在代理层处理：Node Host 的
`normalizeResponsesInputItems`（`packages/flowlet-core/src/proxy/http.ts`，由 `forward.ts`
在 attempt 循环前调用一次）对 `POST /v1/responses` 请求的 `input[*]`：
`status` 为 `null`、空串或未知取值时改写为 `"completed"`；`encrypted_content` 为 `null`
时删除该键；合法 status 与未声明 status 的 item 不动，`input` 为字符串、非 Responses
协议一律原样透传，没有任何修改时不重序列化（字节级透传）。该行为是「不随意改写请求结构」
的受控例外：不动 item 的顺序、`id`、`type`、`summary` 与内容。修改该行为须同步
`AGENTS.md` 第 5 节与本说明。

该归一不能替代上游修复：`status: null` 仍是上游缺陷，网关只在转发前做兼容，使已经带上
坏 item 的客户端历史可以继续使用。Node 回归应覆盖 null/空串/未知值归一、
`encrypted_content` 清理，以及非 Responses/字符串 input/无需改动时的字节级透传。

一键接入直接修改 DSH 官方配置文件。Flowlet 使用与 DSH 相同的相邻 `<file>.lock` 独占锁协议，
按叶子路径合并 `llm-pi-ai.providers.flowlet`、`agent-default-model.provider`、
`agent-default-model.model` 与专用凭据，再通过临时文件替换完成原子写入；两份文件任一写入失败时
会回滚。操作前只备份这些受管路径，恢复时不会覆盖其他 Provider、设置或用户后来增加的字段。
若现有受管父路径使用无法安全定点改写的行内/复杂 YAML，Flowlet 会明确报错而不会猜测重写。
该能力不依赖 DSH Web 正在运行：运行中由 DSH 热加载，未运行时在下次启动读取。

回归测试直接固定上游提交 `47f943859bef60e4160492346772ded9b24f765a` 中
`packages/boot/app-boot/src/profile.ts` 的 `PROFILE_PATCH_TEMPLATE`。契约测试覆盖官方以 `[]` 初始化的
`cordis.patch.yml` 从接入、重复接入、关闭高级能力到恢复的完整生命周期；每个中间产物都重新解析为
YAML 顶层数组，防止再次生成 `[]` 后直接追加 `- insert` 这类原子写入成功但语义无效的文件。
聚合模型移除后模型规格声明不再存在，对应生命周期契约随之删除；精确会话关联与 MCP 服务器
仍各自保留基于真实上游 fixture 的 `inspect → apply → reapply → disable → restore` 契约。

任何可选高级能力（精确会话关联、MCP 服务器）都由用户显式开启，默认不启用；未开启时基础
接入不依赖 DSH Web 或 Profile。开关与主操作“重新写入 Flowlet 配置”互为独立：按钮按当前报告
状态保留已启用的高级能力，不会被默认值覆盖关闭。

只有用户显式开启“精确会话关联（高级）”后，一键接入才会通过 DSH 官方 Cordis Profile
配置，在每个已经初始化的 Profile 中部署受管的
`flowlet-session-bridge.mjs`。插件监听官方 `llm/stream` 瀑布取得当前原生 `sessionId`，并使用
`AsyncLocalStorage` 将它限定到当前异步请求；只有 Provider 为 `flowlet` 且目标 URL 位于配置的
Flowlet Base URL 下时才注入 `x-flowlet-session`。并发会话、其他 Provider 和其他 URL 不受影响。
插件文件与 `cordis.patch.yml` 的原始内容均纳入同一备份和事务，恢复接入时原样还原；DSH npm
包及其缓存文件不会被修改。

未启用该高级能力时，基础接入不要求 Profile 已初始化，仍可读取 DSH 原生会话，但不会把每条
代理请求精确合并到原生 session。关闭高级能力会移除受管 Cordis 块并恢复/删除受管插件文件。

Provider 配置与凭据可热加载。Profile 插件属于运行时组合能力，启用或关闭后应重启正在运行的 DSH；
之后无论通过 `npx`、全局 `dsh` 还是其他官方入口启动同一 Profile，插件都会自动加载。请求来源仍由
强制携带的 `User-Agent: deepseek-harness/...` 识别，不额外注入 `x-flowlet-client`。Flowlet 捕获
session id 后按 DSH UA 门控归属，并在转发上游前剥离该 Header；请求日志由此可与原生
`session.jsonl(.zstd)` 精确合并，不按时间猜测。

### 原生 Provider 直连（无需桥接）

把 DSH **内置**的 DeepSeek Provider（`dsh-llm-deepseek`，默认打
`https://api.deepseek.com/anthropic`）的 `baseURL` 指到 Flowlet 的 `/anthropic` 时，DSH 会为每个
推理请求带上自己的 `x-deepseek-harness-session-id`（值即原生 `GenerateOptions.sessionId`，与
受管桥接写入 `x-flowlet-session` 的值逐字节相同）。代理以 DSH UA 为门控读取它，
`x-flowlet-session` 优先、缺失时回退原生头，因此这条路径**不需要部署受管桥接**也能把代理请求
精确合并到原生会话。该头由 DSH 自己发往上游，Flowlet 识别后**原样透传、不剥离**（`apply_request_headers`
的剥离名单不含它）。受管 `llm-pi-ai` Provider 不发这个头，两条路径的会话来源不同。

这条路径同样支持入站模型名归一：DSH 固定发自己的原生模型名（`deepseek-flash`、
`deepseek-v4-pro`），代理按 `model-catalog.json` 归一到规范 ID 再匹配路由，`/models` 仍只暴露
规范 ID。

## Files API（文件上传 / 列表 / 检索 / 删除）

DSH 的图片超过内联阈值（约 10 MiB / 20 张）时会先把图片上传到 DeepSeek 的 Anthropic Files API，
再在 `/messages` 里引用返回的 `file_id`。它计算出的根路径是 `<baseURL>/v1`，方法为
`POST /v1/files`（multipart，单文件 ≤128 MiB）、`GET /v1/files?after_id&limit`、
`GET /v1/files/{id}`、`DELETE /v1/files/{id}`，并带 `anthropic-version: 2023-06-01` 与
`anthropic-beta: files-api-2025-04-14`。

- **渠道能力**：这些请求没有 `model` 字段，无法参与模型路由，因此由渠道级标志
  `supports_files_api` 声明承载（当前只有 DeepSeek）。未声明的渠道返回 503
  `files_account_unavailable`，不会转发上游。
- **账号绑定**：`file_id` 只在上传它的那把 API Key 上有效，而 `/messages` 会在候选池里轮询。
  代理把 Files 请求固定到该渠道确定性的单个账号（按渠道 id、优先级、创建时间、账号 id 全序取
  第一个可用账号），并在 `/messages` 请求带 `anthropic-beta: files-api-*` 时把候选收窄到同一
  账号（请求日志的 `route_reason` 记 `files_api_pinned`；绑定账号不在候选里时记
  `files_api_pin_missed` 并回退常规路由）。代价是这类请求失去该档位的负载分散与失败降级 ——
  这是 file id 归属的必然代价。
- **透传边界**：请求 body（multipart）与上游响应一律逐字节透传，status 不改写、错误体不包装
  ——DSH 的「list + delete + 重新上传」配额自愈依赖上游错误原文，`delete` 还要求响应形如
  `{id, type:"file_deleted"}`。Files 请求也不做模型改写、不记 token 用量，但会写请求日志
  （`request_type = "files"`，模型三列为空），上传请求的 body 不入日志。
- **上限**：单次上传转发上限 128 MiB（超出返回 413 `files_upload_too_large`）。请求体仍完整驻留
  内存，未做流式；大文件上传若在渠道 `timeout_seconds` 内传不完会超时，需要时调大该渠道超时。

## 仍保留的能力边界

会话运行状态按最新一组 `turn/start` / `turn/end` 判断：新的 turn 已开始但尚未结束、且会话文件
仍在活跃更新时显示为运行中；`turn/end` 只代表单轮结束，不能用历史任意一条 completed 事件
判定整个 Web 会话已结束。异常退出遗留的未闭合 turn 会在新鲜度窗口后降级为空闲。

### MCP 服务器管理（dsh-mcp-client）

DSH 通过官方 `@deepseek-ai/dsh-mcp-client` 桥接外部 MCP 服务器，把工具注册为
`mcp__<serverName>__<rawName>` 的原生工具（命名规范化到 64 字符，超长追加确定性 hash；
`serverName` 不变时工具名不变）。该能力默认关闭，由用户显式开启后，Flowlet 在**每个已初始化的
base-bundle Profile** 的 `cordis.patch.yml` 中部署一个受管 `deepseek-harness-mcp-servers`
块：块内每个服务器对应一个 `- insert:` 的 dsh-mcp-client 插件实例，增删改全部整块重写，
关闭/恢复时整块移除。插件包由 DSH 自带的 `profiles/node_modules/@deepseek-ai/dsh-mcp-client`
解析，Flowlet 不写入任何插件文件、不修改 DSH npm 包（`dsh-mcp-client` 本身也只桥接
工具，Resources/Prompts 官方暂不消费）。

受管配置模型（`McpServerSpec`，Node 与前端类型同步，字段 camelCase）：

- `id`：Flowlet 内部稳定 id（`[A-Za-z0-9_-]`），同时决定插件条目 id `mcp-<id>`；
- `serverName`：DSH 工具命名空间，`[A-Za-z0-9_-]{1,32}`，存活实例中唯一；
- `transport`：`stdio`（本地命令）或 `streamable-http`（远程服务）；
- stdio：`command`（必填）、`args`、`cwd`、`env`；
- http：`url`（必填）、`headers`。

Flowlet 只写入普通字符串值，不生成 DSH 的 `!!js process.env.X` 运行时注入表达式
（env/headers 如需引用外部环境，请在 DSH 侧手动补充）。写入端执行与 DSH 一致的校验：
serverName 语法与长度、同列表唯一、stdio 必须有 command、http 必须有 url；整个列表
先校验后落盘，任一服务器非法则整次 apply 失败并返回可读错误。未初始化任何 Profile 时
部署非空列表会明确报错（与精确会话关联一致）。

生效方式与会话插件桥不同：dsh-mcp-client 官方支持 HMR 热替换——修改配置项触发断开并
重连，无需重启 DSH。开关关闭移除受管块后，已注册工具注销、已有连接断开。

前端在接入抽屉提供独立的「MCP 服务器」Tab（仅 DeepSeek Harness 显示，高级配置区不再
重复渲染该能力）：面板内置预置 Chrome DevTools、GitHub（需 `GITHUB_TOKEN`）、
Sequential Thinking，以及自定义模式（逐字段填写 transport / command / args / env / cwd /
url / headers）。面板本地维护草稿列表，点「写回 Flowlet」一次性提交；inspect 从受管块按 id
跨 Profile 合并回读当前列表并展示。

Chrome DevTools 预置两种连接方式（点击预置后仍可继续编辑 args）：

- 「隔离」：`npx -y chrome-devtools-mcp@latest --headless --isolated --no-usage-statistics`。
  由 chrome-devtools-mcp 启动一次性无头 Chrome + 临时 Profile，关闭即清理，不携带任何
  登录态，适合隐私敏感场景；
- 「连接登录」：`npx -y chrome-devtools-mcp@latest --autoConnect --no-usage-statistics`。
  连接本机**正在运行**的 Chrome（Chrome 144+）以复用现有登录态，前提是先在该 Chrome 打开
  `chrome://inspect/#remote-debugging` 并启用远程调试；首次连接时 Chrome 会弹出授权确认。

需要更精确地指定连接目标时，可在 args 里改用 `--browserUrl http://127.0.0.1:9222`
（按 HTTP 调试端口连接）或 `--wsEndpoint ws://127.0.0.1:9222/devtools/browser/<id>`
（按 WebSocket 端点连接，可搭配 `--wsHeaders '{"Authorization":"Bearer x"}'`）。
Windows 下 npx 偶尔起不来，可改用 `command: cmd`、`args: ['/c', 'npx', ...]`。

隐私注意：MCP 工具是真实环境能力（浏览器导航/截图等），连接后 DSH 可执行这些操作；
Chrome 预置默认附带 `--no-usage-statistics` 关闭 Google 用量统计，需要进一步关闭性能
CrUX 上报时可追加 `--no-performance-crux`。「连接登录」模式会暴露现有浏览器的登录态，
正式账号请只在可信会话中使用；「隔离」模式使用临时 Profile，不携带登录态。

契约测试：真实上游 `cordis.patch.yml` fixture 走 inspect → apply（含 stdio 与
streamable-http 服务器）→ reapply（幂等）→ disable（空列表只移除 MCP 块，保留会话桥）
→ restore（逐字节还原）全生命周期；每步重新解析 YAML 顶层数组，并验证受管块
能无损解析回原列表。

## 仍保留的能力边界

轨迹读取 Session Adapter
输出的类型化 trace facts（seq、turn、step、callId、Provider、System Prompt、Tools 与输入/输出），
不在前端直接读取 DSH 文件，也不依赖 DSH Web 正在运行。视图与投影参考上游提交
`47f943859bef60e4160492346772ded9b24f765a` 的 `ui-conversation` / `ui-trajectory`，许可证记录见
仓库根目录 `THIRD_PARTY_NOTICES.md`。会话标题取最后一条原生 `session/title`；非用户来源的
`user/message` 投影为 Context（`source.plugin == "compact"` 的压缩检查点除外，它随
`compaction/summary` 折叠为 compacted 行），inbox/request transport 事件不生成可见行，工具
call/result 按 `callId` 合并，Turn 数按原生 turn 坐标去重而不是按 assistant step 计数。

### 会话格式代际（v0 → v4）

DSH 用「不可变代际」持久化会话：格式迁移不改写旧文件，而是在同一会话目录里新增
`session.vN.jsonl[.zstd]`，旧代文件原样保留。因此磁盘上同一个会话目录可能同时存在 v0 与
v4 两份记录（本机实测 493 个会话文件里 v0 191 / v3 124 / v4 178，8 个会话目录 v3 与 v4 并存）。

- **文件名按官方 `sessionFormatLogFilename` / `parseSessionFormatLogFilename` 解析**：
  `session.jsonl`（v0）与 `session.vN.jsonl`（N ≥ 1），可带 `.zstd`；临时名、大写、
  前导零（`v03`）、显式 `.v0` 均非规范，直接忽略。
- **列表按会话目录归并**，取可读取的最高代际；目录里只有高于 Flowlet 支持版本的文件时，
  退回其中最新的一份而不是静默丢弃，保证会话仍可见。
- **逻辑版本以文件内 header 的 `version` 为准**（`session_row` 只读第一个 zstd 分帧拿
  header，不解压整份正文）。Flowlet 当前支持 v0–v4；更高代际只降级该会话，
  不隐藏整份会话列表。
- **seeded 会话必须裁掉继承前缀**：`isSeeded`（v2/v3）或 `seedLength`（v0/v1）为真时，
  本地正文从最后一条 `session/end-seed` 之后开始（v0/v1 的该记录 `data` 为空，
  v1→v2 迁移才补写 `inherited: true`；两者都是同一个切点）。不裁剪会把父会话的历史
  在子会话里重复投影一遍。切点切在父会话未闭合的 turn 内部时，本地正文可能确实没有
  完整轮次，此时投影为空是正确结果。

v0–v3 轨迹事件的解析覆盖（与官方 `ui-conversation` / `ui-trajectory` 消费的集合一致）：

- `turn/start` + `turn/end`：每个轮次投影为一条 turn 事件，状态按 `reason.kind` 映射
  （`completed` → completed、`error` → error、`aborted*` / `blocked` / `interrupted` → cancelled、
  文件内无 `turn/end` → running），并携带轮次时长（turn/end − turn/start）。
- `step/start` / `step/end` / `assistant/chunk`：步骤时长按 assistant/message − step/start 计算；
  首个携带内容的 chunk（text/reasoning/tool-call delta，含官方默认打包的
  `text-chunks` / `reasoning-chunks` / `tool-call-chunks` 存储行——取其 `time0`）到
  step/start 的间隔投影为 `timeToFirstTokenMs`。步骤或轮次关闭时仍未收到 result 的
  `tool/call`，按官方行为合成一条 `status = "error"`、`requestReason = "interrupted"` 的
  tool-result（异常退出会话同理在文件收尾处闭合）。
- `compaction/start|summary|end`：投影为 `compacted` 事件，正文为 `summary` 的 text 块拼接，
  归入 compaction/start 声明的轮次；压缩用量（`usage`）记录在事件上但不计入会话总用量
  （shadowed 事件已在各自时点计费）。压缩检查点的 `surfaceOp` 替换区间按官方语义生效：
  被覆盖的旧 surface 事件不再重复投影。
- **`system/message`（v3 新增）**：v2→v3 迁移把系统提示词从
  `request/header.data.header.system` 提升为独立 surface 消息，投影为 request 行并保留
  system prompt 列；提示词未变化时不新增行（与官方「只替换受保护头节点」一致）。
  v0–v2 仍从 `request/header` 读取提示词，两条路径共用同一套「变化才出行」判定。
- **`assistant/attempt`（v2 新增）**：未产出 surface message 的失败/取消尝试，投影为
  `error` 行（`interrupted: true` → cancelled），失败原因取内嵌 stream 的
  `chunk.reason.failure`，其 `chunk.usage` 计入会话总用量。
- **v4 的 `tool/result` 形状变化**：v4 把内容块从 `[{type:"tool-result", toolCallId,
  content:[{type:"text"}]}]` 改成扁平的 `[{type:"text"}]`，并把 `toolCallId` / `isError`
  提升到 `data.message` 上。文本提取对两种形状都生效；callId 依次读
  `data.callId → /message/source/callId → /message/content/0/toolCallId`，v4 仍命中原位，
  配对不破；`message.isError`（v4）与 `content[0].isError`（v3）都会读成 tool-result 行的
  error 状态。
- **v4 的传输记录**：`session-log-deepseek/delivery-accepted`、`developer/message` 无
  `seq`/`time`，按 transport 忽略、不生成事件；文件收尾时取「最后一条带 `seq` 的记录」作为
  未闭合工具的 sequence，避免被这些记录顶成 0。
- **内容与模型归属的多形状兼容**：内容块统一读 `data.message.content`（`assistant/message`
  的 `tool-call` 块仍由并行的 `tool/call` 事件承接），模型读
  `data.message.source.model`（v2/v3）并兼容 `data.provenance.model`（v0）。
- `assistant/chunk`（v0/v1 顶层）与 v2 起内嵌在 `assistant/message.data.stream` 的 stream
  都可能出现；首 token 计时对两者都生效。
- 撕裂尾部容忍：与 `dsh-session-persistence-jsonl` 的 scanLog/scanZstdFrames 语义一致——只读
  前缀的完整记录；zstd 分帧按官方结构遍历（`blockSize = header >>> 3` 不掩码），损坏或未落盘
  完整的尾帧保留此前已解码内容，不因一个坏帧隐藏整个会话。`agent/inbox/spliced` 仅用于
  next-step 采纳判定（steering 标记），其余 transport 语义不生成可见行。
- `tool/code-dispatch-start` + `tool/code-dispatch`：子工具（PTC / code dispatch）投影为
  `parentCallId` 关联的 subtool call/result 行（arguments 为对象时 JSON 化），前端轨迹按
  `parentCallId` 归入子工具行。v3 把词汇重命名为 `tool/ptc-dispatch-start` /
  `tool/ptc-dispatch`，载荷不变，两个名字都接纳。
- `approval/asked` + `approval/decided`：投影为 `approval` 事件（toolName + reason），
  decided 按 `id` 回写同一行的 outcome（allowed-once / rejected / cancelled / unavailable），
  对话渲染审批历史行。
- `llm/retry`：投影为 `model-retry` 事件（次数/延迟/失败原因）；`llm/retry-started` 不单列。

回归夹具见 `packages/flowlet-core/test-fixtures/dsh/`（真实会话裁剪）。
原生读取与投影实现位于 `packages/flowlet-core/src/agent/sessions/deepseek-harness.ts`；
真实个人会话核对只能显式授权、只读执行，不能当作自动测试输入或提交到仓库。

### 会话详情里的本机目录

会话详情面板「会话信息」分两组展示目录，语义不同、不可互相替代：

- **工作目录**（`AgentSessionRow.projectPath`）：会话运行时的项目 cwd。DSH 取 header 的
  `cwd`（v0–v3 一致），Claude Code 取 transcript 的 `cwd`，Codex 取 `session_meta` 的
  `payload.cwd`，OpenCode 取 `session.directory`，Hermes 取 `sessions.cwd`，Pi 取会话头行
  的 `cwd`。
- **会话目录**（`AgentSessionRow.nativeSessionDir`）：会话记录在本机的落盘目录。文件型
  Agent 是会话记录文件所在目录（DSH 的 `<DSH_HOME>/sessions/--D-<项目>--/session-<id>`；
  同一会话的 v0/v3 代际文件必然落在同一目录，Claude Code 的 `~/.claude/projects/<slug>`，
  Codex/Pi 的会话文件目录），数据库型 Agent 是 `state.db` / `opencode.db` 所在目录。

`nativeSessionDir` 只在本机原生会话上有值，由各 Session Adapter 在列表阶段顺带算出
（`parent_directory` / `session_directory`），**不写入 SQLite、不参与设备同步**
（`#[serde(skip_serializing_if = "Option::is_none")]`），远端设备快照因此不展示该字段。

对话视图的节点投影与上游 `ui-conversation` 对齐：轮次由 `turn` 事件开合（不再按 user/message
切分），非 user 来源的 `user/message` 渲染为可展开的「上下文注入 / 跨会话召回」折叠行（首行
摘要 + 生产者/文件路径 + 141px 正文滚动），reasoning 渲染为「Think」折叠行（标题保留官方未
本地化的 "Think"，摘要取首行），`compacted` 渲染为「上下文已压缩」标记，`llm/retry` 投影为
模型重试行（次数/延迟/失败原因），轮次状态按 `turn` 事件 status 渲染（运行中脉冲 / 本轮运行
失败 + 失败消息 / 输出 token 上限提示 / 已停止 / 本轮已中断），已完成轮次的尾部展示用时 +
首 token + 解码吞吐（tok/s，输出 tokens ÷（时长 − 首 token））。`user/message` 的
来源 provenance（kind/form/生产者、next-step inbox 采纳的 steering）随 trace 透传，
由对话与轨迹共用。

轨迹视图与上游 `ui-trajectory` 对齐：主记录表为「事件 + 内容」两列（token/耗时等进入选中后
的详情检查器），隐藏的 prologue 并入首个可见轮次，`turn` 为空的记录进入「Between turns」区，
折叠摘要使用官方口径（`N step(s) · M tool call(s)`），时间轴条带对助手消息按 TTFT/解码分段
渐变（--ttft-frac），支持拖选时间区间过滤（右键/双击清除），长列表锚定尾部窗口并提供
「加载更早」分页。

Markdown 渲染器补齐上游 `ui-primitives` 的富文本能力：shiki 4.x 代码高亮（JS 正则引擎 +
css-variables 主题，boot 语法 ts/bash/json，常用语言按需加载，未知语言回退纯文本）、KaTeX
数学公式（micromark math 扩展 + 官方三臂降级渲染）、GFM 脚注（`user-content-fn-*` id +
`↩` 回链，DOM 契约与官方 fixtures 一致）。额外移植了上游的两个 micromark 语法扩展：
`cjkFriendlyStrong`（让 `**强调**` 在无空格 CJK 续排时正常闭合）和 `mathCompatibility`
（`\(...\)` 行内 TeX 与 `\[...\]` 多行显示数学，以及同行 `$$...$$` 显示公式）。

## 已知取舍与未完成项

以下为与官方服务端/客户端差距，经评估后决定暂不实现或属于产品方向差异：

- **轨迹虚拟化**：7,000+ 事件会话的性能由尾窗分页（400 条 + 「加载更早」）保障，未引入
  `@tanstack/react-virtual`，不影响桌面端可用性。
- **流式增量 Markdown 解析**：Flowlet 是历史会话查看器，无需 `IncrementalMarkdownParser`
  的流式增量解析（`animation-frame` 发布节奏），使用一次完整解析即可。
- **`tool-call-chunks` 内容投影**：打包的 `tool-call-chunks` 存储行仅用于流式工具调用重建，
  历史文件中已有完整 `tool/call` 事件（含 name/arguments）。
- `tool/code-dispatch` 的 arguments 内含时间戳等元数据，不参与内容展示。
- `mathCompatibility` 的 `$$...$$` 同行显示公式与 `micromark-extension-math` 默认行为略有
  重叠（后者默认 `$...$` 行内，`$$...$$` 单行在无 `mathCompatibility` 时解析为行内公式），
  两者同时注册时 `mathCompatibility` 的 `sameLineDollarMathFlow` 优先（concrete: true），
  将一行 `$$...$$` 解析为显示公式。
- `cjkFriendlyStrong` 的闭合条件严格遵循官方实现：仅当 `**` 序列前一字符为 Unicode 标点符号
  且后一字符为 CJK 时额外闭合；其他无空格续排场景沿用 CommonMark 默认行为。

- DSH 提升 `SESSION_FORMAT_VERSION` 时，先按新版本语义补迁移/解析测试，再扩大接受范围。
- 思考模式（`reasoningEfforts` / `compat.thinkingFormat` 声明）未在本次提供：Flowlet 的同一规范模型
  候选池横跨多种上游思考格式（deepseek 的 `thinking` + `reasoning_effort`、qwen 的 `enable_thinking` 等），
  仅在 DSH 侧声明一种格式仍无法覆盖全部上游，且代理层按上游转换思考参数涉及请求/响应改写，
  与当前“不做跨协议转换”的协议原则冲突；待代理层具备按上游能力转换思考参数的阶段再提供。
  思考参数的**回传**侧已由代理层 `ensure_reasoning_content_passback` 处理（见上文），
  仅缺失字段补全、不转换思考参数。
