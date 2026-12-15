# config.md — config.json 完整字段说明

`config.json` 是 Flowlet 的**渠道与运行时配置文件**，位于项目根目录（与 `package.json` 同级）。

Node Host 在启动时读取它，并通过桌面 HTTP command `read_config` / `write_config` 提供底层读写能力；当前正式前端没有通用配置编辑入口。

---

## 1. 文件位置与加载优先级

| 场景 | 实际路径 |
|------|----------|
| Electron 开发 | 默认 `.flowlet-dev-data/desktop/config.json`；`--data-dir` 可覆盖 |
| Electron 便携版 | 有 `portable.tag` 的可写可执行文件目录下 `config.json` |
| Electron 安装版 | 优先可执行文件同级；不可写则降级到平台应用数据目录 |
| Node / Docker | `FLOWLET_CONFIG_PATH`，默认数据库同目录（Docker 为 `/data/config.json`） |
| 前端 demo | 不启动真实 Host，不应作为后端文件读写验证 |

Electron 具体路径以 `packages/flowlet-desktop/src/paths.ts` 为准；Node 环境变量见
[Docker 部署](docker.md)。不要凭旧版 exe 名称或当前工作目录推测用户数据位置。

### 随包资源与加载

1. `config/index.ts` 的 `loadOrCreateConfig` 优先读取外部 JSON；不存在时复制随包默认文件，
   JSON 解析失败时回退随包默认文件（不自动覆盖损坏原文件）。
2. `loadChannelsConfig` 在缺少渠道段时回退默认，并通过 `mergeBuiltinConfig` 补齐外部配置缺失的
   内置渠道/端点/预设。Web 命令与代理必须复用这份合并结果。
3. `scripts/build-desktop-host.mjs` 将根 `config.json` 与运行时资源装配进 `dist-host/runtime`；
   Electron 将其放在随包 `resources/runtime`，首次运行只复制缺失的数据文件。
4. `scripts/build-desktop-portable.mjs` 组装 Electron 便携目录。普通更新保留外部配置，
   不应通过 `--replace-config` 意外覆盖用户设置。

这里的“内置”是随包文件，不是编译进旧宿主二进制的字符串。修改仓库默认文件不会自动覆盖
已有安装的外部文件；SQLite 设置覆盖、账号和路由也不会因此重置。

### 默认值与模型身份

| 位置 | 作用 |
|------|------|
| 根 `config.json` | 随包默认配置源 |
| 根 `model-catalog.json` | 模型白名单、官方归属、别名与目录 provider 映射的单一事实源 |
| `packages/flowlet-core/src/config/index.ts` | 解析、回退、合并和运行时默认值 |
| `resources/catalogs/` | 随包模型规格/价格快照，不扩大白名单 |

前端和 Node 必须使用同一模型身份目录，不得另建白名单/别名表。OpenRouter 等聚合渠道同样要求
用户从真实上游模型列表显式选择；`default_exposed_models` 不代表自动全选。

---

## 2. 顶层结构

```jsonc
{
  "ua_rules": [ ... ],          // UA 客户端识别规则
  "log_capture": { ... },       // 请求日志捕获配置
  "usage_retention": { ... },   // 派生用量数据（余额/资源快照）保留策略
  "bind": { ... },              // 代理监听地址
  "usage_cost": { ... },        // 用量费用展示与固定汇率
  "network": { ... },           // 上游代理等网络配置
  "channels_config": { ... }    // 渠道、价格、模型配置
}
```

| 字段 | 类型 | 必须 | 说明 |
|------|------|------|------|
| `ua_rules` | `UaClientRule[]` | 是 | 基于 User-Agent 子串的客户端身份识别规则 |
| `log_capture` | `object` | 是 | 请求/响应日志的捕获与脱敏配置 |
| `usage_retention` | `object` | 否 | 派生用量数据（`account_balance_snapshots`）的保留策略；缺失时使用默认值 |
| `bind` | `object` | 是 | 本地代理监听的 host/port |
| `usage_cost` | `object` | 否 | 费用统一展示币种与手工维护的固定汇率；仅影响展示，不改写原始费用 |
| `network` | `object` | 否 | Flowlet 自身对外请求的上游代理等网络配置 |
| `channels_config` | `object` | 是 | 渠道模板、价格、默认开放模型 |

### 2.1 `usage_cost` — 费用展示与固定汇率

