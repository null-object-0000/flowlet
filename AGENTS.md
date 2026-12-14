# Flowlet Agent Instructions

本文件是 Flowlet 项目中所有 AI 编程 Agent 的统一协作规范。

涉及 AI / LLM 品牌图标时，必须先读取 Lobe Icons 官方技能：https://lobehub.com/icons/skill.md

图标资源默认规则：

- 优先尝试 `@lobehub/icons-static-svg` 等官方静态包，不优先引入 React 组件包 `@lobehub/icons`；
- Flowlet 是本地桌面应用，核心界面使用的品牌图标应优先固化到项目资源，避免运行时 CDN 依赖；
- 固化静态图标时必须记录来源版本并保留上游许可证；
- 只有官方静态包无法满足交互或主题需求时，才评估引入 React 图标组件及其 peer dependencies。

适用于但不限于：

- Codex
- Claude Code
- OpenCode
- Pi
- Cursor Agent
- GitHub Copilot
- 其他能够读取项目规则文件的 AI Agent

请优先遵循本文件。不要为不同 Agent 重复维护彼此冲突的项目规则。

---

## 1. 项目定位

Flowlet 是一个面向 AI Agent 的本地桌面模型服务控制台。

它负责：

- 管理上游渠道账号；
- 管理对外开放模型；
- 为 AI 客户端和 Agent 提供本地代理端点；
- 提供请求日志、用量成本和运行状态；
- 提供 Agent 接入配置与后续会话观测能力。

Flowlet 不以通用企业级 LLM 网关为核心定位。

除桌面 Host，也支持独立 headless / Docker Host 与浏览器管理界面，部署步骤见
`docs/docker.md`。服务端复用 Node 核心的 Host 装配、存储和渠道能力；管理 HTTP API 必须使用
显式命令白名单，并将管理凭据与模型调用凭据分开鉴权。Web Host 不提供本机 Agent 配置写入、
桌面 WebView 抓取或本机 OAuth 能力；不能为了复用页面而开放任意桌面命令。


内置渠道、模型目录和 Agent 的扩展声明统一登记在仓库根目录
`plugin-registry.json`。注册表只声明受控贡献，具体适配器仍由前端与 Node/TS 受控代码实现；
渠道贡献必须声明 `adapterId`，Agent 贡献必须声明 `environmentAdapterId`、
`globalConfigAdapterId`、`sessionAdapterId`、`identityAdapterId`、`sessionTypes`（含
`clientId`）与 `configCapabilities`；四类 Agent 能力必须围绕同一 Agent 声明组合，禁止各 Adapter 模块另建互相漂移的 Agent roster；
当前 Node 入口为 `packages/flowlet-core/src/agent/registry.ts`、`agent/adapters/index.ts`、
`agent/sessions/` 与 `proxy/identity.ts`（后三者相对 `packages/flowlet-core/src/`）；新增适配器时必须同步
注册表校验和对应编译期实现，禁止静默回退；
不得通过插件清单引入任意脚本执行、动态库加载或绕过类型化边界的直接状态修改。

修改结构化 Agent 全局配置写入逻辑时，必须使用真实上游初始文件 fixture 补充
`inspect -> apply -> reapply -> disable optional capability -> restore` 生命周期契约，并在每一步重新
解析输出格式；只验证写入原子性或字符串包含关系不算完成。真实上游 fixture 放在
`packages/flowlet-core/test-fixtures/`，可选受管扩展源码放在 `resources/agent-plugins/`。

当前不追求：

- N×N 协议转换；
- 大规模企业多租户；
- 复杂网关控制面；
- S3 日志归档；
- 以权重、吞吐、延迟为核心的复杂调度系统。

---

## 2. 核心架构原则：前端优先

Flowlet 采用前端优先的桌面应用架构。

### 宿主形态（2026-11 起）

当前仅维护 **Electron + Node/TS 桌面宿主**和 **Web/Docker Host**，共用 React 前端与 HTTP 命令契约。
Rust/Tauri、移动客户端及其构建/对拍链路已移除，不保留回滚实现：

- **Electron 桌面宿主**（`packages/flowlet-desktop/`）：Electron main 在主进程内启动
  `packages/flowlet-core` 的 `startHost()`（Node Host：SQLite/代理/本机 HTTP 命令 API/
  静态 `dist-desktop`），窗口加载本机 HTTP 页面，命令经 `POST /api/commands/{command}`
  （随机管理 token 由 preload 注入，不落盘）；平台能力（窗口/托盘/自启/凭据/抓取/电源/
  托管运行时）由 main 实现为 `DesktopHostBridge`，命令层只通过
  `ctx.desktop.host.invoke(channel, payload)` 调用，**禁止在命令层 import electron**；
- **跨桌面同步**：必须保留设备身份、S3/LAN 同步、版本化设备快照及加密账号工作区；
  不得因删除旧宿主而改变这些同步契约或丢弃现有 SQLite 数据。
- **Web/Docker Host**（`packages/flowlet-core`）：生产管理台，命令面使用显式 Web 白名单（含 A2A 管理命令）；
  桌面命令在 `packages/flowlet-core/src/desktop/` 注册，仅在 `ctx.desktop` 存在时生效，
  Web Host 行为不变。
- **桌面运行模式**：桌面端支持 `host`（本机 Node Host + 桌面命令超集，默认）与 `client`
  （不启动本机 Host，只跑 Client Gateway 反代远程 Web Host，做远程观测与管理）。客户端模式
  不得暴露本机 Agent 配置写入、控制台抓取、跨设备同步、开机自启等桌面能力（远程 Web 白名单
  之外一律不可用）；远程凭据只允许留在 Electron 主进程（token 用 safeStorage 加密存储，
  OIDC 会话 Cookie 放在独立分区），渲染进程与页面不得直接持有远程凭据。

命令静态契约用 `npm run node:commands`（`scripts/check-command-contract.mjs`）检查前端字面量
命令、Node 注册与 Web 权限白名单的一致性。它**不验证参数、返回结构、动态调用或行为覆盖率**，
不得称为“行为 100% 对齐”。命令名、camelCase 入参和既有返回字段风格须保持兼容，行为须另跑
Node 测试、`npm run node:e2e` 与适用的 Electron 冒烟。

### React 前端负责

- 产品状态判断；
- 页面状态与交互；
- 业务流程编排；
- 代理自动启动、重启和失败重试的触发；
- loading、error、empty、ready 等 UI 状态；
- 配置保存后的后续动作；
- 通知、提示和用户反馈；
- 组合多个后端 command 完成完整业务流程。

### Node/TS 核心与 Electron 宿主负责

- 本地代理服务；
- HTTP 请求转发；
- 本地端口监听；
- SQLite 持久化；
- 文件系统和系统托盘能力；
- HTTP command 注册、权限校验与结构化错误；
- 配置读写；
- 请求日志；
- 模型同步和余额查询等底层能力；
- 返回真实、明确、可处理的错误。

### 默认决策原则

当一个能力既可以在前端编排，也可以在 Node/TS 核心中做业务判断时：

1. 优先把业务流程和产品判断放在前端；
2. Node/TS 核心提供细粒度、稳定、可复用、可测试的底层 command；
3. 不要因为“后端更稳”就把所有产品逻辑下沉到 Node/TS 核心；
4. 只有涉及并发安全、数据一致性、安全边界、系统生命周期或必须由底层保证的约束时，才下沉到 Node/TS 核心。

示例：

- 应用初始化后是否自动调用 `start_proxy`：由前端决定；
- `start_proxy` 是否幂等、端口是否可监听：由 Node/TS 核心保证；
- 概览页展示“启动服务”还是“重启服务”：由前端决定；
- 代理真实运行状态：由 Node/TS 核心返回。

---

## 3. 代理生命周期

代理运行状态与渠道账号、开放模型配置状态相互独立。

### 必须遵循

- Flowlet 前端初始化完成后，如果代理未运行，应自动尝试启动一次；
- 没有渠道账号时，代理仍然可以启动；
- 没有开放模型时，代理仍然可以启动；
- 没有路由时，代理仍然可以启动；
- 账号和模型只决定代理当前是否有可用模型，不决定代理能否运行；
- 自动启动失败后不得无限循环重试；
- React StrictMode 下不得重复触发代理启动；
- Node/TS 核心的 `start_proxy` 必须保持幂等；
- 概览页不常驻展示停止按钮；
- 代理运行中展示“重启服务”；
- 代理未运行展示“启动服务”；
- 代理启动失败展示“重新启动”及错误原因；
- 暂停代理只放在高级设置等低频入口，不得出现在系统托盘右键菜单中；
- 关闭主窗口默认隐藏到托盘，代理继续运行；
- 只有执行“退出 Flowlet”时才停止代理并退出应用。

---

## 4. 配置状态与代理状态必须分离

不要将以下状态混为一个字段：

### 代理状态

- starting
- running
- stopped
- failed

### 模型服务配置状态

- unconfigured：没有可用渠道账号；
- no_models：存在可用账号，但没有可用开放模型；
- ready：存在可用账号和开放模型。

代理可以处于：

```text
running + unconfigured
running + no_models
running + ready
````

以上均为合法状态。

不要使用下面这类逻辑阻止代理启动：

```ts
accounts.length > 0
hasUsableAccount
hasAvailableModel
routes.length > 0
```

这些判断只用于：

* 页面引导；
* 模型可用性；
* `/models` 返回；
* 具体请求路由；
* 错误提示。

---

## 5. 协议原则

Flowlet 当前支持：

* OpenAI-compatible
* Anthropic-compatible
* OpenAI Responses API（仅无状态透传）
* OpenAI Images API（`images`，生图和改图 POST 透传，复用 OpenAI Base URL 与鉴权）
* TypeSafe System One（`systemone`，仅结构化决策模型的无状态 POST 透传）

默认原则：

* 不做跨协议转换；
* 不随意改写请求结构；
* 不随意改写响应结构；
* 不把 Anthropic 请求转换成 OpenAI 请求；
* 不把 OpenAI 请求转换成 Anthropic 请求；
* Anthropic 未压缩 SSE 响应的 `content_block_start` 若包含 `type: "thinking"` 的
  内容块但缺少 `thinking` 字段，或 `type: "tool_use"` 的内容块缺少 `input` 字段，
  Flowlet 在响应捕获之后分别补 `thinking: ""` 或 `input: {}`，兼容 DSH 等严格客户端。
  这是响应原样透传的受控例外：仅补缺失字段，已有值（含 null）、
  signature、增量及其他事件不变；日志保留上游原文。压缩响应、不完整或超过 64 KiB
  的 data 行原样透传。新增/删除该行为须同步 `docs/deepseek-harness-integration.md`；
* DeepSeek 推理上游强制 thinking 会话的 assistant 消息回传 `reasoning_content`（缺失即
  400）。部分客户端（如 DSH/pi-ai）只在识别到 `api.deepseek.com` 类端点时才自动补该字段，
  经本地端点转发时识别不到。`ensureReasoningContentPassback` 在转发到 DeepSeek 推理模型
  前为缺失该字段的 assistant 消息补空串（仅追加、不改写已有值），是「不随意改写请求结构」
  的受控例外：按上游模型（目录规范 key 归一后的 DeepSeek 推理模型）门控，仅对
  OpenAI chat/completions 生效，其余请求与协议原样透传；新增/删除该行为须同步本说明与
  `docs/deepseek-harness-integration.md`；
* DeepSeek 官方 Anthropic Messages 端点在 thinking 模式下要求当前用户轮内每条 assistant
  消息都回传 `thinking` 内容块（缺失即 400：`The content[].thinking in the thinking mode
  must be passed back to the API.`）。同一规范模型的候选池可能横跨返回/校验行为不同的中转
  渠道，Anthropic Files API 的账号绑定又会在会话中途把请求 pin 到 DeepSeek 官方账号，历史
  里会出现由中转生成、缺失 thinking 块的 assistant 消息。`ensureAnthropicThinkingPassback`
  在转发到 DeepSeek 推理模型前，为当前用户轮（最后一条含 `text` 块的 user 消息之后）内缺失
  thinking 块的 assistant 消息补空 thinking 块：插在内容数组最前，仅追加、不改写已有块与
  signature，已完成轮次不动。这是「不随意改写请求结构」的受控例外：按上游模型
  （目录规范 key 归一后的 DeepSeek 推理模型）门控，仅对 Anthropic Messages 生效，
  其余请求与协议原样透传；新增/删除该行为须同步本说明与
  `docs/deepseek-harness-integration.md`；
* Responses 回放兼容：客户端（DSH/pi-ai 等）会把上游返回的 `reasoning` / `message` item
  原样塞回下一轮 `input`，而部分上游给出的 item 带 `"status": null`（或空串、未知取值），
  校验严格的上游直接返回 400：`The parameter `input.status` specified in the request are
  not valid: unknown status: .`。同一规范模型的候选池可能横跨不同上游，A 家吐出的 item 会被
  回放到 B 家；历史里一旦混入坏 item，客户端后续每一轮都会被拒（重试无效）。
  Node Host `normalizeResponsesInputItems`
  在转发前把 `input[*].status` 的非法值归一为 `"completed"`，并清掉
  `encrypted_content: null`；合法 status、`input` 为字符串、非 Responses 协议一律原样透传，
  无修改时不重序列化（字节级透传）。这是「不随意改写请求结构」
  的受控例外：不动 item 的顺序、id、type 与内容；新增/删除该行为须同步本说明与
  `docs/deepseek-harness-integration.md`；
* Responses 是独立的第三协议（`supported_protocols` 中的 `"responses"`），
  入站 `POST /v1/responses`（兼容裸根路径 `/responses`）按协议独立匹配路由，
  上游端点从渠道 OpenAI Base URL 派生、复用 OpenAI 鉴权；
* Anthropic Files API（`<渠道 anthropic Base URL>/v1/files` 的 upload / list / retrieve / delete）
  无 `model` 字段、无法参与模型路由，按渠道能力标志 `supports_files_api` **绑定到单一账号**
  （`packages/flowlet-core/src/proxy/routing.ts` 的 Files 账号选择，按 `(渠道 id, 优先级, 创建时间, 账号 id)` 全序取第一个可用账号）
  转发；`/messages` 请求带 `anthropic-beta: files-api-*` 时把候选收窄到同一账号
  （`route_reason` 记 `files_api_pinned`／`files_api_pin_missed`），因为 file id 只在上传它的
  那把 API Key 上有效。这是「无模型请求也能被代理」的受控例外：上游 status / headers / body
  一律原样透传（客户端依赖错误原文做配额自愈），新增/删除该行为须同步本说明与
  `docs/deepseek-harness-integration.md`；
* 上游网络出口可按账号选择。新账号默认直连，显式使用代理时采用全局代理地址，
  同时适用于模型转发、模型列表、连接测试与 API 余额查询。升级时，已有账号按原模型转发策略固化出口：
  全局代理启用时，由 ChannelCapabilityAdapter 声明代理转发的账号迁移为使用代理，其他账号迁移为直连。保存后下一次尝试生效；代理失败时同一候选不得静默改走直连；
* Responses 仅保证无状态透传：不支持存储响应管理接口
  （retrieve / delete / input_items，非 POST 请求返回 405），
  不保证 `previous_response_id` / `store` 的多账号粘性；
  当前由 ChatGPT API（openai-api）、LongCat、DeepSeek、Qwen、OpenRouter 渠道承载，Kimi 不支持该协议；
* 对外模型名使用 `virtual_model_id`（值为规范模型 ID）；
* `upstream_model` 只用于向上游发起请求前替换模型名；
* 入站模型名先用 `model-catalog.json` 归一到规范模型 ID，再匹配
  `virtual_model_id`（登记别名、厂商官方 API 名、厂商前缀写法与大小写变体都归一到同一
  规范 ID；目录里未登记的名字不归一，仍返回 `model_not_exposed`）。这是「客户端按上游
  官方名接入」的兼容点，详见第 6 节；
* `/models` 只能暴露当前协议下可用的开放模型，且只暴露规范模型 ID（接受别名但不对外
  宣传别名）；
* 空配置时 `/models` 应返回合法空列表，而不是 500。

---

## 6. 渠道、账号和模型关系

核心数据关系：

```text
Channel
  └── Account
        └── Exposed Model / Route Candidate