```jsonc
"usage_cost": {
  "currency_conversion_enabled": false,
  "display_currency": "CNY",
  "usd_to_cny_rate": 7.2,
  "exchange_rate_note": ""
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `currency_conversion_enabled` | `bool` | `false` | 是否在用量汇总中启用统一货币折算 |
| `display_currency` | `"CNY" \| "USD"` | `"CNY"` | 汇总卡片和费用图表的目标展示币种 |
| `usd_to_cny_rate` | 正数 | `7.2` | 手工维护的固定汇率，表示 1 USD 对应多少 CNY |
| `exchange_rate_note` | `string` | `""` | 可选的来源、维护日期或内部对账备注 |

该汇率仅用于 UI 展示折算：原币金额始终保留，不写回 SQLite，不改变 API 公开价，
也不用于推导套餐 Credits、周额度或实际结算金额。设置页保存时只合并顶层
`usage_cost`，不会覆盖渠道、账号、捕获或代理配置。

### 2.2 `network.upstream_proxy` — 上游代理

```jsonc
"network": {
  "upstream_proxy": {
    "enabled": false,          // 是否启用显式上游代理
    "url": ""                  // 代理地址，仅支持 http/https
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `bool` | `false` | 是否启用上游代理；`url` 为空时强制视为 `false` |
| `url` | `string` | `""` | 代理地址，例如 `http://127.0.0.1:7890`。仅支持 `http` / `https`，不支持 socks 代理 |

**行为**：

- 全局开关作用于 Codex 官方用量、Agent 版本检查和远程数据拉取等全局请求。
  Codex CLI 子进程的 OAuth token exchange 通过代理环境变量使用同一配置。
- 渠道账号在高级设置单独选择直连或使用全局代理地址。此选择适用于模型转发、
  模型列表、连接测试和 API 余额查询。代理地址或账号设置保存后，下一次尝试生效。
- 代理失败时可降级到其他候选，同一候选保持所选出口。
- 桌面进程不会继承 shell 里 export 的 `HTTPS_PROXY` 等环境变量，因此需要在
  这里显式配置；未启用时 Flowlet 走直连。
- 配置进程内热更新：设置页保存后立即生效（`set_upstream_proxy_config` 同时
  更新内存全局配置、SQLite `app_meta` 与 `config.json`）。
- **持久化优先级**：设置页保存的值写入 SQLite `app_meta`（键
  `upstream_proxy_config`），重启后**优先**读取它；只有 SQLite 中没有该值时，
  才回退读取 `config.json` 的 `network.upstream_proxy`。因此开发模式下重新构建
  覆盖 `config.json` 不会丢失已保存的代理设置。手改 `config.json` 文件需重启
  应用生效，且仅在未在设置页保存过时生效。
- 校验失败（空 `url` 却开启、非 http/https 协议）会在保存时返回明确错误，
  不会写入文件。

## 3. `ua_rules` — 客户端身份识别

```jsonc
"ua_rules": [
  {
    "id": "opencode",          // 规则唯一标识
    "pattern": "opencode/",    // User-Agent 包含此子串即命中
    "name": "OpenCode",        // 日志/用量中展示的客户端名称
    "enabled": true            // 是否启用
  },
  {
    "id": "codex",
    "pattern": "codex_cli_rs/",
    "name": "Codex",
    "enabled": true
  },
  {
    "id": "codex-desktop",
    "pattern": "Codex Desktop/",
    "name": "Codex Desktop",
    "enabled": true
  },
  {
    "id": "deepseek-harness",
    "pattern": "deepseek-harness/",
    "name": "DeepSeek Harness",
    "enabled": true
  }
]
```

**行为**：

- 代理收到请求后，用 `User-Agent` 逐个匹配 `enabled` 的规则；命中第一条即停止。
- 与鉴权 token 解耦：仅决定日志/用量中的客户端归属，不控制能否请求。
- 不命中任何规则时，客户端标记为"未知"（`client_id = NULL`）。
- 每次请求都从 `config.json` 热读，修改后立即生效，无需重启代理。
- 内置兜底规则：Flowlet 随版本内置少量默认规则（当前为 `codex`、
  `codex-desktop` 与 `deepseek-harness`），加载时按 `id` 去重补入——用户配置中完全缺失该 `id` 时才补充，
  用户显式禁用则尊重用户。因此早于该规则的已有安装无需改 `config.json` 也能正确
  归属；该机制不改写用户文件。

**字段说明**：

| 字段 | 类型 | 必须 | 说明 |
|------|------|------|------|
| `id` | `string` | 是 | 规则唯一标识，在日志中作为 `client_id` |
| `pattern` | `string` | 是 | User-Agent 子串，区分大小写 |
| `name` | `string` | 是 | 展示名称 |
| `enabled` | `bool` | 是 | `false` 时跳过该规则 |

---

## 4. `log_capture` — 请求日志捕获

```jsonc
"log_capture": {
  "capture_req_headers": true,       // 记录请求 Header
  "capture_req_body": true,          // 记录请求 Body
  "capture_res_headers": true,       // 记录响应 Header
  "capture_res_body": true,          // 记录响应 Body
  "max_body_bytes": 1048576,         // 单条 Body 最大字节数（1 MB）
  "redact_sensitive_headers": true, // 额外屏蔽来源页及转发 IP
  "body_retention_days": 7,          // Body 保留天数（-1=永久, 0=不保留, N=保留 N 天后清除）
  "body_max_size_mb": 1024,          // Body 数据体积上限（MB），超出后按比例清理最老的记录（0=不限制）
  "body_prune_ratio": 0.1            // 超出体积上限时，清理最老记录的比例（0.0~1.0）
}
```

**字段说明**：

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `capture_req_headers` | `bool` | `true` | 是否记录请求 Header |
| `capture_req_body` | `bool` | `true` | 是否记录请求 Body |
| `capture_res_headers` | `bool` | `true` | 是否记录响应 Header |
| `capture_res_body` | `bool` | `true` | 是否记录响应 Body |
| `max_body_bytes` | `number` | `1048576` | 单条 Body 截断上限（1 MB） |
| `redact_sensitive_headers` | `bool` | `true` | 鉴权头和 Cookie 始终替换为 `[redacted]`。开启时还会遮盖 `x-forwarded-for`、`x-real-ip`、`forwarded` 和 `referer` |
| `body_retention_days` | `number` | `7` | Body 保留天数：`-1` = 永久保留；`0` = 不保留（落库后立即清除 Body）；`N` = 保留 N 天后自动清除 |
| `body_max_size_mb` | `number` | `1024` | Body 数据体积上限（MB）。超出后按 `body_prune_ratio` 比例清理至少一小时前、已有完整 Token 统计的记录。`0` = 不限制（仅受 `body_retention_days` 控制） |
| `body_prune_ratio` | `number` | `0.1` | 超出 `body_max_size_mb` 时，单次清理最老记录的比例（`0.0`~`1.0`）。例如 `0.1` = 清理最老的 10%（按 `created_at` 升序），将体积压回阈值以下 |

**行为**：

- Node Host 的 A2A 调用正文也读取上述捕获开关、单条上限与保留天数；每侧另限 64 KiB，
  独立计算 A2A 正文容量并按最老调用清理，不套用模型 Token 完整性条件或 `body_prune_ratio`。
  不捕获 A2A 认证头。独立表、总条数限制与清理时机见 [A2A 网关](a2a-gateway.md)。
- 缺失任何字段时使用上述默认值。
- 修改后立即生效（热读），无需重启代理。设置页（桌面与 Web / Docker）保存的捕获配置写入
  SQLite `app_meta` 的 `log_capture_config`，优先级高于 `config.json`；手改文件仅在下一次
  进程启动时读取。定时存储清理也按同一份配置执行。
- Body 在版本化 `.flcap` 压缩帧中以 base64 表示原始字节，文件位于 SQLite 同目录的
  `request-captures/`；SQLite 只保存随机读取所需的相对路径、offset、长度和校验和。
- 新请求的 `req_body_b64` / `res_body_b64` SQLite 列保持 `NULL`；旧数据库中尚未迁移的
  Body 仍可由详情与数据修复链路兼容读取。
- 历史详情读取时屏蔽鉴权头，不回写旧文件。正文和错误仍可能包含敏感数据，分享时请使用「复制脱敏诊断」。
- 清理仅针对输入、输出 Token 均已完成计算的记录，确保未完成计算的记录仍可重解析。
- 桌面 Host 与 Web / Docker Host 都在应用启动 15 分钟后执行第一次清理，之后每 15 分钟执行一次；任务在后台线程运行，并写入任务日志。每轮先把最多 200 条旧 SQLite Body 搬迁到捕获文件，文件引用提交成功后才清空旧列；随后执行过期和超限清理。完成后，已启用增量回收的数据库最多向文件系统归还 64 MB 空闲页，避免长时间锁库。
- 过期清理与体积上限清理都会记录请求、响应 Body 各自的清理时间与原因，详情页可区分“未捕获”“数据过期被清理”和“因空间上限被清理”。
- 体积上限是软限制：只清理至少一小时前的 Body，最近一小时的数据始终保留；若近期数据本身超过上限，则允许暂时超限，优先保证最新请求可排查。
- 文件 Body 清理通过重写仍有有效记录的 segment 完成：SQLite 引用事务提交后才删除旧
  segment，不能只标记“已清理”而在文件中留下原文。旧 SQLite Body 被清除后仍会先把
  对应页放入 freelist；新建数据库默认使用 `auto_vacuum = INCREMENTAL`，旧数据库需要在
  设置页执行一次“优化存储”，完整压缩并切换到增量模式。完整优化期间前端会暂停代理，
  完成或失败后恢复原运行状态；后续定时任务只做每轮最多 64 MB 的增量回收。

---

## 4.1 `usage_retention` — 派生用量数据保留策略

```jsonc
"usage_retention": {
  "balance_snapshot_retention_days": 30,   // 余额/资源快照保留天数（-1=永久, 0=不保留历史, N=N 天）
  "balance_snapshot_max_per_account": 200  // 每个账号最多保留条数（0=不限制）
}
```

**字段说明**：

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `balance_snapshot_retention_days` | `number` | `30` | `account_balance_snapshots` 的保留天数：`-1` = 永久保留；`0` = 删除全部既有快照（之后新写入的保留）；`N` = 只保留最近 N 天 |
| `balance_snapshot_max_per_account` | `number` | `200` | 每个账号最多保留的快照条数（按插入顺序保留最新）。`0` = 不限制 |

**行为**：

- 缺失整个 `usage_retention` 段或其中任一字段时使用上述默认值，旧配置可继续启动。
- 修改后在下一次定时清理时生效（热读 `config.json`），无需重启。
- 与 `log_capture` 的 Body 清理共用同一个定时任务（启动后 15 分钟第一次，之后每
  15 分钟一次，任务类型仍是 `body-cleanup`），在任务日志里显示为「存储清理」；桌面 Host
  与 Web / Docker Host 均运行该任务。
- 为什么需要它：`account_balance_snapshots` 是**派生**数据——界面只读每个账号最近
  若干条（`LIMIT 10`），历史行仅用于事后排查；而渠道资源自动同步每 5 分钟就会为每个
  账号插入一行，且每行都带完整 `raw_scraped_json`。2026-09-19 事故现场的
  `flowlet.sqlite` 中该表共 43,634 行、约 500 MB，占 951 MB 数据库的一半以上，其中
  单个账号独占 470 MB。仅靠 `VACUUM` 无法解决，必须先有保留策略。
- 天数按 `julianday(created_at)` 判断，兼容历史行同时存在的 `...Z` 与 `...+00:00`
  两种时间戳格式；解析失败的行不会被删除。
- 条数上限用窗口函数按 `account_id` 分区、按插入顺序（`rowid`）保留最新 N 条，用于
  约束「同步频率高但时间跨度短」的场景。

---

## 5. `bind` — 代理监听地址

```jsonc
"bind": {
  "host": "127.0.0.1",  // 监听地址；"0.0.0.0" 表示允许局域网
  "port": 18640         // 监听端口
}
```

**字段说明**：

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `host` | `string` | `"127.0.0.1"` | 监听地址。`"0.0.0.0"` 表示允许局域网访问 |
| `port` | `number` | `18640` | 监听端口。`0` 会被归一化为 `18640` |

**行为**：

- 优先从 `config.json` 顶层 `bind` 读取；缺失时回退到 SQLite `app_meta` 中的旧配置。
- `host = "0.0.0.0"` 时，`normalized()` 会设置 `allow_lan = true`。
- **修改 host/port 后需要重启代理**才能生效（不属于热更新字段）。

---

## 6. `channels_config` — 渠道配置

```jsonc
"channels_config": {
  "channels": [ ... ],                  // 渠道模板列表
  "model_prices": [ ... ],              // 模型价格预设
  "default_exposed_models": { ... }     // 各渠道默认提供的模型
}
```

### 6.1 `channels` — 渠道模板

每个元素定义一个上游渠道（如 LongCat、DeepSeek、Kimi、Qwen、Z.AI、OpenRouter）。

```jsonc
{
  "id": "longcat",                         // 渠道唯一标识（与 vendor 通常一致）
  "name": "LongCat",                       // 展示名称
  "vendor": "longcat",                     // 厂商标识
  "platform_url": "https://...",           // 渠道控制台跳转地址（可选）
  "supported_protocols": ["openai", "anthropic"],
  "openai_base_url": "https://api.longcat.chat/openai",
  "anthropic_base_url": "https://api.longcat.chat/anthropic",
  "openai_auth": "bearer",                 // "bearer" 或 "x_api_key"
  "anthropic_auth": "bearer",
  "default_model": "LongCat-2.0",          // 该渠道默认使用的模型
  "small_model": null,                     // 小模型（可选）
  "supports_model_list": true,             // 是否支持拉取模型列表
  "supports_model_detail": true,           // 是否支持查询模型详情
  "supports_price_sync": false,            // 是否支持同步价格
  "supports_balance_query": false,         // 是否支持查询余额
  "supports_quota_query": false,           // 是否支持查询额度
  "supports_usage_query": false,           // 是否支持查询用量
  "supports_scrape_balance": true,         // 是否支持控制台抓取套餐余量
  "supports_files_api": false,             // 是否支持 Anthropic Files API（文件上传/列表/检索/删除）
  "endpoints": {                           // 端点 URL 覆盖（可选）
    "models": "https://api.longcat.chat/openai/v1/models",
    "model_detail": "https://api.longcat.chat/openai/v1/models/{id}"
  },
  "scrape": {                              // 控制台抓取配置(可选)
    "hybrid": {                            // 模式 key(longcat: hybrid; qwen: token_plan / freetier)
      "console_url": "https://longcat.chat/platform/usage?tab=token",
      "console_url_secondary": "https://longcat.chat/platform/usage?tab=api",
      "console_url_tertiary": "https://longcat.chat/platform/fuel_pack",
      "interceptor_js": "...",             // document-start 注入的响应拦截器 JS(IIFE)
      "extractor_js": "function extract(bundle){ ... }", // 解析器 JS(函数声明)
      "aggregate": true,                   // 是否需聚合多份响应后再调 extractor
      "required_slots": ["token_packs_summary", "api_usage_summary", "token_packs_list"]
    }
  }
}
```

**字段说明**：

| 字段 | 类型 | 必须 | 默认值 | 说明 |
|------|------|------|--------|------|
| `id` | `string` | 是 | — | 渠道唯一标识，在账号/路由/价格中引用 |
| `name` | `string` | 是 | — | 前端展示名称 |
| `vendor` | `string` | 是 | — | 厂商标识，用于内部匹配 |
| `platform_url` | `string?` | 否 | `null` | 渠道控制台跳转地址，前端"获取 API Key"按钮链接 |
| `supported_protocols` | `string[]` | 否 | `[]` | 支持的协议，可选 `"openai"` / `"anthropic"` / `"responses"`（仅无状态透传）/ `"systemone"` / `"images"`（OpenAI Images API） |
| `openai_base_url` | `string` | 否 | `""` | OpenAI 协议的上游 Base URL |
| `anthropic_base_url` | `string` | 否 | `""` | Anthropic 协议的上游 Base URL |
| `openai_auth` | `string` | 否 | `"bearer"` | OpenAI 协议鉴权方式：`"bearer"` 或 `"x_api_key"` |
| `anthropic_auth` | `string` | 否 | `"bearer"` | Anthropic 协议鉴权方式：`"bearer"` 或 `"x_api_key"` |
| `default_model` | `string` | 否 | `""` | 该渠道默认使用的上游模型名 |
| `small_model` | `string?` | 否 | `null` | 小模型名，用于轻量任务 |
| `supports_model_list` | `bool` | 否 | `false` | 是否支持从上游拉取模型列表 |
| `supports_model_detail` | `bool` | 否 | `false` | 是否支持查询单个模型详情 |
| `supports_price_sync` | `bool` | 否 | `false` | 是否支持从上游同步价格 |
| `supports_balance_query` | `bool` | 否 | `false` | 是否支持查询账户余额 |
| `supports_quota_query` | `bool` | 否 | `false` | 是否支持查询额度 |
| `supports_usage_query` | `bool` | 否 | `false` | 是否支持查询用量 |
| `supports_scrape_balance` | `bool` | 否 | `false` | 是否支持通过后台 webview 登录控制台并拦截 API 抓取套餐余量 |
| `supports_files_api` | `bool` | 否 | `false` | 是否支持 Anthropic Files API（`<anthropic_base_url>/v1/files` 的上传/列表/检索/删除）。开启后这些无 `model` 字段的请求按渠道绑定到单一账号转发；当前只有 DeepSeek 声明 |
| `endpoints` | `object` | 否 | `{}` | 端点 URL 覆盖，key 如 `"models"` / `"model_detail"` / `"balance"`；OpenRouter 额外使用 `"credits"` |
| `scrape` | `object` | 否 | `{}` | 按模式声明控制台 URL（含可选第二/第三阶段）、`interceptor_js`、`extractor_js`、`aggregate` 与 `required_slots`。Electron CDP 按业务槽位分类、校验与多批合并，不能拿 HTML/埋点当成功；实现见 `packages/flowlet-core/src/scrape/slot-engine.ts`、`desktop/scrape.ts` 与 `packages/flowlet-desktop/src/scrape.ts`。原始响应只存本机 `raw_scraped_json`，资源摘要由 `agent/resources.ts` 去敏生成。 |

Qwen Token Plan 必须兼容 `five_hour` / `weekly` / `monthly` 额度窗口与数值型 `per*Percentage`；主额度按最长有效周期展示，不把缺失窗口渲染为空占位。`reset-card/list` 为可选槽位，失败不阻断订阅同步。Qwen 免费额度 `DescribeFqInstance` 可能分批返回，应按 `Template.Code` 去重合并；LongCat 活跃/历史资源包按资源 ID 合并，不能遗漏已过期或已用尽项。页面自行生成 Cookie、签名与会话凭据，Flowlet 不伪造；控制台登录失效必须提示人工处理。

Qwen API 按量付费的 `freetier` 数据与 Token Plan 的 `token_plan` 数据都有**等价的 HTTP 通道**（`packages/flowlet-core/src/web/qwen-platform.ts`）：账号完成千问平台 device-flow 登录后（登录按平台账号共享，一个账号登录可复用到同渠道其它账号），Flowlet 在一次同步中同时调用 `BssOpenAPI-V3`（按量付费）与 cs-data（Token Plan），生成与本表 `freetier` / `token_plan` 槽位同构并合并的 slot bundle（未订阅时跳过 `token_plan` 槽位，不视为失败）。该路径优先执行，未登录或失败时才回退到本节描述的 WebView 抓取；因此这两个 scrape mode 的槽位定义仍是前端解析口径的事实来源。详见 `docs/channel-integration.md`。

页面脚本仅使用可选的 `window.__FLOWLET_SCRAPE__?.invoke?.(...)` 受控抓取回调（若宿主提供），
不得依赖旧宿主全局对象、任意 IPC 或 Node API；真实响应捕获由 Electron CDP + 有界 stash 完成。

**`interceptor_js` 的页面暂存（`window.__flowlet_scrape_stash`）必须带上限**：

拦截器把命中的响应体暂存到页面全局数组，供 Electron 抓取循环周期性取走（`packages/flowlet-desktop/src/scrape.ts`）。该数组是 append-only 的，只在 probe 抓取循环运行期间被 drain；窗口被遗留在
后台时控制台页面会持续写入，renderer 内存无界增长（2026-09-19 事故中进程 RSS 峰值
3.8 G 的最可疑来源）。

因此内置注入脚本统一通过 `window.__flowlet_scrape_push(obj)` 写入，该 helper 在超过
8 条时丢弃最旧条目（`splice(0, s.length - 8)`）。**新增或修改任何 `interceptor_js`
都必须走这个 helper，不得再直接对 stash 调用 `.push()`**；相关回归必须校验内置配置的暂存上限。上限值写在脚本内的
`var M=8`，需要调整时同步修改该常量与本文档。

内置 `custom` 模板用于中转站等完全自定义账号。渠道级 Base URL 保持为空，
真实地址保存在账号的 `base_url_override` / `anthropic_base_url_override`；至少填写
一个协议地址，Flowlet 只为实际填写地址的协议生成路由。OpenAI-compatible 使用
Bearer，Anthropic-compatible 使用 `x-api-key`。模型只能从标准 OpenAI `/models`
拉取，并统一受全局白名单约束；不提供手工添加、余额、额度、价格或控制台抓取能力。

`openai-api`（ChatGPT API）是使用 OpenAI 项目 API Key 的官方渠道，vendor 为
`openai`，OpenAI Base URL 为 `https://api.openai.com/v1`，支持 `openai`、
`responses`（仅无状态透传）与 `images`。模型列表为 `GET /v1/models`，
Bearer 鉴权；账号级 Base URL 覆盖同时用于测试连接、模型同步和代理。
默认主模型 `gpt-6.1-sol`，小模型 `gpt-6-luna`；模型白名单还包括
`gpt-6.3-astra`、`gpt-6.2-sol`、`gpt-6.2-astra`、`gpt-6.1-terra`、`gpt-6-astra`、`gpt-6-sol`。仍须拉取模型列表并显式勾选，
只为列表实际返回的选中模型生成直连路由；同一规范模型的多账号/多变体形成候选池，
按请求协议与渠道声明匹配，不再要求渠道同时支持 OpenAI 和 Anthropic，
Anthropic 请求不会落到 ChatGPT API。

GPT-Image-2.6 Sunburst（`gpt-image-2.6-sunburst`）和 Flare（`gpt-image-2.6-flare`）
支持 `POST /v1/images/generations`（JSON）和 `POST /v1/images/edits`（JSON 或 multipart）。
在账号编辑器拉取模型列表并勾选后，使用 Flowlet 的 OpenAI Base URL 与 Client Token 调用。
请求需显式携带 `model`。这两个模型走独立的 `images` 路由，可通过 `GET /v1/models` 发现，
复用上游 OpenAI Base URL 和鉴权。自定义渠道也可使用这两个模型，需填写 OpenAI Base URL，
且上游需实际提供对应的 Images API。OpenAI 组织可能需要先完成
[API 组织验证](https://developers.openai.com/api/docs/guides/image-generation)。

Friday 作为自定义渠道账号接入时，其 `/models` 实际返回的
`gpt-image-2.5-sunburst` 和 `gpt-image-2.5-flare` 也可勾选开放，分别保留自己的规范 ID。
规格、图片能力与 USD 基准价读取本地 `models-dev.json` 的 `openai` provider，
沿用 `openai-api` 价格命名空间；超过 272K 输入的价格分层由目录数据决定。

该渠道与 `chatgpt` Codex 订阅观测伪账号独立，不读取 OAuth 凭据。领取订阅赠送 API
额度后，使用绑定组织的项目 Key；可手动维护余额，也可在已保存的官方账号中单独配置 Admin API Key 查询组织消费、估算余额。已启用的官方账号随 Host 余额任务每 5 分钟更新，沿用保存的起算日和期初余额。估算不改变官方余额能力标志，实际额度以账号编辑器链接的官方账单页为准。
账号高级设置可选择直连或使用全局代理地址。新账号默认直连。升级时，已通过全局代理转发模型的账号迁移为使用代理，其他账号迁移为直连。显式选择代理时，模型转发、模型拉取、
连接测试和 API 余额查询共用此设置，不受旧账号的全局开关影响。

实际选中显式代理的模型请求的连接重试只允许在能确认尚未发送业务请求的建连失败阶段发生；具体判定与预算见
`packages/flowlet-core/src/proxy/upstream.ts`。不得将旧 HTTP 客户端的错误分类当作 Node 证据。
上游 HTTP 状态、发送请求后的断连、响应读取失败及 SSE 中断均不触发重连。
ChatGPT API 的最终网络错误日志及重连告警记录底层原因链，用于区分连接、隧道与 TLS
故障；旧日志只有通用错误文本，不能据此倒推出某次故障的具体网络根因。

官方权益说明：https://developers.openai.com/api/docs/guides/chatgpt-api-credits 。
其中明确排除通过 API Key 使用 Codex，Flowlet 不承诺这类用量可抵扣赠送额度。
ChatGPT API 不使用浏览器采集余额；赠送额度和到期时间请在官方账单页查看。

工具调用优先使用 Responses；GPT-6.1 Sol / Terra 的 Chat Completions 不支持工具调用，
GPT-6 Sol / Luna 仅在 `reasoning_effort=none` 时支持。Flowlet 不改写这些字段。

升级无需表结构迁移：旧外部配置由 `merge_builtin_config` 补齐新渠道及默认模型，
SQLite 由 `ensure_missing_presets` 追加、`sync_preset_maintained_config` 同步协议与地址，
保留已有账号、凭据与路由开关/优先级。新版本首次需重启应用加载内置贡献；
之后保存账号与路由按现有运行时配置刷新机制生效，无需重启代理。

`openrouter` 是聚合渠道：OpenAI-compatible 端点为 `https://openrouter.ai/api/v1`，
Anthropic 兼容端点（Anthropic Skin）为 `https://openrouter.ai/api`，均使用 Bearer
鉴权；**Responses 协议**（`"responses"`）从 OpenAI Base URL 派生为
`https://openrouter.ai/api/v1/responses`，官方仅支持**无状态**透传（`store: true`
或 `previous_response_id` 非空会返回 400），与 Flowlet 的 responses 语义一致。
**资源查询**（`supports_balance_query=true`）根据账号凭证分两级处理：未配置
`channel_accounts.management_key` 时走 `GET /api/v1/key`（`endpoints.balance`），以
普通模型调用 API Key 查询该 Key 的 `limit_remaining`；未设置消费限额时返回 null，
前端展示“未设置 Key 限额”，不再误报“尚未同步”。配置 Management Key 后改走
`GET /api/v1/credits`（`endpoints.credits`），使用 `total_credits - total_usage` 展示真实
账户 Credits 余额。Management Key 只用于 Credits 查询，不参与模型请求、连接测试或
路由鉴权；保存后立即生效并触发同步，无需重启代理。账号工作区启用时，该字段与 API
Key 一样包含在端到端加密的账号目录中。
模型列表走标准 OpenAI `/models`（`/api/v1/models`，模板已用 `endpoints.models`
显式覆盖）。OpenRouter `/models` 返回的模型 ID 带 `vendor/` 命名空间前缀（如
`deepseek/deepseek-v4-flash`）：白名单判断和规范模型映射会先剥离该前缀（Node
`canonicalKey` / 前端 `canonicalModelKey`），路由 `upstream_model` 仍保留
上游原始 ID 用于转发。由于 OpenRouter `/models` 返回全部主流模型，其账号天然
**可以**勾选开放任意 Flowlet 白名单模型——未来白名单新增模型时，只要 `/models`
返回即可由用户勾选开放；开放哪些模型由用户在账号编辑器中显式勾选，不默认全勾选
（`default_exposed_models.openrouter` 只登记 OpenRouter 独占模型的目录归属）。同步时还会
保存 `/models` 返回的原始 `pricing`：账号编辑器仅在输入、输出及响应中所有已声明计费项
都明确为 0 时标记“免费”，并按“免费且支持 → 付费且支持 → 免费但不支持 → 付费或价格未知
且不支持”排序；价格缺失或无法解析时不推测为免费。

**入站模型名归一**：代理匹配路由前，会先用 `model-catalog.json` 把客户端请求体里的
`model` 归一到规范模型 ID（Node `catalog/index.ts` 的 `routingModelId`，复用 `find` 的
别名 + `vendor/` 前缀 + 大小写查表，未登记的名字原样透传）。因此客户端可以直接用厂商
官方 API 名或别名请求：`deepseek-flash` → `deepseek-v4.1-flash`（DSH 原生 DeepSeek
Provider 固定发这个官方名），`deepseek-v4-flash-0731` → `deepseek-v4-flash`。
归一后命中该规范模型已启用的路由，`/models` 仍只暴露规范模型 ID；目录里未登记的名字
（包括历史 `auto` 等旧名称）保持原样、按严格匹配处理，不存在聚合别名。历史聚合名
`flowlet-pro` / `flowlet-flash` 不会命中任何路由，按未开放模型返回 `model_not_exposed`。
日期快照变体与规范名共享同一候选池，客户端指定具体变体不保证由该变体自身的上游资源承载。请求日志里
`public_model` 保留客户端原始名，`virtual_model` 记录归一后的规范 ID。

**Responses 协议端点解析**：

`responses` 不引入独立的 Base URL / 鉴权字段，统一从 OpenAI 配置派生：

- 上游 URL = `{openai_base_url}` + 入站路径（沿用 `/v1` 去重规则）：
  LongCat → `https://api.longcat.chat/openai/v1/responses`；
  Qwen → `https://dashscope.aliyuncs.com/compatible-mode/v1/responses`；
  DeepSeek → `https://api.deepseek.com/v1/responses`（裸根入口
  `/responses` 则拼出官方规范端点 `https://api.deepseek.com/responses`）；
  OpenRouter → `https://openrouter.ai/api/v1/responses`（官方仅无状态透传，
  `store: true` / `previous_response_id` 非空会返回 400，与 Flowlet 语义一致）。
- 鉴权复用 `openai_auth`；账号级覆盖复用 `base_url_override`。
- 自定义渠道只有在填写了 OpenAI Base URL 时才生成 responses 路由。
- 仅无状态透传 `POST /v1/responses`：存储响应管理接口
  （`GET`/`DELETE /v1/responses/{id}`、`input_items`）返回 405；
  `previous_response_id` / `store` 的多账号粘性不保证。
- `/v1/models` 仍按 OpenAI 协议口径返回，不存在 responses 专属模型列表。

**端点解析优先级**：

1. `endpoints[key]` 显式覆盖（优先）
2. 基于 `openai_base_url` 拼接（如 `{base}/v1/models`）
3. 返回空字符串

**行为**：

- 启动时从 `config.json` 解析；缺失的渠道模板会追加到 SQLite `channel_presets` 表。
- 已有渠道模板的 `name`、`supported_protocols`、`openai_base_url`、`anthropic_base_url`、`openai_auth`、`anthropic_auth` 会在启动时从有效配置同步，确保渠道更名、新增协议和端点修正能迁移到已有安装。
- 后续通过 `list_channel_presets` command 供前端使用。
- 同步渠道模板**不会**修改已创建账号的覆盖地址，也不会新增、删除或改变现有路由的启用状态。
- Qwen（`id = "qwen"`）是双资源模式渠道：渠道级端点是**按量付费 API** 端点
  （通用 `sk-` 前缀 Key，`resource_mode = "pay_as_you_go"`，默认）；Token Plan 订阅账号
  （`sk-sp-` 前缀 Key，`resource_mode = "token_plan"`）通过账号级 `base_url_override` /
  `anthropic_base_url_override` 指向 `https://token-plan.cn-beijing.maas.aliyuncs.com`
  下的专属端点，由账号编辑器在选择 Token Plan 模式时自动写入。两种资源模式都由
  官方控制台抓取固定自动同步（见第 8 节 `scrape`）：Token Plan 抓套餐订阅端点；
  API 按量付费账号抓福利页 `/home/benefits` 的免费额度实例与账单余额，存量账号
  启动时统一迁移为 `resource_sync_mode = "auto"`。
- Z.AI（`id = "zhipu"`）只有一种资源模式：**API 按量付费**
  （`resource_mode = "pay_as_you_go"`）。账号由官方控制台抓取固定自动同步
  （scrape 模式 `paygo`，控制台 `/finance-center/resource-package/package-mgmt?tab=my`），
  单页面同时拦截两个业务接口：`tokenAccounts/list/my`（槽位 `token_packs_list`，
  资源包/额度包列表，extractor 归一化为 `token_packs` 数组并汇总生效中按 tokens
  计费的包到 `token_total` / `token_used` / `token_remaining` / `token_expire_at`）与
  `account/query-customer-account-report`（槽位 `account_report`，钱包报告的
  `availableBalance` → 快照 `balance`）。历史账号（含 `resource_mode` 为 NULL）启动时
  统一迁移为 `resource_sync_mode = "auto"`。

### 6.2 `model_prices` — 模型价格预设

```jsonc
{
  "channel_id": "longcat",          // 关联渠道 id
  "upstream_model": "LongCat-2.0",  // 上游模型名
  "input_uncached_price": 2.0,      // 输入价格（未缓存，每 unit）
  "input_cached_price": 0.04,       // 输入价格（已缓存，每 unit）
  "input_cache_write_price": null,  // 可选：缓存写入价格（每 unit）
  "output_price": 8.0,              // 输出价格（每 unit）
  "currency": "CNY",                // 货币单位
  "unit": "1M tokens",              // 计价单位
  "source_url": null,                // 可选：价格来源
  "price_version": null              // 可选：价格版本或核验日期
}
```

**字段说明**：

| 字段 | 类型 | 必须 | 默认值 | 说明 |
|------|------|------|--------|------|
| `channel_id` | `string` | 是 | — | 关联的渠道 id |
| `upstream_model` | `string` | 是 | — | 上游模型名 |
| `input_uncached_price` | `number` | 否 | `0` | 未缓存输入 token 单价 |
| `input_cached_price` | `number` | 否 | `0` | 已缓存输入 token 单价 |
| `input_cache_write_price` | `number \| null` | 否 | `null` | 缓存写入 token 单价；缺失时回退到未缓存输入单价 |
| `output_price` | `number` | 否 | `0` | 输出 token 单价 |
| `tiers` | `array` | 否 | `[]` | 按输入长度分级计价；非空时按请求总输入 Token 选档 |
| `tiers[].up_to_input_tokens` | `number \| null` | 否 | `null` | 该档总输入 Token 闭区间上限；`null` 为无上限兜底档 |
| `tiers[].input_uncached_price` / `input_cached_price` / `input_cache_write_price` / `output_price` | 同上 | 否 | 同上 | 该档内的单价，语义同扁平字段 |
| `currency` | `string` | 否 | `"USD"` | 货币单位 |
| `unit` | `string` | 否 | `"1M tokens"` | 计价单位 |
| `source_url` | `string \| null` | 否 | `null` | 价格来源页面，用于解释预估依据 |
| `price_version` | `string \| null` | 否 | `null` | 价格版本或最近核验日期 |

**行为**：

- 运行时价格表以两份本地模型目录为主装配：`models-cn.json`（国内厂商官方价，CNY）与
  `models-dev.json`（models.dev 国际官方价，USD），两者随安装包内置到 exe 旁，并由后台任务
  每小时自动同步更新；`config.json` 的 `model_prices` 仅补充目录未覆盖的
  `(channel_id, upstream_model)`（例如自定义渠道的显式价格），与目录冲突时以目录为准。
- 价格表在应用启动时与每次目录同步成功后重建（重建时会重新读取 `config.json`，
  因此 config 价格改动最迟在下一次目录同步后生效，也可通过重启立即生效）；
  SQLite 不保存 `model_prices` 表。
- `models-cn` 目录中的 `effectiveFrom` / `effectiveTo` 与 `dailyTimeRange` 会保留在
  运行时价格表中：费用按请求原始发生时间及声明的 IANA 时区选择价格，生效边界采用
  `[effectiveFrom, effectiveTo)` 和每日 `[start, end)`；区间可声明可选 `days`
  （models-cn 规范小写值 `mon`–`sun`，大小写不敏感，缺失表示每天均适用），用于表达
  「高峰仅周一至周五、周末全天空闲」等按星期区分的分时价格。目录同步后立即热更新，
  跨峰谷时段无需重启。升级到支持分时价格的版本时会一次性按请求时间重算历史预估费用。
- 用于离线成本估算（`estimated_cost`），不进入主请求链路。
- `channel_id = "openai-api"` 是标准 OpenAI API 公开价格的保留命名空间，用于 ChatGPT API 渠道计价和计算 Codex 原生会话的 API 等价价值；数据来自 `models-dev.json` 的 `openai` provider，结果保留价格表原币种，不做汇率转换。
- 不生成或使用 `codex-native`、套餐 credits 等派生价格；旧配置中残留的 `channel_id = "codex-native"` 会被运行时价格表忽略。Codex 套餐周额度没有公开的绝对 credits 容量，Flowlet 不作换算。
- Codex 原生预估只在会话能够确定唯一模型且对应价格表存在精确模型匹配时生成；无法确认模型或无公开价格的模型保持未计价，不做推测。API 等价价值采用标准基础 API 价格，不叠加无法从原生记录可靠确认的长上下文、Priority processing 或 Fast mode 等乘数。

### 6.3 `default_exposed_models` — 默认开放模型

```jsonc
"default_exposed_models": {
  "openai-api": ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna"],
  "longcat": ["LongCat-2.0", "LongCat-2.5"],
  "deepseek": ["deepseek-v4-flash", "deepseek-v4.1-flash", "deepseek-v4-flash-vision-exp", "deepseek-v4-pro"],
  "kimi": ["kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code"],
  "qwen": ["qwen4-max", "qwen3.8-max", "qwen3.8-flash", "qwen3.7-max", "qwen3.7-plus", "qwen3.7-flash", "qwen3.6-plus", "qwen3.6-flash"],
  "zhipu": ["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.2", "glm-4.7", "glm-4.5-air"],
  "hunyuan": ["hy4", "hy4-flash"],
  "openrouter": [
    "ox-alpha", "nemotron-3.5-lightning", "nemotron-3-super-120b-a12b", "nemotron-3-ultra-550b-a55b",
    "nemotron-3.5-super-vl", "particle-1", "flint-v1.1", "gemma-4-26b-a4b-it"
  ]
}
```

**结构**：`Record<channel_id, upstream_model[]>`。

`doubao-seed-2.1-lite` 和 `glm-5.4` 都可通过实际返回相应模型的渠道账号勾选开放。
火山方舟的 `doubao-seed-2-1-lite-260915` 与 Friday 返回的 `doubao-seed-2.1-lite`
归一到同一模型身份，候选仍使用各自的原始上游 ID。GLM-5.4 在 Z.AI 的可用性取决于账号套餐。
模型来源见 [火山方舟模型列表](https://docs.volcengine.com/docs/ark/model-list?lang=zh) 和
[Z.AI GLM-5.4 文档](https://docs.bigmodel.cn/cn/guide/models/glm-5.4)。

LongCat 同时登记 `LongCat-2.0` 与 `LongCat-2.5`，两者是独立模型身份；2.5 不作为
2.0 或 Preview 的别名。API 模型名见 [LongCat 官方文档](https://longcat.chat/platform/docs/)。
模型规格、输入模态与基准价格继续由 models-cn 目录提供（打包前通过
`scripts/fetch-models-cn.mjs` 刷新），不复制旧模型的参数或价格。

`hy4-flash`、`qwen4-max`、`kimi-k3.1-pro` 均为独立规范模型，不作为旧型号的别名。
官方归属分别为腾讯混元、千问、Kimi；支持目录登记不替代账号的 `/models` 同步与用户勾选。
规格与价格继续读取 models-cn，目录缺失时不复制旧型号数据。发布参考：
[腾讯 Hy4 flash](https://www.tencent.com/tencent-launches-hy4-flash-to-power-high-speed-cost-efficient-ai-deployment-for-everyday-workflows/)、
[千问 Qwen4-Max](https://help.aliyun.com/en/model-studio/qwen4-max)、
[Moonshot Kimi-K3.1-Pro](https://huggingface.co/moonshotai/Kimi-K3.1-Pro)。

`gpt-6.3-astra`、`gpt-6.2-sol`、`gpt-6.2-astra` 各有独立的规范模型 ID。
官方归属为 OpenAI，规格、图片/PDF 能力与 USD 基准价继续读取本地 `models-dev.json`
的 `openai` provider；目录缺失时不沿用其他型号的数据。6.2 发布参考：
[GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)、
[GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra)。

**行为**：

- 该字段是各渠道「默认提供哪些模型」的描述性列表，**不再直接作为开放模型的白名单**。
  真正的白名单来自仓库根目录 `model-catalog.json`；Node `supportedModels()` 与前端
  `FLOWLET_SUPPORTED_MODELS` 均读取该目录，不需要双写同步。
- 白名单**不按渠道区分**：任意渠道账号只要底层 `/models` 返回了其中的模型，就可勾选开放。
  例如千问套餐端点也会返回 `deepseek-v4-pro`，该模型在全局白名单内，故可勾选。
  OpenRouter 返回的 `stealth/ox-alpha` 会规范化为对外模型 `ox-alpha`。目录中显式登记的免费变体
  （例如 `nvidia/nemotron-3.5-super-vl:free`、`particle-ai/particle-1:free`、
  `recursive/flint-v1.1:free`、`google/gemma-4-26b-a4b-it:free`）也会归一到对应的规范模型 ID。
  路由始终保留完整上游 ID；`default_exposed_models.openrouter` 只登记这些 OpenRouter 资源的
  目录归属，账号仍需用户显式勾选。
- 一个账号开放哪些模型由**用户显式选择**：在账号编辑器里手动「拉取模型列表」
  （底层 `/models`，Node command `fetch_channel_models`），编辑器展示全量上游模型、
  白名单之外的模型展示但禁用勾选，用户勾选后将上游返回的原始模型 ID 保存到
  `channel_accounts.exposed_models`；同一规范模型映射到多个独立上游资源时可分别勾选。
- 实际为账号自动生成的直连路由 = 全局白名单 **∩ 最近一次 `/models` 返回的
  `synced_models` ∩ 用户勾选的上游原始 ID `exposed_models`**。白名单按规范模型判断，
  路由 `virtual_model_id` 使用规范 ID，`upstream_model` 保留原始 ID；同一规范模型的
  多个上游 ID 分别生成 Route Candidate，对外 `/models` 仍只暴露一个规范模型。
  - 白名单之外的模型**绝不生成路由**（即使上游 `/models` 返回了、用户也看得到，仍不可勾选）。
  - `exposed_models` 为 `NULL`（尚未用新流程配置）的账号**保持路由现状不动**（老账号升级不受影响）；
    为空数组的账号**不开放任何模型**；旧版本只保存规范 ID 的别名选择在规范 ID 未
    精确返回时，兼容回退到同规范模型的首个上游 ID。
- `channel_accounts.synced_models` / `models_synced_at` 保存最近一次 `/models` 结果，
  既作为编辑器候选池缓存，也作为已配置账号生成路由时的来源校验；未在
  `synced_models` 中的模型不会生成或保留路由。
- 保存账号时 Node Host 在同一 SQLite 事务中写入账号并按 `exposed_models` 对账路由：删除取消勾选模型关联的直连路由、补齐新勾选模型的直连路由，
  保留用户已有的启停状态、优先级和时间戳。
- 自动补齐路由时，只有全局最早创建的渠道账号的新路由默认开启；后续新增的任何官方
  或自定义渠道账号，其新路由默认关闭并等待用户手动开启。已有路由的启停状态不追溯修改。
- 合并逻辑前后端各一份：`packages/flowlet-core/src/config/index.ts` 的 `mergeDefaultRoutes`
  与 `src/domains/model/commands.ts` 的 `mergeDefaultRoutes`，行为必须一致（只追加缺失路由，
  不覆盖用户已有的启停状态、优先级和时间戳；删除动作由 Node `reconcileSelectedRoutes` 在保存和启动时执行）。
- `custom` 渠道不例外：模型必须来自该账号 `/models` 返回结果，并与全局白名单取交集；
  白名单外模型展示为“不支持”且禁用勾选，不能进入 `exposed_models` 或生成路由。
- `openrouter` 是聚合渠道：`/models` 返回全部主流模型（带 `vendor/` 前缀，按
  `canonicalModelKey` 剥前缀映射白名单），因此其账号**可以**勾选开放任意白名单
  模型——未来白名单新增模型时，只要 OpenRouter `/models` 返回即可由用户勾选开放。
  开放哪些模型由用户在账号编辑器中显式勾选（与其他渠道一致），不默认全勾选。
  其他厂商已有官方渠道归属的模型不会重复登记到 OpenRouter；仅通过 OpenRouter 接入的
  独占资源需在 `model-catalog.json` 中以 `ownerChannelId: "openrouter"` 登记，并由共享目录
  自动派生对应的 `DEFAULT_EXPOSED_MODELS_BY_CHANNEL.openrouter`。

**升级迁移（旧聚合路由）**：升级时 `Storage::migrate` 执行一次性、幂等的迁移，把
`virtual_model_id IN ('flowlet-pro','flowlet-flash')` 的旧路由按 `upstream_model` 归一到对应
规范模型 ID，并按 `(virtual_model_id, channel_id, account_id, upstream_model, client_protocol)`
去重（保留 priority 最小者，并列取 `created_at` 更早、再取 `id`；`enabled` 取任一为 1），
再对受迁移影响的分组按 `(virtual_model_id, client_protocol)` 重排 priority 为 `0..n`；无法归一的
旧行保留原样但不再参与路由。同一迁移还会删除 `virtual_models` 表中残留的 `flowlet-pro` /
`flowlet-flash` 行。该迁移不改变表结构，也不删除用户路由。

---

## 7. 运行时行为

### 热更新 vs 需重启

必须区分“通过设置命令保存”与“手动编辑磁盘 JSON”。Node 不承诺旧宿主的逐请求文件热加载。

| 配置/入口 | 修改后行为 |
|------|-----------|
| 渠道账号、开放模型、路由命令 | 持久化成功后发布运行时快照，后续请求生效 |
| 设置页 `set_log_capture_config` | 更新 SQLite `app_meta` 与进程配置，后续请求及清理任务使用新值 |
| 设置页上游代理 | 进程内更新，后续连接/请求使用新配置；不得把失败代理静默改为直连 |
| 费用展示设置 | 前端缓存失效后重新读取；不改原币金额，不影响模型请求 |
| 监听地址/端口 | 重启代理后重新绑定；调用密钥以当前 Host 保存流程为准 |
| 手改 `ua_rules` / `usage_retention` / 渠道段等 JSON | 重启 Host 后重新加载；不要宣称保存文件即全部热生效 |
| 模型规格/价格目录同步 | 成功后重建相应运行时数据；白名单改动仍需更新应用 |
| Electron host/client 模式 | 保存后重启桌面应用 |

特定设置的热更新须结合 `web/commands.ts`、`web/config-state.ts`、`desktop/maintenance.ts`
及 `host/scheduler.ts` 查真实调用链；未确认的字段不得套用旧实现结论。

### 前端读写

本机 Node Host 暴露以下桌面 HTTP command；当前正式前端没有通用配置编辑入口：

- `read_config()` → 返回 `config.json` 原始字符串
- `write_config(content)` → 写入完整 JSON 字符串

**写入校验**：`desktop/maintenance.ts` 的 `write_config` 仅校验顶层为 JSON 对象或数组，**不做字段级 schema 校验**。新增配置编辑入口时必须增加字段级语义校验。此命令只写文件，不自动重装全部运行时配置；Web/Docker 不开放任意文件读写。

> 前端不直接访问文件系统；渠道、账号和模型数据通过各自的 Host command（如 `list_channel_presets`）从 SQLite 获取。

---

## 8. 新增渠道的完整步骤

端到端实现必须先阅读 [`docs/channel-integration.md`](channel-integration.md)。该文档包含
LongCat、DeepSeek、Kimi 对照、SQLite 升级迁移、模型/余额同步、默认路由、前端与测试要求。

要在 Flowlet 中添加一个新渠道（例如 `NewProvider`）：

1. **在 `config.json` 的 `channels_config.channels` 数组中新增一项**：
   - 设置 `id`、`name`、`vendor`
   - 配置 `supported_protocols`、`*base_url`、`*auth`
   - 声明 `supports_*` 能力开关
   - 如有非标准端点，在 `endpoints` 中覆盖

2. **在 `model_prices` 中为该渠道添加价格条目**（可选，用于成本估算）。

3. **在 `default_exposed_models` 中声明默认开放的模型列表**。

4. **按 `docs/channel-integration.md` 完成 Node/TS 适配、SQLite 迁移、前端、图标与测试**。

5. **同步更新本文档**（第 6.1 节及示例）。

6. **运行检查**：
   - `npm run check`、`npm run node:typecheck`、`npm run node:commands`
   - `npm run build:desktop` / `npm run build:web`，以及相关 Node 测试
   - 启动应用验证渠道模板已加载

---

## 9. 相关源码

| 关注点 | 文件 |
|--------|------|
| 配置解析、回退、路由补齐 | `packages/flowlet-core/src/config/index.ts` |
| 运行时类型 | `packages/flowlet-core/src/types.ts`、`web/config-state.ts` |
| Host 装配与启动 | `packages/flowlet-core/src/index.ts` |
| 设置命令与覆盖 | `packages/flowlet-core/src/web/commands.ts`、`web/config-state.ts` |
| 桌面文件配置读写 | `packages/flowlet-core/src/desktop/maintenance.ts` |
| 清理与周期维护 | `packages/flowlet-core/src/host/scheduler.ts`、`storage/maintenance.ts` |
| Electron 资源/数据定位 | `packages/flowlet-desktop/src/paths.ts` |
| 资源装配与便携打包 | `scripts/build-desktop-host.mjs`、`scripts/build-desktop-portable.mjs` |
| 前端渠道类型 | `src/domains/channel/types.ts` |


---

## 10. Codex 模型目录（按所选模型动态生成）

Codex 使用 Flowlet 开放的**自定义规范模型**，不在 Codex 内置模型目录中，必须通过
`~/.codex/config.toml` 的 `model_catalog_json` 指向一个声明模型元数据（上下文窗口、推理档位）
的 JSON 文件，否则 Codex 无法正确识别。官方参照：DeepSeek 与千问 AI 平台的 Codex 接入文档
均要求该文件。仓库根目录不再维护静态 `codex-models.json` 快照；目录在每次一键接入时按所选
主模型从 `models-cn.json` 动态生成，仅包含一条模型条目。

### 生成规则

一键接入把**用户在接入抽屉中显式选择的主模型**写入 `model_catalog_json` 指向的单条目目录：

- `slug`：所选主模型的规范模型 ID（与 `config.toml` 的 `model` 一致）；
- `display_name`：取 `models-cn.json` 中该模型的 `name`，缺失时回退模型 ID；`description` 为
  `Flowlet 本地代理转发的 <model>`；
- `context_window` / `max_context_window`：取 `models-cn.json` 中该模型的 `limits.contextTokens`；
- `input_modalities`：始终包含 `text`；`capabilities.inputModalities` 含 `image` 时追加 `image`；
- `supported_reasoning_levels` / `default_reasoning_level`：`capabilities.thinking = true` 时给出
  `low` / `medium` / `high` / `xhigh` 且默认 `high`；否则给出 `low` / `medium` / `high` 且默认 `medium`；
- `supports_reasoning_summaries`：跟随 `capabilities.thinking`（支持推理时为 `true`，否则 `false`）；
- 其余必填字段沿用固定常量；查不到模型时使用保守条目（`context_window: 128000`、
  `input_modalities: ["text"]`、推理档位按「不支持推理」回退）并告警。

以下为按所选主模型 `deepseek-v4-pro`（目录 `contextTokens: 1000000`、输入 `["text"]`、
`capabilities.thinking: true`）动态生成的**实际输出示例**；不同模型的字段值不同：

```json
{
  "models": [
    {
      "slug": "deepseek-v4-pro",
      "display_name": "DeepSeek-V4-Pro-0813",
      "description": "Flowlet 本地代理转发的 deepseek-v4-pro",
      "default_reasoning_level": "high",
      "supported_reasoning_levels": [
        { "effort": "low", "description": "Fast responses with lighter reasoning" },
        { "effort": "medium", "description": "Greater reasoning depth for complex problems" },
        { "effort": "high", "description": "Extra high reasoning depth for complex problems" },
        { "effort": "xhigh", "description": "Maximum reasoning depth for the hardest problems" }
      ],
      "shell_type": "shell_command",
      "visibility": "list",
      "supported_in_api": true,
      "priority": 1,
      "base_instructions": "",
      "supports_reasoning_summaries": true,
      "default_reasoning_summary": "none",
      "support_verbosity": false,
      "default_verbosity": null,
      "apply_patch_tool_type": "freeform",
      "web_search_tool_type": "text",
      "truncation_policy": { "mode": "tokens", "limit": 10000 },
      "supports_parallel_tool_calls": true,
      "supports_image_detail_original": false,
      "context_window": 1000000,
      "max_context_window": 1000000,
      "auto_compact_token_limit": null,
      "effective_context_window_percent": 95,
      "experimental_supported_tools": [],
      "input_modalities": [ "text" ],
      "availability_nux": null,
      "upgrade": null
    }
  ]
}
```

### 字段与 Codex 版本兼容性

Codex CLI 通过 serde 反序列化该文件，**缺失必填字段会导致 Codex 启动直接报错**：

```text
failed to parse model_catalog_json path `...` as JSON: missing field `shell_type` ...
```

必填/关键字段：

- `slug` / `display_name` / `description`：模型标识与展示名（`display_name` 取 models-cn 的
  `name`，缺失时回退 `slug`；`description` 为 `Flowlet 本地代理转发的 <model>`）；
- `default_reasoning_level` / `supported_reasoning_levels`：默认推理档位与可选档位（按所选模型
  的 `capabilities.thinking` 生成，规则见上文）；
- `shell_type`：shell 工具类型，Flowlet 取值 `shell_command`（启用 shell 工具；`disabled` 会禁用）；
- `visibility`：`list`（出现在模型选择器）或 `hide`；
- `supported_in_api` / `priority`：是否可用于 API 与模型选择器排序（数值越小越靠前）；
- `base_instructions`：发送给上游的系统提示词，Flowlet 动态目录取空串；
- `supports_reasoning_summaries` / `support_verbosity` / `default_verbosity`：0.137.0 起为必填/可空
  字段；`supports_reasoning_summaries` 跟随所选模型的 `capabilities.thinking`，
  `support_verbosity` 置 `false`，`default_verbosity` 置 `null`；
- `truncation_policy`：工具输出截断策略，`{ "mode": "tokens", "limit": 10000 }` 与官方内置模型一致；
- `context_window` / `max_context_window` / `effective_context_window_percent`：按所选模型生成的
  上下文窗口声明与可用输入比例（默认 95）；
- `experimental_supported_tools`：实验性工具列表，空数组；
- `availability_nux` / `upgrade` / `auto_compact_token_limit`：可空字段，Flowlet 置 `null`。

推理档位注意：Codex CLI 0.137.0 只接受 `none` / `minimal` / `low` / `medium` / `high` / `xhigh`，
**不接受 `max` / `ultra`**（更高版本才支持）。DeepSeek 官方示例中的 `"effort": "max"` 与
`minimal_client_version: "0.144.0"` 面向 Codex ≥ 0.144；Flowlet 目录面向 0.137.0 及以后，
统一用 `xhigh` 表达最高推理档位，且不声明 `minimal_client_version`。

动态目录的 `slug` 与 `model` 必须指向同一个规范模型；**切换主模型后需重新执行 Codex 一键接入
并重启 Codex**（`model_catalog_json` 仅在 Codex 启动时读取一次）。

`packages/flowlet-core/src/agent/models-cn.ts` 与 `agent/adapters/codex.ts` 的回归应校验生成条目的必填字段、所选模型取值
来源与推理档位合法值，防止再次出现缺字段导致 Codex 无法启动。

### 加载方式

- **运行时生成**：`apply_codex` 按所选主模型从 `models-cn.json` 生成单条目目录，写入
  `~/.codex/config.toml` 的 `model_catalog_json = "~/.codex/model-catalog.flowlet.json"`，并把
  生成内容写入 `~/.codex/model-catalog.flowlet.json`；不使用仓库级静态 Codex 输出快照。
- **命名空间**：生成文件名带 `flowlet` 前缀，避免覆盖 DeepSeek（`~/.codex/models.json`）或
  千问（`~/.codex/model-catalog.local.json`）等其他厂商的模型目录文件。
- **备份与恢复**：写入前会备份 `~/.codex/model-catalog.flowlet.json` 的原有内容与
  `model_catalog_json` 原值；恢复接入前配置时一并还原。

### 默认值同步（重要）

| 位置 | 作用 |
|------|------|
| `resources/catalogs/models-cn.json` | 动态目录的数据源：`limits.contextTokens`、`capabilities.inputModalities`、`capabilities.thinking` |
| `src/features/agent-access/agent-access-adapters/codex.ts` 的手动配置片段 | 必须与动态生成规则一致，按当前所选主模型展示与复制 |

修改模型目录或 Codex 目录生成规则时，务必同步前端手动片段；否则复制内容与一键写入会不一致。

### VibeToken 渠道预设

新增聚合渠道 `vibetoken`：`openai_base_url = https://vibetoken.cn/v1`，
`supported_protocols = ["openai", "responses"]`，鉴权为 Bearer，无 Anthropic 端点。
`endpoints.models = https://vibetoken.cn/v1/models`；
`endpoints.balance = https://vibetoken.cn/api/v1/billing/balance`，自动余额采用人民币 `available`，
已扣除预留金额 `held`。模型返回的价格保留原始每百万 Token 单位，不自动转换成渠道价格表。
`default_model` 为空，不登记 default_exposed_models / 模型官方归属，所有开放模型由用户从实际
拉取结果中选择，并按全局白名单筛选。模型同步支持顶层输出上限字段。
新渠道需更新应用并重启，启动自动合并旧外部配置并迁移 SQLite 预设，不改变数据结构、账号与路由状态。
端点覆盖继续沿用现有配置读写机制；账号级模型地址覆盖即时用于下一次拉取/请求，且禁用官方余额同步。
协议边界与官方来源见 [渠道接入指南](./channel-integration.md#vibetoken-聚合渠道2026-11-05)。


### 腾讯混元 TokenHub 渠道恢复（2026-11-17）

`channels_config.channels` 内置 `hunyuan`（腾讯混元）模板，默认模型 `hy4`，
支持 `openai` / `anthropic` / `responses`。OpenAI Base URL 为
`https://tokenhub.tencentmaas.com/v1`（Bearer），Anthropic Base URL 为
`https://tokenhub.tencentmaas.com`（`x_api_key`）；模型列表端点显式为
`https://tokenhub.tencentmaas.com/v1/models`。不声明余额或控制台抓取能力。
`default_exposed_models.hunyuan` 包含 `hy4` 与 `hy4-flash`，账号仍须从真实模型列表显式选择，
不自动开放模型。两个模型保持独立规范身份，`tencent/hy4` 归一到 `hy4`。

旧外部配置及 SQLite 由已有的内置配置合并和预设迁移在重启时幂等补齐；不改变数据库结构，
保留账号、Key、地址覆盖、路由启停及优先级。模型选择与路由保存继续热更新。
协议和端点依据：[TokenHub 官方语言模型调用概览](https://cloud.tencent.cn/document/product/1823/130079)。


### 决策模型 System One 恢复（2026-11-17）

`model-catalog.json` 的 `decision-model-preview` 和 `decision-model` 声明 `kind: "decision"`，只生成
`systemone` 候选；缺省 `kind: "chat"` 的模型只生成 OpenAI/Anthropic/Responses 候选。
`qwen` 和 `custom` 模板声明 `systemone`，该协议复用账号级 OpenAI Base URL 和 Bearer 鉴权，
仅透传 `POST /v1/systemone`（兼容 `/systemone`），非 POST 返回 405。
Qwen 必须配置 Token Plan 或业务空间网关；custom 必须填写 OpenAI Base URL，且模型须来自
真实 `/models`。Qwen 成功拉取列表后可按官方决策模型目录补入候选，仍由用户明确勾选。
Friday 的 `decision-model` 是独立的目录条目，由自定义账号的 `/models` 提供，
保留原始模型名，通过该账号的 OpenAI Base URL 转发到 `/v1/systemone`。

旧外部配置的协议声明和旧 SQLite 预设在启动时幂等补齐，保留账号、Key、地址覆盖和路由
启停/优先级。无数据库结构变更；更新并重启后生效，后续模型勾选和路由保存继续热更新。
模型管理页可管理决策模型，它不出现在普通对话 `/models` 或 Agent 默认模型列表。