```

规则：

* 一个账号只属于一个渠道；
* 一个账号保存一个 API Key；
* 用户可以在同一渠道下添加多个账号；
* 不创建隐式默认账号；
* 账号必须由用户主动创建；
* 开放模型必须明确绑定可用账号；
* 模型对外名称是规范模型 ID（存于 `virtual_model_id`），模型上游名称是 `upstream_model`；
* 持久化路由行只按规范模型身份匹配：`virtual_model_id` 与 `upstream_model` 归一后必须属于同一
  规范模型，不满足的行视为无效，不参与路由、不对外暴露；同一规范模型的多账号/多变体仍形成
  候选池；高级规则的显式模型映射是例外，允许跨规范模型指向目标上游；
* 旧版本曾用 `flowlet-pro` / `flowlet-flash` 作为聚合对外模型名；升级迁移会把这些旧路由按
  `upstream_model` 归一改写为对应直接模型路由（去重、保留启停与相对顺序），无法归一的旧行
  保留原样但不再参与路由；历史日志中的原值按原样展示；
* 模型身份和官方归属由规范化模型 ID 决定，不由实际承载请求的渠道决定；
* 自定义/中转渠道只能成为模型的 Route Candidate，不得生成“自定义渠道品牌”的同名模型；
* 模型列表与模型用量按规范化模型 ID 全局合并；渠道、账号维度仍保留实际路由归属；
* 官方规格、品牌和基准价格按模型官方归属解析；自定义渠道存在显式价格时优先使用，
  否则回退到该模型的官方基准价格；
* 普通用户主要管理“开放模型”，不是复杂路由；
* Route Candidate、Route Rule 等高级能力不要主导普通页面的信息架构。

Flowlet 支持的模型（全局白名单，不按渠道区分）：

```text
- gpt-6.3-astra
- gpt-6.2-sol
- gpt-6.2-astra
- gpt-6.1-sol
- gpt-6.1-terra
- gpt-6-astra
- gpt-6-sol
- gpt-6-luna
- gpt-image-2.5-sunburst
- gpt-image-2.5-flare
- gpt-image-2.6-sunburst
- gpt-image-2.6-flare
- LongCat-2.0
- LongCat-2.5
- deepseek-v4-flash
- deepseek-v4.1-flash
- deepseek-v4-flash-vision-exp
- deepseek-v4-pro
- kimi-k3.1-pro
- kimi-k3
- kimi-k2.7-code
- qwen4-max
- qwen3.8-max
- qwen3.8-flash
- qwen3.7-max
- qwen3.7-plus
- qwen3.7-flash
- qwen3.6-plus
- qwen3.6-flash
- doubao-seed-2.1-lite
- glm-5.4
- glm-5.3
- glm-5.3-flash
- glm-5.2
- glm-4.7
- glm-4.5-air
- decision-model-preview
- decision-model
- hy4
- hy4-flash
- ox-alpha
- nemotron-3.5-lightning
- nemotron-3-super-120b-a12b
- nemotron-3-ultra-550b-a55b
- nemotron-3.5-super-vl
- particle-1
- flint-v1.1
- gemma-4-26b-a4b-it
```

这是 Flowlet **总共支持哪些模型**，单一事实源为仓库根目录 `model-catalog.json`；
前端 `FLOWLET_SUPPORTED_MODELS` 与 Node `catalog/index.ts` 的 `supportedModels()` 均读取该目录，
不是按渠道切分的列表。
任意渠道账号只要底层 `/models` 返回了其中的模型，就可勾选开放——**不再按渠道区分**。

一个账号开放哪些模型由**用户显式选择**，流程为：

1. 用户在账号编辑器里点「拉取模型列表」→ 调底层 `/models`（Node command
   `fetch_channel_models`，用连接参数拉取，不依赖账号是否已保存）；
2. 编辑器展示 `/models` 返回的**全量**上游模型，白名单之外的模型展示但**禁用勾选**；
3. 用户勾选要开放的上游模型资源 → 将 `/models` 返回的原始 ID 保存到
   `channel_accounts.exposed_models`；同一规范模型的多个上游 ID 可以分别勾选；
4. 保存账号时前端按 `exposed_models` **对账**路由（删除取消勾选的、补齐新勾选的，
   保留已有启停/优先级）。一个都不勾 → 该账号不开放任何模型。

实际生成的路由 = 全局白名单（按规范模型判断）**∩ 最近一次 `/models` 返回的
`synced_models` ∩ 用户勾选的上游原始 ID `exposed_models`**：未被 `/models` 返回或
无法映射到白名单规范模型的上游 ID 绝不生成路由。

`custom` 自定义渠道同样遵守全局白名单：用于中转站等非内置服务，账号级至少填写
一个 OpenAI/Anthropic Base URL，只为已填写地址的协议生成路由；模型必须来自该账号
标准 OpenAI-compatible `/models` 的实际返回结果。白名单内模型可勾选，白名单外模型
必须展示为“不支持”并禁用勾选，不允许手工添加模型 ID。

`exposed_models` 的语义（保证向后兼容）：

* `null` = 尚未用新流程配置过 → 路由保持原样不动（老账号升级不受影响，启动补齐与保存对账都跳过它）；
* 数组（可为空）= 上游原始模型 ID 选择列表，按此列表严格对账路由；同一规范模型
  可对应多个独立上游资源并分别生成 Route Candidate；
* 向后兼容：旧版本曾将别名选择只保存为规范 ID；当该规范 ID 未被 `/models` 精确返回时，
  允许回退命中同规范模型的首个上游 ID。

`channel_accounts.synced_models` 是候选池缓存和最近一次 `/models` 的来源凭据：
记录最近一次拉取结果，既供编辑器预填，也参与已配置账号的路由生成校验。合并逻辑位于 `packages/flowlet-core/src/config/index.ts` 的
`mergeDefaultRoutes` 与前端 `mergeDefaultRoutes`（只追加缺失路由，
不覆盖用户已有状态；删除动作由前端 `reconcileAccountRoutes` 在保存时执行）。

Qwen 是单渠道双资源模式：渠道级端点为按量付费地址；
Token Plan 账号（sk-sp 前缀 Key）通过账号级 Base URL 覆盖接入套餐专属端点。
Token Plan 账号拉取 `/models` 时使用账号级覆盖端点；由于其套餐端点也会返回
DeepSeek 等其它模型，这些模型同样受全局白名单约束（在即可选，不在则禁用）。

上游模型变体（别名）映射：

部分渠道端点的 `/models` 会返回与白名单规范名不同、但属于同一规范模型身份的日期
快照或别名。它们可能是独立计费、独立额度或不同有效期的上游资源；例如千问端点可同时
返回 `deepseek-v4-flash` 与 `deepseek-v4-flash-0731`，或返回 `deepseek-v4-pro-0813`
（即 DeepSeek 官方 `deepseek-v4-pro` 的日期快照），两者必须允许分别选择和路由。
Flowlet 在 `model-catalog.json` 维护「上游变体 → 规范模型 ID」映射，前端和 Node
读取同一目录，不得重新引入两份别名表。变体按规范 ID 命中白名单、参与用量合并与
品牌/基准价格解析；编辑器勾选、`synced_models`、`exposed_models` 与路由的
`upstream_model` 均保留 `/models` 返回的上游原名，路由 `virtual_model_id` 使用规范 ID。
同一规范模型的多个上游 ID 不新增对外模型身份，但会生成多个可独立启停、排序和失败
降级的 Route Candidate；`/models` 对外仍只返回一次规范模型 ID。

同一份映射也用于**入站**：代理在路由前把客户端请求里的模型名按该目录归一
（Node `catalog/index.ts` 的 `routingModelId`，复用 `find` 的别名 + 厂商前缀 + 大小写查表，
未登记的名字原样透传），因此客户端可以直接用厂商官方 API 名或别名发请求
（如 DSH 原生 DeepSeek Provider 固定发 `deepseek-flash`）。归一必须发生在路由匹配之前
（`packages/flowlet-core/src/proxy/forward.ts`），候选匹配只做精确匹配、不解析别名；日志里 `public_model` 保留
客户端原始名、`virtual_model` 记录归一后的规范 ID。别名是目录里**明确、可审计**的登记项，
不得借此引入跨厂商的模糊身份映射（见 `docs/competitor-analysis.md`）。
日期快照变体（如 `deepseek-v4-flash-0731`）归一后与规范模型共享同一候选池，客户端指定
具体变体不保证由该变体自身的上游资源承载；规则表 `match_model` 也必须按规范 ID 登记。

`models-cn.json` 目录按**厂商自己的模型名**收录，可能与白名单规范 ID 不同：例如 DeepSeek
V4.1 Flash 的官方 API 名是 `deepseek-flash`，目录以该名收录，而白名单规范 ID 是
`deepseek-v4.1-flash`（`deepseek-flash` 登记为其别名）。因此规格、能力与基准价格的目录
查找必须按规范 ID **双侧归一**后匹配，不得只做字符串相等：前端 `findModelInCatalog`、
Node `catalog/index.ts` 的目录查找与 `storage/prices.ts` 的费用匹配也必须保持该语义；新增目录查找入口
时必须保持一致，否则会出现「模型明明在模型目录里，界面却显示暂无可用模型规格」或费用
估算缺失。

---

## 7. 概览页规则

概览页是状态总览和接入引导，不是统计大屏。

当前新版概览页必须保持已经确认的信息架构和功能边界：

* 顶部 service-strip 通栏：代理服务状态（绿点 + 运行中 + 运行时长）、今日 Token 消耗总量、客户端接入（协议切换 + Base URL + 复制/测试 + 接入详情）、客户端 Token（掩码 + 显隐 + 复制）；
* 主体 2×2 网格：左侧渠道账号占满两行，右上开放模型，右下 AI Agent 接入；
* UI 可以基于当前 Design Tokens 调整，但不得擅自改变模块划分、功能或左侧菜单枚举；
* 1200×720 桌面窗口下概览页不得出现页面级滚动条；内容溢出应优先通过组件密度、字号层级和内部布局解决；
* 跨页面视觉调整优先修改 Design Tokens 或共享组件，不要只为概览页复制一套局部样式；
* 新增账号、管理账号、管理模型、查看接入详情等轻量导航动作使用链接按钮，不伪装成主操作按钮。

不要在概览页加入：

* 今日请求数；
* 今日成本；
* 请求趋势；
* 最近请求；
* 快捷操作集合；
* 复杂数据图表。

允许在概览页顶部 service-strip 展示今日 Token 消耗总量，悬浮可展示 Token 拆解（总消耗、缓存命中率与输入/输出明细），不含趋势、成本与请求数；数据来源必须为 `usage_today_tokens` 命令返回的轻量聚合真实值（单条聚合、索引范围扫描、不带 JOIN），禁止硬编码。

### 没有账号时

概览页仍保持完整、稳定的信息架构，不切换为另一套 onboarding 页面：

* 顶部 service-strip 完整展示代理状态、今日 Token、客户端接入和 Client Token；
* 主体仍展示渠道账号、开放模型和 AI Agent 接入三个模块；
* 渠道账号模块在空状态中展示简短引导，以及 ChatGPT API、LongCat、DeepSeek、Kimi、Qwen、Z.AI、腾讯混元和 OpenRouter 添加入口；
* 开放模型模块展示与当前配置相符的空状态，引导用户添加账号并明确选择开放模型；
* AI Agent 接入保持可用，允许用户提前查看或写入客户端配置；
* 不展示独立的“开始接入”页面或大段三步说明。

### 已有账号时

可展示：

* 代理服务状态；
* 渠道账号；
* 开放模型；
* 客户端访问信息；
* AI Agent 接入。

### 概览页禁止展示

* 完整 API Key；
* 脱敏 API Key；
* 无真实数据支持的硬编码指标；
* 所有模型统一写死为 128K；
* 所有模型统一写死为按量计费。

API Key 只在账号编辑界面中管理。

Client Token 与渠道 API Key 不同，可以在客户端访问信息中展示和复制，但必须默认使用固定长度掩码；只有用户主动点击查看按钮后才临时展示明文，复制操作始终使用真实值。

---

## 8. Agent 接入方向

### 通用 Agent 网关（A2A / ACP）

Node Host 支持登记外部 A2A v1 JSON-RPC/SSE Agent 或宿主上的 ACP v1 stdio 程序，入口为左侧「工作台 → Agent 网关」，会话管理页保留快捷入口。
用户维护 Agent 的原生接入配置；Flowlet 提供 A2A 入口与 `flowlet acp` 客户端桥接配置。
ACP 的 A2A 入口复用固定版本官方 a2a-go/a2aacp 执行器；原生 ACP 会话与客户端桥复用官方 ACP TypeScript SDK，
仅透传上游真实模型与 thought_level 配置选项和切换，不开放权限模式修改。
原生 ACP 生命周期按上游声明开放 list/load/resume/close/delete；持久会话可在 Host 重启后交回上游恢复，禁止自动重发业务请求。A2A Artifact 作为普通消息展示，不伪造工具调用；
只在共同能力内适配，不把模型协议转换、任意插件执行或 N×N 协议转换纳入范围。
ACP 程序只在 Electron 本机 Host 或显式启用 `FLOWLET_ENABLE_ACP=1` 的 Web/Docker Host
运行，不在 Electron client gateway 本机运行。个人认证仅转发上游声明的 agent authMethods/authenticate/logout 与经用户同意的 URL elicitation；
认证型上游按私有客户端上下文隔离进程，封装必须自行验证用户并隔离票据与会话，不得将上下文当成已验证身份。
认证过程不捕获正文和上游错误详情，不透传终端登录指令或用表单收集凭据。
ACP 文件/终端/MCP 能力不对客户端开放，权限询问
必须等待用户回复，禁止默认批准。运行环境的内存任务空间与生命周期边界见 `docs/acp-bridge.md`。
外部 A2A Agent 与下述本机客户端 Adapter、模型目录和渠道路由独立；登记外部 Agent 不应
新增内置 Adapter 或修改 `plugin-registry.json`。Agent 调用统一复用模型 Client Token，
与管理凭据分开；旧专用调用密钥仅保留兼容。任务、会话 ID 和消息透传，不自动重试任务。
第三方的登录、换票、业务 API 或特殊
响应解析必须留在它自己的封装服务中，禁止按域名或 Agent 名称把专属逻辑写入 Flowlet。
首版范围、共享上游身份边界、存储与验证契约见 `docs/a2a-gateway.md`。

Flowlet 的长期差异化重点是 Agent 接入，而不是通用网关能力。

重点支持：

* Claude Code
* Codex CLI
* OpenCode
* Pi
* Cline
* Continue
* Open WebUI
* Gemini CLI
* Hermes Agent

Agent 接入能力应逐步提供：

* Agent 类型；
* Base URL；
* Client Token；
* 默认模型；
* 配置片段；
* 复制完整配置；
* 配置检测；
* 配置备份；
* 配置写入；
* 最近请求；
* 会话和 Trace。

### Agent 接入的非侵入原则

接入实现按以下优先级选择：官方公开 RPC / API、官方配置文件、官方 CLI 参数、标准协议与
只读原生会话数据。默认不得为了接入 Flowlet 而向 Agent 安装插件、扩展、Hook、补丁或
注入运行时代码，也不得修改 Agent 可执行文件和内置资源。Provider 配置中声明 Base URL、
凭据引用及静态客户端归属 Header 属于标准配置，不视为运行时注入。

只有当官方能力确实无法满足必要功能，并且收益明显高于兼容性与安全成本时，才可评估可选
扩展方案；必须由用户显式选择、可独立关闭和完整恢复，不得作为基础接入的前置条件。新增
Agent 默认只做非侵入接入，禁止照搬已有 Agent 的特殊扩展路径。

点击 Agent 卡片不应只复制一个 Base URL。应优先打开完整接入说明或配置抽屉。

Agent 接入必须让用户在接入抽屉中显式选择默认模型：Claude Code 可分别选择主模型与快速模型
（快速模型缺省等于主模型），其余 Agent 选择一个主模型；模型必须是当前 Agent 协议下已开放的
规范模型 ID。未选择时由 Node command 按模型 id 字典序取第一个可用模型；没有可用模型时禁用
一键接入并提示先开放模型。不得再写入聚合模型或虚拟模型别名。

### 客户端归属标记头

请求日志 / 用量中的”客户端”归属优先由请求头 `x-flowlet-client` 决定，再回退到
`config.json` 的 `ua_rules`（User-Agent 子串匹配）。复用通用 SDK、User-Agent 无法
区分的 Agent（如 Pi，其 UA 为通用 `OpenAI/JS`），必须在 Flowlet 写入的全局配置中
注入 `x-flowlet-client: <agent_id>`（Pi 写在 `models.json` 的 `providers.flowlet.headers`），
使 Flowlet 接管后即可识别。该头仅用于归属，不参与鉴权或路由；Flowlet 在识别后、
转发上游前会将其剥离（见 `packages/flowlet-core/src/proxy/http.ts` 的 `applyRequestHeaders`），不向上游泄露。
新增此类 Agent 时，需同步在 `packages/flowlet-core/src/proxy/identity.ts` 登记
归属和展示名，并在一键写入与手动配置片段中同时注入该头。

**历史修复路径**：客户端归属在捕获时一次性落库（`client_id` / `client_name`），`ua_rules`
修改只影响新请求。对于历史日志中 `client_id IS NULL` 的记录，
`packages/flowlet-core/src/storage/repair-sessions.ts` 复用 `proxy/identity.ts` 的识别逻辑；
已有归属的记录不得被覆盖。用户在
“设置 → 维护 → 数据完整性检查”点击”开始检查”即可触发修复。

### OpenCode / Pi 输入模态声明（已移除）

Flowlet 不再提供 OpenCode / Pi 的模型输入模态声明，也不提供 Claude Code `[1m]` 长上下文、
DSH `contextWindow` / 输入模态声明等派生能力：这些能力都依赖「一个对外模型名对应异构上游
混池」的聚合语义，聚合模型移除后不再成立。客户端在接入抽屉中显式选择默认模型，Flowlet
只按该模型的真实能力转发请求；图片请求的候选过滤仍由代理按**单一模型**的目录能力执行
（沿用 `model_input_modality_unsupported`），不依赖客户端声明。

### Pi 会话标识头

部分 Agent（如 Pi）走 OpenAI 兼容 SDK，原生请求不携带任何会话/对话标识，无法像
Claude Code（`x-claude-code-session-id`）那样直接读取。对这类 Agent，Flowlet 在接入侧提供
可选“会话扩展”高级能力（默认不部署，由用户显式开启后随全局配置写入部署；Pi 写在
`~/.pi/agent/extensions/flowlet.ts`，利用 Pi 官方的 `before_provider_headers` 事件），在每次 LLM
请求的 headers 组装完成后注入 `x-flowlet-session: <session_uuid>`（值来自
`ctx.sessionManager.getSessionId()`，与 Pi 原生会话文件头行的 `id` 一致），并以已存在的
`x-flowlet-client: pi` 标记头为门控，确保只污染该 Agent 发往 Flowlet 渠道的请求。高级能力统一
收纳在接入抽屉折叠的“高级配置”区（聚合模型移除后，该区只保留会话扩展与 MCP 服务器两类能力，
不再有模型规格或输入模态声明开关），默认全部不开启；关闭或未开启时可保留已有扩展文件，
恢复接入时按备份完整还原。基础 Provider 接入不依赖该扩展。

代理侧由 Pi 的独立 Identity Adapter 以 `x-flowlet-client: pi` 为门控读取
`x-flowlet-session`；实时请求和历史日志修复复用同一套 Identity Adapter。识别后、转发
上游前在 `applyRequestHeaders` 将其与 `x-flowlet-client` 一并剥离，不向上游泄露。
注入的 session UUID 与 Pi 原生会话文件头行的 `id` 是同一个值，因此
原生会话目录合并能按 `(agent_type, session_id)` 把经过 Flowlet 的观测会话
与 Pi 原生会话精确合并。

新增此类 Agent 时，需在独立 `AgentIdentityAdapter` 中声明 UA 客户端归属规则和 Session Header
提取逻辑；实时请求与历史修复统一经过 Identity Adapter registry，不得在代理主流程继续增加
Agent ID 分支。`applyRequestHeaders` 仅负责统一剥离 Flowlet 保留头；一键写入与手动配置片段
需保持一致。

DeepSeek Harness 使用其强制携带的 `deepseek-harness/` User-Agent 识别来源，不注入
`x-flowlet-client`。基础一键接入只写入官方 Provider、默认模型与 Token，不依赖插件。
另外，把 DSH **原生** DeepSeek Provider（`dsh-llm-deepseek`）的 Base URL 指到 Flowlet 的
`/anthropic` 时，DSH 会带着自己的 `x-deepseek-harness-session-id`（值即原生
`GenerateOptions.sessionId`，与受管桥接写入 `x-flowlet-session` 的值同源）。代理以 DSH UA 为
门控读取它，`x-flowlet-session` 优先、缺失时回退原生头，因此这条接入路径不需要部署受管桥接
也能精确关联会话；该头由 DSH 自己发往上游，识别后**原样透传、不得剥离**（剥离会静默改变上游
收到的报文）。受管 `llm-pi-ai` Provider 不发这个头，两条路径的会话来源不同。DSH 原生会话
文件当前支持 v0–v4 代际（v4 重写了 `tool/result` 的记录形状，见
`docs/deepseek-harness-integration.md`）。
可选高级能力统一收纳在接入抽屉折叠的“高级配置”区，默认不启用，全部由用户显式开启：
用户开启“精确会话关联”后，才通过 DSH 官方 Cordis Profile 配置部署受管
`flowlet-session-bridge.mjs`：插件从 `llm/stream` 读取当前 `GenerateOptions.sessionId`，使用
`AsyncLocalStorage` 只为当前 Flowlet Provider 发往本地 Base URL 的请求注入
`x-flowlet-session`。插件必须随 Profile 配置一同备份、原子写入和恢复，不得修改 DSH npm 包或
缓存；关闭选项会移除受管桥接，启用或关闭后需重启正在运行的 DSH。聚合模型移除后，Flowlet
不再写入 `contextWindow` 或模型 `input` 声明：默认模型由用户在接入抽屉中显式选择，能力判断
以该单一模型的真实目录能力为准，图片请求仍由代理按模型目录能力过滤候选，无图片候选时返回
`model_input_modality_unsupported`，未知能力不得冒险放行。代理以 DSH UA 为门控读取
`x-flowlet-session` 并在转发上游前剥离该头；静态 Provider Header、文件更新时间或最近活跃会话
均不得用于猜测请求所属 session。
用户开启“MCP 服务器”（`configCapabilities` 中 kind 为 `list`）后，Flowlet 在每个已初始化的
base-bundle DSH Profile 的 `cordis.patch.yml` 部署受管 `deepseek-harness-mcp-servers` 块：块内每个
服务器一个 `- insert:` 的 `@deepseek-ai/dsh-mcp-client` 插件实例（stdio 或 streamable-http），
把 MCP 工具注册为 `mcp__<serverName>__<工具名>`；增删改整块重写、随 Profile 配置一同备份和恢复，
不写入插件文件、不修改 DSH npm 包。受管模型 `McpServerSpec`（id / serverName / transport /
command / args / env / cwd / url / headers，camelCase）在 Node 与前端同步；写入端执行与 DSH
一致的校验（serverName `[A-Za-z0-9_-]{1,32}` 且唯一、stdio 必须有 command、http 必须有 url），
先校验后落盘。配置修改由 DSH 热替换生效（断开 + 重连），无需重启；关闭移除受管块，inspect 从
受管块按 id 跨 Profile 合并回读当前列表。管理界面位于接入抽屉的独立「MCP 服务器」Tab
（仅 DeepSeek Harness 显示，高级配置区不重复渲染），面板本地维护草稿、点「写回 Flowlet」
一次性提交。env/headers 只写普通字符串，不生成 `!!js` 运行时注入表达式。该能力独立于
精确会话关联，两者开关互不影响；预设（Chrome DevTools / GitHub /
Sequential Thinking / 自定义）与字段约束见 `docs/deepseek-harness-integration.md`。

### Codex 系一键接入

Codex 与 Claude Code、OpenCode、Pi 同为标准一等 Agent（`AgentKind = "codex"`），
复用 `AgentAccessSideSheet`：CLI/Desktop 双标签页安装探测、一键接入 Flowlet 全局配置、
手动配置片段。Codex CLI、ChatGPT 桌面端 Codex 与 VS Code Codex 插件共享同一份
`~/.codex/config.toml` 与 `auth.json`，一键写入一次即覆盖三端，不需要分别配置。
受管内容包括：`[model_providers.flowlet]`（`wire_api = "responses"`、本地 Base URL、
`requires_openai_auth = true`）、顶层 `model = "<接入抽屉中选择的主模型>"` 与
`disable_response_storage = true`——后者是无状态 Responses 路由的**强制项**，
防止 Codex 携带 `store`/`previous_response_id` 破坏多账号路由；Client Token 写入
`auth.json` 的 `OPENAI_API_KEY`（不动系统环境变量，备份/恢复保留原有登录态字段）。
聚合模型已移除：接入抽屉要求用户为 Codex 显式选择一个当前 `responses` 协议下已开放的
规范模型作为 `model`；未传模型时 Node command 按模型 id 字典序取第一个可用模型。
Codex 使用自定义模型、不在内置目录中，必须额外声明模型元数据（上下文窗口、推理档位）：
一键写入会**按所选模型动态生成**单条目 `~/.codex/model-catalog.flowlet.json`——
`context_window` / `max_context_window` 取 `models-cn.json` 的 `limits.contextTokens`，
`input_modalities` 始终包含 `text`、目录含 `image` 时追加，`supported_reasoning_levels` /
`default_reasoning_level` 按 `capabilities.thinking` 给档位（支持推理：`low` / `medium` /
`high` / `xhigh`、默认 `high`；否则 `low` / `medium` / `high`、默认 `medium`），
`supports_reasoning_summaries` 跟随该能力；其余必需字段沿用固定常量；查不到模型时使用保守条目
（`context_window: 128000`、`input_modalities: ["text"]`）并告警。同时写入顶层
`model_catalog_json = "~/.codex/model-catalog.flowlet.json"`；该字段仅在 Codex 启动时
读取一次，补写后需重启 Codex。仓库根目录不再维护 `codex-models.json` 快照，
前端手动配置片段的目录 JSON 必须与上述动态生成规则保持一致。生成文件名带 `flowlet` 前缀，
避免覆盖 DeepSeek（`~/.codex/models.json`）或千问（`~/.codex/model-catalog.local.json`）的
目录文件。模型目录是 Codex 启动时 serde 反序列化的必填字段集合，缺 `shell_type` 等字段会
直接报错（`missing field ...`）；推理档位只使用 `none` / `minimal` / `low` / `medium` /
`high` / `xhigh`，不使用 `max` / `ultra`（后者需 Codex ≥ 0.144）。字段清单见
`docs/config.md` 第 10 节；实现位于 `packages/flowlet-core/src/agent/models-cn.ts`
和 `agent/adapters/codex.ts`，回归见桌面 Agent 生命周期测试。
Codex 的 User-Agent（`codex_cli_rs/`）可区分，归属走 UA 规则（config.json 默认集 +
内置兜底规则），不需要 `x-flowlet-client` 标记头。

Codex 账号观测（订阅用量、套餐、Credits、重置机会、授权/刷新）承载于概览页
渠道账号卡片：Codex 账号由 Node 桌面命令端自动发现与同步，作为伪 `ChannelAccount` 插入
渠道账号列表（不参与路由、不开放编辑、`priority: -1000` 排底），
伪账号行点击打开详情抽屉（`CodexAccountSideSheet`）：凭据只读展示，
支持刷新用量、重新授权与删除。删除（`delete_codex_account`）只移除 Flowlet
保存在托管目录的本机凭据副本与用量快照，不影响 Codex 客户端自身登录状态；
若该账号仍是 Codex 当前登录账号，下一轮同步会按 `~/.codex/auth.json` 重新发现。
观测列表只展示有可观测数据的账号（订阅/用量/Credits/错误）；Flowlet 代理写入的
API Key 登录态（`auth_mode=apiKey`）没有订阅数据，会在前端被过滤，不渲染成空壳账号行。

---

## 9. 日志与捕获

请求日志可能包含敏感信息。

必须注意：

* 请求日志是否脱敏仅由 `log_capture.redact_sensitive_headers` 控制，当前默认关闭，用户可自行开启；
* `redact_sensitive_headers = false` 时，SQLite 原样保存，UI 原样展示并复制 Header、Body 和错误信息，包括 API Key、Authorization、x-api-key、Cookie、Token 等字段；
* `redact_sensitive_headers = true` 时，捕获层在落库前将受支持的敏感 Header 替换为 `[redacted]`，UI 直接展示并复制落库内容，不再二次脱敏；
* 有路由候选时，每条 attempt 的请求日志必须从完成 URL、模型和鉴权改写后的最终上游 Request 捕获，并与同一次第三方调用的响应对应；不得用客户端入站报文代替上游请求报文；
* 因输入模态不支持而在发起第三方请求前被过滤的候选，作为 `input_modality_*_unsupported` 非终态降级节点记录；因模型已开放但未声明支持当前请求协议而被过滤的候选，作为 `protocol_unsupported` 非终态降级节点记录（仅当该模型没有任何匹配候选时展示）；两者都必须保留候选渠道、账号和模型，但不得伪造 HTTP 状态、上游 URL 或上游请求/响应捕获；请求详情以“已跳过”区别于真实失败 attempt；
* 请求和响应 Body 捕获必须明确受配置控制；
* 新增日志字段时，要考虑存储体积；
* 错误应对用户可读，同时保留详细底层日志；
* 不要只 `console.log` 错误；
* 结构化错误应写入请求日志。

无可用候选时应区分：

* `no_available_account`
* `no_available_model`
* `model_not_exposed`
* `model_protocol_unsupported`
* `model_input_modality_unsupported`

---

## 10. 前端开发原则

Flowlet 已完成前端目录正式化：`src/` 是唯一正式前端，使用 React 19、Semi Design、TanStack Query 和 CSS Modules。旧 Mantine 前端与运行时切换机制已经删除。

* 不得重新引入 Mantine 组件、样式或旧前端 Hook；
* 前端依赖方向保持 `pages -> features -> domains -> platform`，`shared` 不导入具体业务领域；
* 优先使用现有组件提供的 props、Flowlet Design Tokens 和共享 UI 组件，再增加同目录 CSS Module；
* 页面或 feature 不得全局覆盖 `.semi-*`，不得依赖不断提高选择器优先级或 `!important` 解决样式冲突；
* 无系统边框窗口的拖动区和窗口控制按钮是全局固定层；`SideSheet` / Drawer 必须使用 `src/shared/ui/overlayLayers.ts` 的共享层级，确保弹层标题、关闭按钮位于窗口标题层之上，不得在业务组件中临时堆叠 `z-index`；
* 提高 `SideSheet` / Modal 层级时必须同步检查 Toast：Semi 静态 Toast 默认层级可能低于自定义弹层，必须保持 `Toast > 二级 Modal > SideSheet > 窗口标题层`，并验证弹层内的成功、警告和错误提示未被遮挡；
* 页面组件不要无限膨胀；
* 复杂状态和动作优先抽成 Hook；
* 后端数据由领域 command 与 TanStack Query 读取，mutation 成功后只失效受影响的 query，不恢复全局 `refreshAll`；
* 页面和组件不得直接拼写 Host command 名称，必须通过 `src/domains` 到 `src/platform/host` 的类型化边界调用；
* 页面负责展示与有限交互；
* 不要在 render 期间触发 Host command；
* React Effect 必须考虑 StrictMode 重复执行；
* 异步操作必须有 loading 和 error 状态；
* 不要吞掉 Promise rejection；
* 不要用 `setTimeout` 掩盖数据一致性问题。

### 前端可读性底线

* 桌面正文默认使用 `14px / 20px`，紧凑表格和列表最低使用 `13px / 18px`，说明文字最低使用 `12px / 16px`；
* `11px` 仅允许用于非关键图表刻度等极少数场景，普通业务文字不得使用 `9px` 或 `10px`；
* 字号、行高和文字颜色优先引用 `src/styles/tokens.css` 中的语义 Token，不得在页面或 feature 中新增可复用视觉值的硬编码；
* 普通文本与实际背景的对比度不得低于 WCAG AA 的 `4.5:1`；不得通过降低文字对比度制造“柔和感”，应优先调整背景、表面层级、辉光和边框；
* 跨页面排版或配色调整必须同步检查浅色、深色主题，以及 `1200×720` 下概览页是否出现页面级滚动条；
* 新增或修改全局文字颜色 Token 时，必须同步更新自动对比度测试。

桌面窗口必须保持无系统边框模式。新壳负责：

* 提供覆盖有效空白区域的可拖动窗口区域；
* 提供可用的最小化、最大化/还原、关闭按钮组；
* 窗口控制按钮不得触发拖动；
* 关闭主窗口时隐藏到托盘，只有“退出 Flowlet”才停止代理并退出进程。

建议拆分：

```text
src/
  ├── app/          # Provider、Router、Shell
  ├── pages/        # 路由页面和页面状态组合
  ├── features/     # 用户动作与业务编排
  ├── domains/      # 领域类型、command、query、mutation
  ├── platform/     # Node HTTP / Electron / Web 运行平台边界
  ├── shared/       # 无业务含义的共享 UI 与工具
  └── styles/       # reset 与 Design Tokens
```

---

## 11. Node/TS 与 Electron 开发原则

* Host command 应保持职责单一；
* command 返回明确的类型化结果或结构化错误；
* 不要在 Node/TS 核心中重复前端页面状态逻辑；
* 代理共享配置必须支持运行时读取最新值；
* 启动、停止操作必须具备并发安全性；
* `start_proxy` 必须幂等；
* `stop_proxy` 在已停止状态下不应导致崩溃；
* 请求路由必须校验账号启用状态和 API Key；
* 不得因为无账号或无模型而阻止代理监听；
* 不得因单次请求失败导致代理进程退出；
* 新增代理行为应补充 Node mock / 契约测试；不得依赖真实密钥或付费上游。

---

## 12. 修改代码前的要求

修改前：

1. 先检查当前分支最新代码；
2. 不要根据旧对话或旧文件结构直接猜测；
3. 找到真实调用链；
4. 确认前端、HTTP command、代理核心、Electron bridge 和存储之间的职责；
5. 评估是否会影响热更新、日志、托盘和便携模式。

涉及代理时重点检查：

* `src/features/proxy-lifecycle/useProxyOverviewLifecycle.ts`
* `src/features/proxy-lifecycle/useProxyAutoStart.ts`
* `src/features/proxy-lifecycle/useProxyActions.ts`
* `src/domains/proxy/commands.ts`
* `src/pages/overview/OverviewPage.tsx`
* `src/platform/host/client.ts`
* `packages/flowlet-core/src/index.ts`
* `packages/flowlet-core/src/web/commands.ts`
* `packages/flowlet-core/src/web/permissions.ts`
* `packages/flowlet-core/src/desktop/commands.ts`
* `packages/flowlet-core/src/proxy/index.ts`
* `packages/flowlet-core/src/proxy/forward.ts`
* `packages/flowlet-core/src/proxy/http.ts`
* `packages/flowlet-core/src/proxy/routing.ts`
* `packages/flowlet-desktop/src/main.ts`

命令走 HTTP；窗口、文件对话框与固定事件订阅走受控 Electron preload bridge。
禁止向渲染进程暴露任意 IPC、任意宿主 channel、Node 文件系统或远程管理凭据。

文件结构可能变化，以当前代码为准。

---

## 13. 修改完成后的要求

完成后必须：

1. 总结修改了哪些文件；
2. 解释关键状态和调用链；
3. 明确说明是否改变现有数据结构；
4. 说明哪些配置支持热更新，哪些需要重启；
5. 运行适用的检查：

   * 前端 typecheck；
   * 前端 build；
   * `npm run node:typecheck`、`npm run desktop:typecheck`；
   * `npm run node:commands`（仅静态注册检查）；
   * 相关 Node tests / `npm run node:e2e` / Electron 冒烟；
6. 不得在未实际运行检查时声称全部通过；
7. 如有失败，列出真实错误和未完成项；
8. 不要为了通过检查删除有效测试或关闭类型检查。

---

## 14. config.json 维护

`config.json` 是 Flowlet 的渠道与运行时配置文件，位于项目根目录。

### 字段文档

完整的字段说明见 **`docs/config.md`**，包含：

- 每个字段的类型、默认值、是否必须；
- 运行时行为（热更新 vs 需重启）；
- 端点解析优先级；
- 新增渠道的完整步骤。

### 新增渠道

新增渠道或扩展渠道协议、余额、模型同步等能力前，**必须先阅读并按
`docs/channel-integration.md` 执行**。该文档以 LongCat、DeepSeek、Kimi 为参照，
覆盖官方能力核实、配置默认值、SQLite 升级迁移、Node command、前端账号流程、
默认路由、品牌图标和回归测试。

不得只修改 `config.json` 或只让渠道出现在前端。必须验证从旧 SQLite 升级后，
渠道协议、账号、开放模型、`/models` 和真实代理候选链均一致。

### 修改 config.json 时必须同步文档

对 `config.json` 的任何字段变更（新增、删除、修改语义或默认值），**必须同步更新 `docs/config.md`**：

1. 字段新增 / 修改 / 删除时，更新 `docs/config.md` 对应章节的字段表和行为说明；
2. 新增渠道时，按 `docs/config.md` 第 8 节的步骤操作；
3. 若运行时行为（热更新 / 需重启）发生变化，同步更新第 7 节；
4. 若配置解析与类型变化，同步更新第 9 节，核对 `packages/flowlet-core/src/config/index.ts` 与 `types.ts`；
5. **默认值同步**：修改 `channels_config.default_exposed_models` 时同步 `model-catalog.json` 的模型身份，
   或说明该预设为何不属于白名单；不得重新引入另一份模型身份表。

### 加载优先级

- Node `config/index.ts` 的 `loadOrCreateConfig` 优先读取外部 `config.json`；
- 缺失时从随包默认文件复制，JSON 解析失败时读取随包默认文件；
- `loadChannelsConfig` 在渠道段缺失时回退默认，并合并外部配置缺失的内置渠道；
- Electron 的实际数据目录由 `packages/flowlet-desktop/src/paths.ts` 解析，不能假定总在 exe 旁；
- Docker 的路径由 `FLOWLET_CONFIG_PATH` 指定，默认数据库同目录。

根 `config.json` 是随包默认源，不是唯一运行时事实源：账号/路由与设置中的持久化覆盖来自 SQLite。
手改文件与管理命令的热更新范围不同，须查 `docs/config.md`，不得沿用旧宿主的热加载假设。

涉及文件：

- `config.json`、`model-catalog.json`、`plugin-registry.json` — 默认配置与受控声明
- `packages/flowlet-core/src/config/index.ts` — 默认加载、渠道解析、路由补齐、运行时快照
- `packages/flowlet-core/src/index.ts` — Host 装配与启动
- `packages/flowlet-core/src/web/config-state.ts`、`web/commands.ts` — 设置覆盖与 Web 命令
- `packages/flowlet-core/src/desktop/maintenance.ts` — 桌面配置读写
- `packages/flowlet-desktop/src/paths.ts` — 数据/随包资源定位
- `scripts/build-desktop-host.mjs`、`scripts/build-desktop-portable.mjs` — 资源与便携打包
- `resources/icons/`、`resources/catalogs/`、`resources/agent-plugins/` — 图标、模型规格目录、受管扩展源码

---

## 15. 当前优先级

当前优先级依次为：

1. 渠道账号可用；
2. 开放模型可用；
3. 本地代理稳定；
4. Agent 接入体验；
5. 请求日志可排查；
6. 用量与成本准确；
7. Agent Session / Trace；
8. 高级路由和调度。

不要为了低优先级能力破坏当前核心链路。

---

## 16. 文档维护清单

项目核心文档各自的职责和更新时机：

| 文档 | 职责 | 何时必须更新 |
|------|------|-------------|
| `AGENTS.md` | AI Agent 协作规范 | 协作流程、优先级、架构原则变化时 |
| `docs/channel-integration.md` | 新增渠道的端到端接入流程和检查清单 | 新增渠道，或渠道接入架构、迁移、同步、路由流程变化时 |
| `docs/config.md` | `config.json` 字段与运行时行为说明 | 任何 `config.json` 字段变更时（见第 14 节） |
| `docs/architecture.md` | 总体架构与核心模型 | 架构分层、核心数据模型变化时 |
| `docs/roadmap.md` | 产品路线图 | 优先级或阶段目标调整时 |
| `docs/custom-scrape-discovery.md` | 自定义渠道资源用量抓取的文件夹发现机制（设计） | 该机制落地实现、schema 变更或抓取/同步接入点变化时 |
| `docs/agent-session-metadata.md` | Web Host 会话标题/项目目录的服务端派生规则与存储契约 | 派生规则、`agent_session_metadata` 表结构或会话聚合口径变化时 |

修改代码前先检查对应文档是否仍然准确；若已过时，一并更新。


### 决策模型协议约束

`decision-model-preview` 和 `decision-model` 的 `kind` 为 `decision`，仅走 `systemone`（`POST /v1/systemone`，
兼容 `/systemone`），复用 OpenAI Base URL 与鉴权。不进入 Chat/Responses/Anthropic 模型池或
Agent 默认模型选择器。Qwen 需要账号级网关地址，custom 需要 OpenAI Base URL；均需用户显式选择。
Qwen 的决策模型可在成功拉取上游列表后按官方目录补入候选；custom 仅接受真实 `/models` 返回。
发布前必须联合验证 HY4、Flash 与决策模型的 UI、目录、候选生成及协议隔离，避免只保留后端差异。
