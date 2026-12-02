# Docker 镜像迁移到 Node Host

> **已归档（2026-11-17）— 历史资料，不作为当前开发、构建、发布或配置指引。**
> 当前仅维护 Electron + Node/TS 与 Web/Docker；Rust/Tauri 及其回滚、移动与旧对拍链路已移除。
> 下文保留当时的正文、命令、路径与测量结论供追溯，不表示这些代码或操作仍可用。
> 当前入口：[架构](../architecture.md)、[Electron 桌面](../desktop-electron.md)、
> [Docker](../docker.md)、[发布构建](../release-builds.md)。

> 状态：**Node Host 已与当前线上版本（含 GitLab OIDC SSO）对齐**：严格对拍 0/0
> （命令 58 步 + HTTP 检查，Rust oracle = 线上容器二进制 + 生产库快照），镜像已在远端构建并
> 通过容器冒烟（token / oidc 两种模式）；**尚未替换线上 `flowlet` 栈**（部署需要用户授权）。

## 镜像结构（`Dockerfile`）

| 阶段 | 基础镜像 | 作用 |
| --- | --- | --- |
| `web` | `node:26-bookworm-slim` | 构建 `dist-web`（与现有多阶段构建完全一致） |
| `server-deps` | `node:26-bookworm-slim` | 只安装 `packages/flowlet-core` 运行时依赖（`undici`） |
| runtime | `node:26-bookworm-slim` | 非 root `10001`、`/data` 卷、`/app/ui` 静态界面、`/app` 源码 + 依赖 |

与 Rust 镜像的差异：

- **删除 Rust 构建阶段**：镜像内不再有 `cargo`、`target/`、`flowlet-server` 二进制；
- 入口是 `node /app/packages/flowlet-core/src/index.ts`（Node 26 原生执行 TS，无构建产物）；
- 体积目标：< 300 MB（Rust 版 runtime 层约 100 MB + 二进制，实际以远端构建结果为准）；
- 环境变量、端口（8080 / 18640）、`/data` 布局、`HEALTHCHECK`、`STOPSIGNAL SIGTERM`、
  `USER 10001:10001`、`stop_grace_period: 30s` **全部保持不变**。

## 远端构建与冒烟结果（2026-11-09）

| 项 | 结果 |
| --- | --- |
| 镜像 | `flowlet:node-20261109-poc`（`sha256:97956dd353df`，含 SSO/.flcap/价格表） |
| 体积 | **258 MB**（Rust 版 runtime 层 ~100 MB + 24 MB 二进制，Node 版一次到位） |
| 构建 | Docker Engine API `POST /build`，全量 ≈140–270s；改源码后增量 ≈3.6s（npm 层缓存） |
| 冒烟（token 模式） | **20/20 通过**（含 `/api/auth/config`、`/api/session` mode 形状） |
| 冒烟（OIDC 模式） | **12/12 通过**：config.mode=oidc、provider.display_name、token_login=false、无会话 401、Bearer 被拒 401、不可达 IdP 时 `303 /?auth_error=provider_unavailable` |
| 清理 | 冒烟容器/卷已删除；线上 `flowlet` 容器未受影响 |

容器冒烟覆盖：`healthy`、`/health` 200、`/api/auth/config`、`/api/session` 401/200 + mode 形状、
SPA 200、`/api/*` 404、`list_channel_accounts`（14 行）、`list_route_candidates`（44 行）、
6 条常用命令 200、未知命令 501、`/v1/models` 200（4 个模型）、`/v1/models` 无凭据 401；
OIDC 模式另验证 fail-closed（无会话/静态 token 均被拒）与不可达 IdP 的优雅降级。
冒烟使用 `FLOWLET_DISABLE_BACKGROUND_TASKS=1`，避免用库内真实凭据向真实上游发余额请求。

构建期经验：运行阶段已不安装任何 apt 包（健康检查改用 Node `healthcheck.mjs`），
避免了远端拉 Debian 源导致的构建卡顿；镜像内 `/app` 统一 `chmod -R a+rX`，
因为本地工作区文件可能是 0600 而容器以 10001 运行。

## 生产切换记录（2026-11-10）

| 项 | 值 |
| --- | --- |
| 切换前镜像（回滚点） | `flowlet:docker-20261109-gitlab-sso`（Rust headless） |
| 切换后镜像 | `flowlet:docker-20261110-nodehost`（= Node Host，含 SSO / .flcap / 价格表 / 服务凭据） |
| 方式 | Dockhand stack `flowlet` 仅替换 `services.flowlet.image`（`forceRecreate`），`/data` 卷不动 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-103921.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:docker-20261109-gitlab-sso`（DB schema 只增不改，Rust 可直接读回） |

切换后验证（**14/14 通过**）：容器 healthy；`/health`；`/api/auth/config` = oidc + GitLab + `token_login:false`；
`/api/auth/login` → 302 GitLab authorize（含正确 `client_id`/`redirect_uri`/state/nonce）；
未登录 `/api/session` 401；回调错误路径 303 `?auth_error=state_invalid`；静态界面 200（含「服务凭据」页）；
`/v1/models` 200（4 个模型）；`deepseek-v4.1-flash` OpenAI 流式读到 `[DONE]`；
容器内确认 `service_credentials` 表、`/data/secret.key`、`.flcap` ready 帧可读；新请求日志无错误、无 `stream_cancelled`。
切换后 10 分钟真实客户端流量：30 条请求（`/v1/chat/completions`、`/anthropic/v1/messages`），**0 错误、0 stream_cancelled**。

## 请求日志渠道账号筛选发布记录（2026-11-10 12:32）

| 项 | 值 |
| --- | --- |
| 功能 | 请求日志新增「渠道账号」筛选（渠道 / 具体账号两种粒度）；新增只读命令 `list_request_log_channel_accounts`，`list_request_logs` 入参新增 `account_id` |
| canary 镜像 | `flowlet:node-20261110-logfilters`；容器 `flowlet-canary`（20234/20235，token 模式、独立数据卷） |
| 生产切换前镜像（回滚点） | `flowlet:docker-20261110-nodehost` |
| 生产镜像 | `flowlet:node-20261110-logfilters`（Node Host，`sha256:4a9342d3…`，259 MB） |
| 方式 | canary 先用 Docker Engine API 重建容器验收；生产由 Dockhand stack `flowlet` 仅替换 `services.flowlet.image`（`forceRecreate`），`/data` 卷不动 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-123218.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:docker-20261110-nodehost` |

验证：canary **27/27 通过**（筛选项形状与 camelCase、按账号/渠道过滤、Nonexistent=0、
流式请求可按其账号筛回、UI bundle 含新命令与「全部渠道账号」文案）；
生产 **16/16 通过**（镜像 tag、healthy、oidc 鉴权不变、未登录 401、SPA、
`/v1/models`、`deepseek-v4.1-flash` 流式 `[DONE]`、新日志 `route_reason=direct`、
账号过滤 SQL、捕获帧 ready、无意外错误）。构建走 Engine API `POST /build`（≈156s，复用 npm 层缓存）。

### 附带修复：`/data` 所有权（Node Host 迁移遗留）

Rust 版线上镜像 `USER root`，Node Host 镜像 `USER 10001:10001`。2026-11-10 10:39 切换到 Node Host 后，
`/data/request-captures` 下由 root 创建的历史目录/帧（共 1141 项）使新请求 `.flcap` 捕获全部
`EACCES` 失败（请求详情 body 缺失），`/data/flowlet-device.json` 也为 root 所有。
本次发布期间以 root exec 执行 `find /data -not -user 10001 -exec chown 10001:10001 {} +`
修复生产与 canary 数据卷；修复后新请求捕获恢复 `state=ready`（04:36 UTC 起 15+ 条 ready、0 failed）。
历史 `failed` 捕获记录无法重写，仍按原样展示。该问题与本次功能改动无关，早于本次发布即存在。

## 服务凭据多实例 / 本机接入 / 保存账号修复发布记录（2026-11-10 13:03）

| 项 | 值 |
| --- | --- |
| 内容 | ① 服务凭据新增 Dockhand provider、同 provider 多实例（环境前缀 `env_prefix` 列 + `{PREFIX}_URL/TOKEN` + CLI `--profile`）、Web Host「本机接入」下载安装引导（`/downloads/`：CLI tar / Skills tar / `install-flowlet.sh` / manifest）；② CLI 更名 `flowlet`（Node 22.6+ 兼容自检）；③ 修复「保存渠道账号」失败：手动余额快照补 `raw_scraped_json`，Rust serde 加 `default`、Node required 列表放开；④ 前端统一 `copyText` 回退（HTTP 内网 `navigator.clipboard` 缺失）与 `errorMessage` 展示（不再出现 `[object Object]`） |
| 生产切换前镜像（回滚点） | `flowlet:node-20261110-logfilters` |
| 生产镜像 | `flowlet:node-20261110-dockhand-localaccess`（`sha256:94e8c85b478b`，260 MB） |
| 方式 | Docker Engine API `POST /build`（上下文 9.8 MB gzip，35 步，≈171s）；Dockhand stack `flowlet` 仅替换 `services.flowlet.image`（`forceRecreate`），`/data` 卷不动 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-130313.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-logfilters` |

验证：容器 healthy；`/health` 200；`/api/auth/config` = oidc（token_login:false）；未登录 `/api/session` 401；
SPA 200 且新 bundle 与本地 `dist-web` 字节一致（含「本机接入」「环境前缀」「install-flowlet.sh」）；
`/downloads/{manifest.json,flowlet-cli.tar.gz,flowlet-skills.tar.gz,install-flowlet.sh}` 全部 200 且字节数与 manifest 一致；
`/v1/models` 200（4 模型）；`deepseek-v4.1-flash` `/v1/chat/completions` 流式 3/3、`/anthropic/v1/messages` 流式 2/2 均读到结束事件；
生产库副本确认 `channel_accounts` 14、路由 46、`service_credentials` 1 行且新列 `env_prefix` 存在、`channel_account_workspace_links` 14、余额快照 723；
容器内 `commands.ts` 的 `BALANCE_SNAPSHOT_REQUIRED` 已不含 `raw_scraped_json`；日志仅 1 条常态 `balance-sync 3/4`，
OIDC 登录成功记录正常，无 EACCES/panic/其他错误。

## Web 命令层渠道模板合并 + 老前端保存兼容（2026-11-10 13:24）

| 项 | 值 |
| --- | --- |
| 内容 | ① `startHost` 把 `loadChannelsConfig` 合并内置模板后的 `channels_config` 传给 `createWebHost`（`WebHostOptions.channelsConfig`）——数据卷 `/data/config.json` 早于当前版本时，Web 命令层曾报「渠道 openai-api/vibetoken 缺少运行时模板」「余额同步 请求失败: Invalid URL」；② 线上镜像以 13:03 发布的 `flowlet:node-20261110-dockhand-localaccess` 为基座补齐该修复，同时带回 13:03 的前端 `errorMessage`/`copyText`/「本机接入」bundle 与 Node 侧 `BALANCE_SNAPSHOT_REQUIRED` 放开（此前线上跑的是更早的 `logfilters`，老前端提交的手动余额草稿缺 `raw_scraped_json`，保存渠道账号报 400 且错误对象被渲染成 `[object Object]`） |
| 生产切换前镜像（回滚点） | `flowlet:node-20261110-snapshotfix`（= logfilters + 渠道合并 + 快照兼容补丁） |
| 生产镜像 | `flowlet:node-20261110-localaccess-channels`（`sha256:98bdecd2aa8b`，247 MB） |
| 方式 | 以运行中镜像创建 helper 容器 → `PUT /containers/{id}/archive` 覆盖 3 个源码文件（`config/index.ts`、`index.ts`、`web/index.ts`）→ `POST /commit`；Dockhand stack 仅替换 `services.flowlet.image`（`forceRecreate`），`/data` 不动 |
| 镜像基线说明 | 工作树含未完成的 cli-auth / credentials WIP（`web/__tests__/cli-auth.test.ts` 当前 `require is not defined` 失败），**未整树重建**，只把已确认的修复叠加到已发布镜像上 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-132408.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-snapshotfix` |

验证：canary 用生产数据副本（旧 `config.json` 只有 7 个渠道）跑通 `fetch_channel_models(openai-api)`=96、
`fetch_channel_models(vibetoken)`=65、`query_balance(vibetoken)`=10.85 CNY、缺 `raw_scraped_json` 的
`save_balance_snapshot`=200、`save_channel_accounts`=200；线上 healthy、`/health` 200、SPA 200、
容器日志 `balance-sync 4/4`，容器内 `commands.ts` 已无 `raw_scraped_json` 必填、`index.ts` 含 `channelsConfigToJson`。


## 体验实例（canary）

为便于验收，在远端 Docker 上另起了一个独立容器（**不进入 Dockhand stack、不影响线上**）：

| 项 | 值 |
| --- | --- |
| 容器 / 卷 | `flowlet-canary` / `flowlet-canary-data`（数据卷 = 线上 `/data` 的本地副本，含 .flcap 帧） |
| 端口 | `20234` (Web) / `20235` (模型入口) |
| 镜像 | `flowlet:node-20261110-localaccess-channels`（= 13:03 发布镜像 + Web 命令层渠道模板合并；token 模式） |
| 登录 | token 模式（管理凭据仅存在于部署时生成的本机 env，不入库） |
| 后台任务 | 关闭（`FLOWLET_DISABLE_BACKGROUND_TASKS=1`，避免与线上重复同步） |

canary 验证：令牌登录、14 账号/46 路由/日志与用量、`/v1/models`、「服务凭据」providers/list/export，
以及 `.flcap` 历史请求详情 hydrate。切换正式环境前只需替换 stack 的 `services.flowlet.image`。

## 与线上版本的 1:1 验收口径

1. **管理端功能对拍**：从线上容器只读提取 `/usr/local/bin/flowlet-server`（即当前线上 Rust 二进制），
   加上线上 `/data` 的数据库与目录快照，作为 Rust oracle：

   ```bash
   # 提取（Docker Engine API，只读；产物在 .flowlet-dev-data/，已 gitignore）
   # GET /containers/flowlet/archive?path=/usr/local/bin/flowlet-server
   FLOWLET_RUST_HEADLESS=$PWD/.flowlet-dev-data/flowlet-server-online \
   FLOWLET_PARITY_DB=$PWD/.flowlet-dev-data/prod-copy/flowlet.sqlite \
   node scripts/web-parity.mjs
   ```

   验收线：命令差异 0 + HTTP 差异 0（包含 `/api/session`、`/api/auth/*` 的 SSO 鉴权面）。
2. **数据层**：用同一份生产库快照比较 `usage_summary` / `usage_today_tokens` / `list_request_logs`
   摘要（含 cost）、请求详情（.flcap 帧 hydrate）等。
3. **容器冒烟**：用生产库快照起临时容器，验证 `/health`、鉴权、命令面（含服务凭据）、`/v1/models`、静态界面。
4. **SSO**：用本地 mock OIDC Provider 跑单元测试（真实 GitLab 登录需线上 client secret，不在本地验证）。

## 本地验证（无 docker CLI）

本机没有 docker CLI，服务端镜像构建走 `10.100.217.60:2375` 的 Docker Engine API
（见 `.agents/skills/flowlet-docker-deploy/`）。本地等价验证：

```bash
npm run build:web
scripts/run-node-host.sh                  # 与镜像一致的环境变量 + 数据副本
node scripts/e2e-node-host.mjs            # 端到端冒烟（含 mock 上游流式）
```

## 远程构建与发布（获授权后执行）

1. 用 Engine API `POST /build` 构建（上下文为仓库根，`.dockerignore` 已排除
   `.worktrees/`、`node_modules`、`target`、`dist*`）。服务器已预置
   `node:26-bookworm-slim` 基础镜像，无需拉取 Docker Hub；无需 `DEBIAN_MIRROR`
   （运行阶段不再 apt 安装任何包）。
2. 构建 nginx/代理无变化；部署走既有 Dockhand stack（`env=2`，stack `flowlet`），
   只替换 `services.flowlet.image`。
3. 上线后按技能 `verify` 口径验证：`/health`、管理 API 账号 14 / 路由 56、
   `/v1/chat/completions` 流式、`/anthropic/v1/messages` 流式、`/v1/responses`、
   日志 `route_reason` 与 `upstream_proxy_used` 字段。
4. 回滚点 = 部署前镜像 tag（Rust 版 `flowlet:docker-<日期>`），数据卷 `/data` 不动。

## 后台维护任务（Node Host 已实现）

对齐 Rust `core/host_scheduler.rs` 与 `core/account_balance.rs`：

| 任务 | 首次延迟 / 周期 | 实现位置 | 说明 |
| --- | --- | --- | --- |
| 官方余额同步 | 30s / 5min | `packages/flowlet-core/src/host/scheduler.ts` | 仅启用 + 预设声明 `supports_balance_query` + 官方余额渠道（deepseek/kimi/openrouter/vibetoken）且无账号级自定义 Base URL；串行执行，单账号失败不中断 |
| 存储清理 | 15min / 15min | 同上 + `storage/maintenance.ts` | Body 过期清理（app_meta 的 log_capture 为准）、体积超限按比例清理、余额快照保留（默认 30 天 / 每账号 200 条）、孤儿快照清理 |
| 模型目录同步 | 1h / 1h | 同上 | 抓取 models-cn / models.dev 并原子写入 `FLOWLET_CATALOG_DIR`；单个来源失败不影响另一个 |

## 已补齐（与线上 1:1 的部分）

| 能力 | 实现 | 验证 |
| --- | --- | --- |
| GitLab OIDC SSO | `web/auth.ts`（30+ env 对齐、discovery/JWKS、RS256、PKCE/nonce、白名单、Cookie 会话、CSRF） | auth 单测 22/22；严格对拍 `/api/auth/*` 与 `/api/session` 0 差异；镜像 OIDC 模式冒烟 |
| `.flcap` 捕获帧 | `storage/capture-store.ts`（FLCAP001 + 60B 头 + zstd + sha256 + 32MiB 分段 + compacted 重写） | 帧头/记录 JSON 逐字节一致；Rust↔Node 互读/互写/互清三场景全通过 |
| 目录派生价格表 | `storage/prices.ts`（models-cn/models.dev/config 覆盖、分档、每日峰谷） | prod 目录构建 82 条；Rust 落库 cost 与 Node 重算完全相等 |
| 三方服务凭据 | `storage/secret-box.ts`（ChaCha20-Poly1305，`secret.key` 随 `/data`）、`storage/credentials.ts`（service_credentials 表）、`web/gitlab.ts`（CE 10.8.7）、`web/credentials.ts`（6 条命令） | 单测 26 条；跨实现加解密（Node 写→Rust 导出 / Rust 写→Node 解密）通过；对拍含 mock GitLab 0 差异 |

## 残余差异（均为已知、非用户可见或与 Rust 一致）

- zstd **压缩块字节**非逐字节一致（Rust libzstd 0.13.3 vs Node zlib 1.5.7，差 1 字节）；
  帧头里的长度按各自实际块写、checksum 覆盖原始 JSON，**跨语言互读已实测无损**。
- 不写 `background_jobs` 后台任务日志（Rust 会写），改为结构化 stdout 行；不影响业务数据与页面。
- CLI 已由 Node 版接管：用户侧命令统一为 `flowlet`（`packages/flowlet-cred/`，旧名
  `flowlet-cred` 不再保留别名），通过 `POST /api/commands/export_service_credentials`
  拉取凭据；Rust legacy 二进制 `flowlet-cred` 仅保留做兼容性对拍，Agent 机器不再需要。
  Web Host 的「服务凭据 → 本机接入」提供 `flowlet` 安装脚本与 Skills 下载
  （见 `docs/credential-cli.md` §11）。
- CLI 浏览器授权（`flowlet login`，Node Host 专有）：OIDC-only 实例不再需要把管理凭据交给
  Agent 机器，`flowlet pull` 自动使用本机 `auth.json` 授权；授权/撤销见
  `docs/credential-cli.md` §4 与 `docs/archive/tauri-migration/node-host.md` §2.1。Rust Host 未实现该能力，
  且不参与对拍。
- `cleanupOldLogs` 删行后不额外 GC 已 `cleared` 的 orphan compacted 段（Rust 同样不回收）。
- 与 Rust 保持一致、未额外实现：仅 RS256、`client_secret_basic`、无 `REQUIRE_EMAIL_VERIFIED`/`CA_FILE`/
  Sec-Fetch-Site 校验等（设计文档中列为 v1 非目标）。

## 会话标题/项目派生发布记录（2026-11-10 13:31）

| 项 | 值 |
| --- | --- |
| 内容 | Web Host「会话管理」的会话标题与项目目录由代理侧从请求体派生（`proxy/session-derive.ts` → `agent_session_metadata` 表 → 会话聚合 `LEFT JOIN`），规则见 [agent-session-metadata.md](../../agent-session-metadata.md)；前端搜索框与 Web 说明同步 |
| 代码 | 提交 `582117d`（同一提交含此前未提交、但已上线的 webchannels/服务凭据/CLI 工作树状态） |
| 构建 | Docker Engine API `POST /build`（197s）→ `flowlet:node-20261110-sessionmeta`（`sha256:9c1374a8…`，260 MB） |
| 部署 | 13:30:34 经 Dockhand 仅替换 `services.flowlet.image`（`forceRecreate`），05:31:06Z healthy；新容器冒烟（临时容器 + 空卷）通过 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-133034.yaml` |
| 验证 | 生产：`agent_session_metadata` 表存在；带 `x-claude-code-session-id` 的 Anthropic 流式请求后，DB 出现 `title=验证会话标题派生`、`project_path=/tmp/flowlet-sessionmeta-verify`、`source=derived`，请求日志 200 无错误；部署后 91 条请求 0 真实错误、0 `stream_cancelled`；UI chunk 与本地 `dist-web` 字节一致 |
| 并发说明 | 13:32:58 另一个并发会话构建了 `flowlet:node-20261110-cliauth` 并于 13:35:02 覆盖线上镜像；该镜像构建自同一工作树（含本提交），实测新请求仍写入 `agent_session_metadata`，功能未丢失。当前线上 = `flowlet:node-20261110-cliauth` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-sessionmeta`（本次发布镜像）或 `flowlet:node-20261110-localaccess-channels`（发布前 stack 值）；DB schema 只增不改 |

## CLI 浏览器授权（`flowlet login`）发布记录（2026-11-10 13:35）

| 项 | 值 |
| --- | --- |
| 背景 | 生产是 OIDC-only（`FLOWLET_ADMIN_ALLOW_TOKEN_LOGIN=0`），管理 API 拒绝一切 Bearer，`flowlet pull --token=<管理凭据>` 必然 401。本次不放开管理鉴权面，改为给 CLI 一条独立作用域授权：浏览器 SSO 会话点一次「授权」→ loopback + PKCE 换 `flwcli_*` token（作用域 `credentials:read`，TTL 30 天，可撤销），`flowlet pull` 自动使用本机 `auth.json` |
| 服务端 | 新表 `cli_auth_tokens`（只存 SHA-256）；`web/cli-auth.ts`；公开路由 `GET /api/auth/cli/start`（HTML 授权页）、`POST /api/auth/cli/exchange`；受保护命令 `create_cli_auth_code` / `list_cli_auth_tokens` / `revoke_cli_auth_token`；CLI token 仅允许 `export_service_credentials`，其它命令 403，且不能用于 `/api/session` |
| CLI | `packages/flowlet-cred`：`flowlet login` / `flowlet logout`；`pull` 凭据优先级 `--token` > `FLOWLET_ADMIN_TOKEN` > 本机 `auth.json`（401 提示重新 login、403 提示作用域） |
| 镜像 | `flowlet:node-20261110-cliauth`（`sha256:fe063d7b3ede…`，259 MB，Engine API `POST /build` 171s） |
| canary | `flowlet-canary` 升级到该镜像后 9/9 通过：授权页参数错误 400；`create_cli_auth_code` 200；`exchange` 200 且 token 前缀 `flwcli_`；CLI token 导出 200、其它命令 403、`/api/session` 401；列表 1 条且不含明文/哈希；撤销 200，撤销后导出 401 |
| 打包 CLI 端到端 | 从 canary `/downloads` 执行官方安装脚本（独立 `--prefix`/`--skills-dir`）→ 真实 `flowlet login --no-browser`（脚本扮演浏览器完成授权页 + 授权）→ `auth.json` 0600 → `flowlet pull --dry-run` 退出 0；终端输出与 `auth.json` 均未出现 token 明文 |
| 部署 | 13:35:02（本地）经 Dockhand 仅替换 `services.flowlet.image`（`forceRecreate`），容器 healthy；compose 备份 `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-133453.yaml` |
| 生产验证 | 镜像 tag / healthy；`/api/auth/config` 仍为 `oidc` 且 `token_login=false`（静态管理 Bearer 仍被 401，未放开兜底）；授权页 200（含核准按钮、登录提示分支、`credentials:read`、`DENY`/`no-store`/CSP）；`exchange` 非法 code → 400 `invalid_grant`；`/v1/models` 4 个模型；`deepseek-v4.1-flash` 流式读到 `[DONE]`；`service_credentials` 1 条保留、`cli_auth_tokens` 表可读；自容器启动起请求日志 0 错误（仅历史 Hermes `/v1/props` 404 噪声） |
| 前端 | 「服务凭据 → 本机接入」改为「登录并同步凭据」两步（login + pull）并新增「已授权的 CLI」列表/撤销；`flowlet pull` 不再携带 `--token` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-sessionmeta`（发布前 stack 值）；DB schema 只增不改，旧镜像可直接读回 |
| 文案修订（13:45） | 授权相关文案不再写「公司 SSO」（IdP 由 `FLOWLET_OIDC_DISPLAY_NAME` 配置，也可能是 token 模式）：UI/CLI/文档统一为「登录 Flowlet 管理台并授权」，授权页动态展示实例配置的登录方式；同时把 `packages/flowlet-skills/flowlet-credentials/SKILL.md`（安装脚本下发的 Skills 包）同步为含 `flowlet login` 的版本，去掉旧的 `pull --token` 指引。镜像 `flowlet:node-20261110-logintext`（163s，`sha256:3a61bb05…`），13:45:33 部署后：UI 包无「公司 SSO」、含新文案；Skills 包含 `flowlet login` 且无 `pull --token`；`/v1/models` 200、OIDC 配置不变 |
| 并发说明 | 本发布与 sessionmeta 流交替部署；当前线上 = `flowlet:node-20261110-cliauth`，该镜像同时含 sessionmeta 派生与 CLI 授权（sessionmeta 侧已实测派生未丢失） |
| 未覆盖 | Rust Host（桌面/legacy headless）未实现该能力，桌面侧仍可用 `flowlet set`/`--token`；浏览器授权要求 CLI 与浏览器在同一台机器（loopback） |

## 服务凭据「查看原始 token」发布记录（2026-11-10 13:58）

| 项 | 值 |
| --- | --- |
| 需求 | 管理台需要能查看/复制已保存服务凭据的**原始 token**（此前列表只显示 `••••1a2b`） |
| 服务端 | 新增管理命令 `reveal_service_credential`（入参 `{id}`，返回 `{id,name,provider,envPrefix,token}`）：用 `/data/secret.key` 解密单条凭据；仅管理鉴权可用，`flowlet login` 的 CLI token 调用返回 403；明文不写日志、不落库、不缓存；列表接口继续只返回掩码 |
| 前端 | 「服务凭据」表格操作列新增眼睛按钮（Tooltip「查看原始 token（仅管理台可见）」），弹层展示明文 + 复制 + 明文警示 Banner；关闭即清空状态；失败只 toast，不影响列表 |
| 镜像 | 从**干净 HEAD 树 + 本功能文件**构建（避免带上当时并行会话的未提交 WIP）：`flowlet:node-20261110-revealtoken`（233s，`sha256:6da126f9…`） |
| canary | 在 canary 容器内写入一条测试凭据（用其 `/data/secret.key` 加密）→ `list` 仅掩码；`reveal` 200 且返回正确明文与 `envPrefix`；未鉴权 401；不存在 400「凭据不存在」；CLI token 403；测试行已删除 |
| 部署 | 13:58:13 经 Dockhand 替换 `services.flowlet.image`（`forceRecreate`），healthy；compose 备份 `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-135749.yaml` |
| 生产验证 | 镜像 tag / healthy；`/api/auth/config` 仍 oidc + `token_login=false`；未鉴权 `reveal_service_credential` 401；UI 包含 `reveal_service_credential` 与「查看原始 token」文案；`service_credentials` 1 条保留；`/v1/models` 200（4 个模型）、`deepseek-v4.1-flash` 流式 `[DONE]` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-logintext` |
| 权限边界 | Rust Host（桌面）未实现该命令，桌面端调用失败并提示「无法查看原始 token」；CLI token 作用域不变（仍只能 `export_service_credentials`） |

## 升级停机窗口优化（快速退出 + 会话持久化）发布记录（2026-11-10 14:16）

| 项 | 值 |
| --- | --- |
| 背景 | 每次 Docker 升级都会重建容器：旧 Host 的 `proxy.stop()` 会等最长 SSE 自然结束，直到 `stop_grace_period` 30s 被 SIGKILL，使用端实测停机约 30s；Dockhand `forceRecreate` 还会连带重建 `flowlet-egress`，经代理的 OpenAI 请求同时 502 |
| 内容 | ① Host 退出走 `proxy.dispose()`：关闭监听后只宽限 `FLOWLET_SHUTDOWN_ABORT_MS`（默认 250ms）就强制断开在途连接，`FLOWLET_SHUTDOWN_HARD_EXIT_MS`（默认 2000ms）兜底，第二次信号立即退出；上游连接池关闭限时 150ms，不再拖住停机。② OIDC 会话写穿到 `/data/admin-sessions.json`（0600，存 Cookie 的 sha256/身份/CSRF/过期时间），重启/升级不再把管理台登录态全部踢掉；token 模式不产生会话文件。③ 发布脚本改为「overlay 构建 + 仅替换 flowlet 容器」：更新 stack 文件但不触发 compose 重启，新容器先创建、旧容器停止后立刻启动新容器，egress 全程不重启 |
| 镜像 | `flowlet:node-20261110-fastshutdown5`（`sha256:9124dbc20dd9`，249 MB，作为 `flowlet:node-20261110-usagerepair` 的 overlay） |
| overlay 文件 | `src/index.ts`、`src/proxy/index.ts`、`src/web/auth.ts`、`src/web/session-store.ts`（新文件）；`flowlet:node-20261110-usagerepair` 里含当时尚未提交的 `reveal_service_credential`，未整树重建，只叠加本次改动 |
| 部署 | 2026-11-10 14:16 起多次替换验证；`stack` 文件已指向新镜像，`/data` 卷不动 |
| 实测窗口 | 旧容器 SIGTERM → 退出 **0.72s**（关闭阶段 web 1ms / proxy 485ms / storage 231ms）；新容器启动 → `/health` **1.37s**；使用端探测到不可用 **约 3.1s**（优化前同一实例 30–32s）。egress 未重建 |
| 验证 | 每次替换后 `/health` 200、`/api/auth/config` = oidc、`/v1/models` 200、`deepseek-v4.1-flash` 流式 3/3 读到 `[DONE]`；`/data/admin-sessions.json` 由真实 GitLab 登录产生（一条会话，key 为 64 位 sha256，无原始 Cookie） |
| 测试 | `node --test packages/flowlet-core/src`：224 tests / 0 fail（新增 `__tests__/shutdown.test.ts`：在途未完成请求下 SIGTERM <3s 退出且端口可立即重绑；`web/__tests__/session-store.test.ts`；auth 新增「同一会话文件跨 host 重建仍登录」）；`tsc -p packages/flowlet-core/tsconfig.json` 0 错误 |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-fastshutdown4`（上一版）或 `flowlet:node-20261110-usagerepair`；Rust 镜像的回滚点仍是 `flowlet:docker-20261109-gitlab-sso`（会话为纯内存，切回需重新登录） |
| 已知限制 | 切换瞬间在途长 SSE 会被中断（宽限 250ms 后强制断）；真正零中断需要入口反代 + 蓝绿双槽，未实施。通过 API 手动创建的容器带有旧 `com.docker.compose.config-hash` 标签，Dockhand 面板可能显示与栈文件不同步；下一次 compose 重启会自行重建 |


## 环境前缀自动生成发布记录（2026-11-10 14:17）

| 项 | 值 |
| --- | --- |
| 需求 | 「环境别名（Env 前缀）」不再要求手写：按已填的名称/备注自动生成，并对已有前缀自动避让 |
| 规则 | 名称+备注中的 ASCII 片段拼成 `{provider 默认前缀}_{片段}`（「公司 Dockhand NA」→ `DOCKHAND_NA`）；纯中文名退化为默认前缀；与其它凭据冲突时追加 `_2`、`_3`；总长 ≤24 且满足 `^[A-Z][A-Z0-9_]{0,23}$`；与 provider 默认前缀同名的片段会被剔除（避免 `DOCKHAND_DOCKHAND`） |
| 交互 | 新建时字段随名称/备注/服务类型实时更新，并提示「已按名称与备注自动生成，可直接修改」；手动输入后不再覆盖；输入框上方提供「自动生成」按钮可随时重新计算；编辑已有凭据时保留其已存前缀（视为手动设置），避免悄悄改名 |
| 代码 | 判定函数 `suggestEnvPrefix` / `envPrefixSegment`（`src/domains/credentials/envPrefix.ts`）+ 表单接线（`CredentialsPage.tsx`）；单测 13 条（含冲突、纯中文、长度截断）+ 页面测试（预填避让、手动后不被覆盖、一键重算） |
| 镜像 | `flowlet:node-20261110-autoprefix`（`sha256:2ba5f63d…`）：从当次一致的 HEAD `16fd9b5` + 本功能文件构建（工作树当时含并行会话未提交的 provider 扩展，刻意隔离） |
| 部署 | 14:17:12 healthy；部署脚本本次走蓝绿切换（新容器 `/v1/models` 200 后 3.1s 完成，egress 未重建）；回滚点 `flowlet:node-20261110-fastshutdown5` |
| 验证 | 生产 healthy；UI 包含「自动生成」「已按名称与备注自动生成」与既有「查看原始 token」「flowlet login」；`service_credentials` 3 条（`GITLAB` / `DOCKHAND_SELF` / `DOCKHAND_NA_PROD`）保留；重启后仅 Hermes `/v1/props` 404 噪声，无真实错误 |
| 并发说明 | 14:19 并行会话又部署了 `flowlet:node-20261110-fastshutdown6`（含其快速退出/会话持久化）。核对其 UI 包仍包含「自动生成」「查看原始 token」「flowlet login」，本次功能未被覆盖；当前线上 = `flowlet:node-20261110-fastshutdown6` |
| 遗留 | 并行会话的 `89733c1`（快速退出 + 管理端会话持久化）已提交，但同一时刻其 Beszel/Uptime Kuma/Jenkins provider 仍为未提交 WIP，导致该 HEAD 自身 `tsc` 不通过（页面已引用未提交的 provider 类型）。因此本次镜像**未包含** `89733c1`；待该功能提交、HEAD 恢复可构建后，重新从 HEAD 构建即可同时带上两者 |

## 服务凭据 Jenkins provider 发布记录（2026-11-10 14:31）

| 项 | 值 |
| --- | --- |
| 内容 | 服务凭据新增 Jenkins provider（用户名 + API Token 的 HTTP Basic 认证）：`service_credentials` 新增可空 `username` 列（Rust/Node 双 Host `ALTER TABLE` 迁移），保存时请求 `GET {base}/me/api/json` 校验、版本取 `X-Jenkins`；UI 表单按 `usernameLabel` 渲染用户名字段，`flowlet pull` 为 Jenkins 生成 `{PREFIX}_URL` / `{PREFIX}_USER` / `{PREFIX}_TOKEN`；CLI 新增 `flowlet jenkins set/status/api/env/clear`（`--profile` 多实例） |
| 镜像 | `flowlet:node-20261110-jenkins`（`sha256:9a0edca49b29b…`，248 MB）；从工作树（含并行会话当时未提交的 provider 扩展）完整构建，构建内 `tsc` 与 `build:web` 通过 |
| 部署 | 14:31:26 经 Dockhand stack 仅替换 `services.flowlet.image`；本次为蓝绿切换（新容器 `c2c88a68eda4` 先过 `/health` 与 `/v1/models`，旧容器优雅退出），切换 ≈2.9s、`/health` 最长不可用 2.70s；egress 未重建 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-143126.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-fastshutdown6` |
| 验证（canary 9/9） | 新镜像临时容器（token 模式 + 空卷）：provider 列表含 jenkins 且元数据 exact（`usernameLabel` = 用户名、默认前缀 `JENKINS`）；缺用户名被拒；不可达实例返回 `校验失败，未保存：Jenkins API` 且不落库；`username` 列迁移成功；UI chunk 含 `Jenkins 用户设置` / `粘贴 API Token（与用户名一起使用）` / `_USER`；SPA 与 `/v1/models` 正常 |
| 验证（生产 9/9） | 容器镜像 = 新 tag、healthy；`/health` 200；`/api/auth/config` 仍 `mode=oidc` 且 `token_login=false`；容器内存在 `packages/flowlet-core/src/web/jenkins.ts`；UI chunk 含 Jenkins 文案；生产库 `service_credentials` 已有 `username` 列；`/v1/models` 200；SPA 200 |
| 并发说明 | 同一工作树有并行会话在开发 Beszel / Uptime Kuma provider（当时未提交）。本镜像包含其 Node 侧改动（`tsc` 通过），生产 provider 列表为 gitlab/dockhand/jenkins/uptime-kuma/beszel |
| 后续部署 | 14:37:42 并行会话部署 `flowlet:node-20261110-beszel` 覆盖本镜像；复核该镜像仍包含 `web/jenkins.ts`、UI 的 Jenkins 文案、`service_credentials.username` 列且 `/v1/models` 200，Jenkins 功能未丢失。当前线上 = `flowlet:node-20261110-beszel` |

## 环境前缀「AI 生成」发布记录（2026-11-10 15:03）

| 项 | 值 |
| --- | --- |
| 需求 | 规则生成只会抽 ASCII 片段，中文名（「公司北美 Dockhand 正式」）退化到默认前缀；改为可让已开放模型生成语义缩写（`NA_PROD` / `SELF`） |
| 交互 | 表单「环境别名」右侧新增「AI 生成」按钮（显式点击，未填名称时禁用）；成功后提示「已用 {model} 生成：{prefix}」；失败/无模型/输出不合规时回退规则建议并 Toast 说明。AI 结果与手写/规则共用同一套拼接与冲突避让，长度与格式规则不变 |
| 服务端 | Node 专有命令 `suggest_env_prefix_segment`（管理鉴权；CLI token 403）：从**启用路由**的 `virtual_model_id` 取开放模型（`virtual_models` 表在生产为空，只读它会误判无模型），优先轻量模型；调本机模型入口 `/v1/chat/completions`（client token），prompt 含服务类型/名称/备注/已占用前缀，输出清洗成 `^[A-Z0-9_]{1,20}$` 片段；超时 20s，失败返回可读 502/409/400 |
| 成本与隐私 | 每次点击 = 一次真实模型调用（计费 + 请求日志）；名称/备注随 prompt 发往该上游模型，文档已注明不要在名称/备注写敏感信息 |
| 关键修复 | ① `virtual_models` 为空导致「没有可用的开放模型」→ 改为从启用路由派生；② 推理模型把 32 token 预算全花在 `reasoning_content`，`content` 为空 → 预算提到 512 并区分「未返回文本」错误 |
| canary 实测 | 真实模型三次生成：`公司北美 Dockhand 正式` → `segment=DOCKHAND_NA_PROD`（1.9s）、`个人自建 GitLab` → `SELF_TEST`（0.9s）、`新加坡 CI 集群` → `SG_STAGING`（2.0s），model 均为 `deepseek-v4.1-flash`；前端拼接后为 `DOCKHAND_NA_PROD` / `GITLAB_SELF_TEST` / `JENKINS_SG_STAGING` |
| 镜像/部署 | `flowlet:node-20261110-aiprefix2`（169s，`sha256:6f01a3cd…`）从 `2363ffa` 的干净 HEAD 构建（含 concurrent 流已提交的 Beszel provider）；15:03 蓝绿切换，回滚点 `flowlet:node-20261110-beszel` |
| 生产验证 | healthy；`/api/auth/config` 仍 oidc + `token_login=false`；未鉴权 `suggest_env_prefix_segment` 401；UI 含「AI 生成」「AI 生成失败」；服务端含 `exposedModelNames` 路由派生逻辑；启用路由 18 条（含 `deepseek-v4.1-flash`）；重启后 0 请求错误 |
| 单测 | 服务端 `env-prefix-ai.test.ts` 6 条（模型选择/清洗/失败回退/无模型/CLI token 403/请求形状）；前端 `envPrefix` 15 条（含 AI 片段拼接去重）+ 凭据页 20 条（含 AI 成功与回退） |

## 环境前缀「AI 生成」流式进度 + 移除规则生成（2026-11-10 15:28）

| 项 | 值 |
| --- | --- |
| 需求 | ① 生成时不要只有一个 loading，要显示 tok/s、已生成 token 数等真实进度；② 去掉本地规则「自动生成」，只保留 AI 生成 |
| 服务端 | 删除命令 `suggest_env_prefix_segment`，改为 **SSE 路由** `POST /api/ai/env-prefix`（管理鉴权 + CSRF）：先在写响应头前完成入参/模型校验（失败仍返回 JSON 400/409），随后流式调本机模型入口，逐条下发 `start` / `progress`（tokens、elapsedMs）/ `done`（segment、completionTokens、tokPerSec）/ `error`；`stream_options.include_usage=true` 取上游真实 completion_tokens 作为完成态数字；进度阶段的 token 数为上游 delta 片段的增量计数（推理模型会持续增长，正好作为等待反馈） |
| 健壮性 | 推理模型可能把预算耗在 `reasoning_content` 导致 `content` 为空：预算 512→768、超时 20s→45s，并在 `content` 为空时从推理文本末尾兜底提炼片段；仍失败则 `error` 事件提示重试 |
| 前端 | 移除「自动生成」按钮与「随名称/备注自动填充」逻辑（输入框默认留空 = Host 默认前缀，手动输入始终保留）；「AI 生成」按钮改为消费 SSE：生成中显示「AI 生成中 · 模型 · 已生成 N tokens · X tok/s · 用时」，完成后显示「AI 已生成 · N tokens · X tok/s · 用时」并填入前缀；失败只 Toast，不改动输入。AI 生成仅 Web Host 渲染（桌面 Host 无该端点）。片段拼接与冲突避让仍复用原规则函数 |
| canary 实测（真实模型 `deepseek-v4.1-flash`） | 三次流式生成：`公司北美 Dockhand 正式` → `NA_PROD`（2.4s，9 tokens，3.8 tok/s，1 个 progress）、`个人自建 GitLab` → `SELF_TEST`（2.9s，60 tokens，20.8 tok/s，10 个 progress）、`新加坡 CI 集群` → `SG_STAGING`（1.2s，12 tokens，10 tok/s）；事件顺序 start→progress*→done |
| 镜像/部署 | `flowlet:node-20261110-aistream`（首版）→ `flowlet:node-20261110-aistream2`（含健壮性修复，226s，`sha256:e7486782…`）；15:28:35 蓝绿切换，回滚点 `flowlet:node-20261110-qwenmerge` |
| 生产验证 | healthy；`/api/auth/config` 仍 oidc + `token_login=false`；未鉴权 `POST /api/ai/env-prefix` 401；UI bundle 含「AI 生成」「已生成 {tokens} tokens」「tok/s」；服务端含 `streamEnvPrefixSegment` 与推理兜底；自重启起请求无错误 |
| 单测 | 服务端 `env-prefix-ai.test.ts` 6 条（SSE 事件序列与 token 统计、上游错误、无模型、缺名称、未鉴权/CLI token 拒绝、请求形状含 `stream`/`include_usage`）；前端凭据页 23 条（AI 流式进度/失败不改值、无自动生成、reveal、CLI 授权、providers） |

## Responses 回放兼容（input.status 归一）发布记录（2026-11-10 18:03）

| 项 | 值 |
| --- | --- |
| 问题 | 上游返回的 Responses item 可能带 `"status": null`（或空串/未知取值），客户端（DSH/pi-ai）把它原样回放进下一轮 `input` 后，严格校验的上游返回 400 `The parameter `input.status` specified in the request are not valid: unknown status: .`；坏 item 一旦进入历史，该会话后续每轮都被拒、重试无效（DSH 会话 `session-a07de002` turn 32/33、`session-20362b3a` turn 12 均命中） |
| 改动 | Rust Host `proxy_http::normalize_responses_input_items` + Node Host `proxy::normalizeResponsesInputItems`：仅 Responses 协议，把 `input[*].status` 非法值归一为 `"completed"`、清掉 `encrypted_content: null`；合法 status、字符串 `input`、非 Responses 协议、无修改请求字节级透传；item 顺序/id/type/内容不变。调用点分别在候选循环前 / attempt 循环前各一次 |
| 定位依据 | 用 pi-ai 同一转换器从会话重建 turn 32 step 22 的请求体（1718 items / 2.5 MB，69 个 `status: null`）直连 Flowlet 可稳定复现 400；只把 `status` 改 `completed` 或删键即 200；二分确认任一坏 item 均可触发 |
| 镜像 | `flowlet:node-20261110-inputstatus2`（`sha256:2a0ec2a736e1`，265 MB），以当时运行镜像 `flowlet:node-20261110-multiorigin` 为基础 overlay 2 个源码文件（`proxy/http.ts`、`proxy/forward.ts`），不需要 npm/Rust 构建 |
| 部署 | 18:03:07 起蓝绿切换：新容器先过 `/health` 与 `/v1/models`，旧容器优雅退出（563ms），使用端最长不可用 3.05s，切换总耗时 3.3s；egress 未重建 |
| compose 备份 | `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261110-180307.yaml` |
| 回滚 | `flowlet_deploy.py deploy --tag flowlet:node-20261110-multiorigin` |
| 生产验证 | 容器 `flowlet:node-20261110-inputstatus2` healthy；`/health` 200；`/api/auth/config` 仍 oidc；`/v1/models` 200；流式回归 3/3 读到 `[DONE]`；**重构的真实失败请求体（69 个 `status: null`）→ 200**（部署前稳定 400），干净 Responses 请求 200 |
| 单测 | Rust `cargo test --lib core::proxy::` 184 passed（含新增 `normalize_responses_input_items_*` 2 条）；Node `node --test packages/flowlet-core/src/proxy/__tests__/proxy.test.ts` 36 passed（含新增 2 条）；`tsc -p packages/flowlet-core/tsconfig.json` 通过 |
| 契约文档 | `AGENTS.md` §5、`docs/deepseek-harness-integration.md`、`docs/archive/tauri-migration/proxy-core.md`（§3.11 / §4.1 第 11 行 / 附录 A）、`CHANGELOG.md` Unreleased 已同步；代码提交 `1fe1976` |
| 并发说明 | 部署前 17:56–17:58 并行会话刚发布 `flowlet:node-20261110-multiorigin`，本镜像基于它构建、未回退其改动。若并行会话之后用早于本镜像的候选镜像再发布，会覆盖本兼容层；代码已在 git（`1fe1976`），按本记录 `build --paths proxy/http.ts,proxy/forward.ts` 即可重建 |
| 遗留 | canary 容器仍为 `flowlet:node-20261110-multiorigin`，下次 canary 升级会自动跟进 |

## 通用 AK/SK（generic-aksk）回归与恢复发布（2026-11-16 16:04）

| 项 | 值 |
| --- | --- |
| 问题 | 周末实现的 `generic-aksk`（通用 AK/SK，SecretId + SecretKey）只存在于本地工作树、从未提交；2026-11-16 13:33 / 13:44 / 14:46 另一次会话从 `feat/channel-integration`（ef8b2a6）整树重建并连续发布 `hunyuan-sysone-mirror` / `protocol-upgrade` / `decision-ui` / `decision-ui-config`，未包含这些未提交文件，生产管理台「服务凭据」页因此看不到该 provider |
| 证据 | 周六镜像 `flowlet:node-20261113-{aksk,cliaksk,hdrfix}-d95aefd` 的 `/app/packages/flowlet-core/src/web/credentials.ts` 与 UI 均含 `generic-aksk`；`decision-ui-config` 镜像 0 命中。当前容器在 11-13 至 11-16 13:33 之间运行 `hdrfix-d95aefd` |
| 代码 | 提交 `ada60ed feat(credentials): 通用 AK/SK provider（SecretId + SecretKey）`（main，基于 d95aefd；OIDC provider WIP 仍未提交、未部署） |
| 镜像 | `flowlet:node-20261116-aksk-restore`（`sha256:e238913af8a8`，262 MB）：以当时运行镜像 `flowlet:node-20261116-decision-ui-config` 为基础，overlay `packages/flowlet-core/src/web/credentials.ts` + 本地 `dist-web`（含 decision-ui 前端与 `WebApp-DZUObtVq.js`），保留当天 decision-model-preview / systemone 全部改动 |
| 部署 | 16:04:42 蓝绿切换（新容器 `edb0db5d8219` 先过 `/health`），使用端不可用 2.6s，egress 未重建；compose 备份 `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261116-160442.yaml`；回滚 `deploy --tag flowlet:node-20261116-decision-ui-config` |
| canary 验证 | `flowlet-canary` 升级后 `/health` 200；`list_credential_providers` 含 `generic-aksk`；真实保存一条空地址凭据 200（不发起网络校验）、`export_service_credentials` 返回 username=SecretId + 明文 SecretKey、删除 200 |
| 生产验证 | 容器镜像 = 新 tag 且 healthy；`/api/auth/config` 仍 `mode=oidc`；`/v1/models` 200；`/assets/WebApp-DZUObtVq.js` 含 `generic-aksk` 与「通用 AK/SK」；容器日志无错误 |
| 单测 | Node `credentials.test.ts` 57 项通过（含新增 generic-aksk 元数据/保存/导出/envKeys 4 项）；CLI `node --test packages/flowlet-cred/src/__tests__/` 167 项通过；根 `tsc --noEmit`、`flowlet-core`/`flowlet-cred` tsc 通过；`npm run build:web` 通过 |
| 遗留 | 下次从 `feat/channel-integration`（或任何不含 `ada60ed` 的分支）整树重建仍会丢掉该功能；需要把 `ada60ed` cherry-pick/合并进发布分支，或改为从含该提交的分支发布 |


## Agent 网关 ACP/A2A 适配发布（2026-11-16）

- 源码提交：`3105f66`；镜像：`flowlet:node-20261116-acp-3105f66`。从当前生产镜像 overlay 本次 4 个核心文件、隔离构建的 Web/CLI 下载包、静态 Go 辅助程序与依赖许可证；三方合并保留线上 commands/storage 的既有修复，未包含工作区 OIDC 配置 WIP。
- canary：健康检查、原有 Agent 列表兼容、新能力命令、默认拒绝 Web ACP 程序登记、下载 CLI 的 ACP 启动及页面资源哈希通过。
- 生产：21:21 切换完成，最长健康探测成功间隔 3.40s，egress 未重建；health 200、OIDC 登录模式保留、models 200、模型流式请求 1/1 读到 DONE；Agent 网关资源哈希与 CLI 下载清单验证通过。未做实际 T3/Paseo 界面联调。
- Web ACP 托管仍默认关闭；A2A 服务可使用页面生成的 ACP 客户端桥配置。程序托管需另行启用 `FLOWLET_ENABLE_ACP=1` 并安装目标 Agent。
- 回滚镜像：`flowlet:node-20261116-aksk-restore`。compose 备份：部署技能 `.work/compose.before-20261116-212147.yaml`。Dockhand 正确凭据映射为 `DOCKHAND_SZ_TEST`，env=2；旧手册的凭据映射已过时。


## Agent 网关页面与活动记录修复（2026-11-16 21:35）

- 源码 `b49417b`，镜像 `flowlet:node-20261116-gateway-ui-b49417b`，隔离构建 UI 并 overlay 4 个核心文件，保留线上目录同步/存储修复与 OIDC 工作区隔离。
- 页面分为 Agent、调用记录、调用密钥三个视图；卡片搜索、菜单、密钥弹窗、分页与结构化详情。默认隐藏成功轮询，后端筛选先于 LIMIT；请求结果/耗时与同一 Agent + taskId 的任务最新观测分开。历史记录不改写；finishedAt 可选字段，旧记录兼容。
- 验证：25 项后端（含高频轮询挤压回归）、7 项前端领域/交互测试通过，类型检查及隔离 Web 构建通过；canary 活动筛选与 JS/CSS 哈希通过。预览缺少生产登录态，未做登录后的浏览器视觉验收。
- 生产 health/models 200，OIDC 保持，流式 1/1 DONE；最长健康成功间隔 2.84s，egress 未重建，发布后资源哈希一致。
- 回滚 `flowlet:node-20261116-acp-3105f66`；compose 备份 `.work/compose.before-20261116-213524.yaml`。


## 调用密钥查看发布（2026-11-16 21:44）

- 源码 `c7bd624`，镜像 `flowlet:node-20261116-key-view-c7bd624`。新增增量表 a2a_key_secrets 使用现有 secret.key 加密原文，鉴权继续使用原哈希；旧表列结构与旧密钥不变。
- 管理员通过 reveal_a2a_key 显式取回，列表只返回 canReveal，原文不进入前端 Query/Mutation 缓存；弹窗关闭清除显示。旧哈希密钥无法恢复，提供按原授权创建替代密钥，旧密钥不自动撤销。
- 32 项后端、6 项前端测试、类型检查、隔离 Web 构建通过；canary 检查创建/查看、no-store、列表无密钥、调用密钥不能访问管理面、旧密钥 409 与撤销后 404，测试密钥已撤销。
- 生产 health/models 200、OIDC 保持、页面资源哈希一致；最长健康成功间隔 3.13s，egress 未重建。未更改配置默认值，升级重启后生效。
- 回滚镜像 `flowlet:node-20261116-gateway-ui-b49417b`，compose 备份 `.work/compose.before-20261116-214454.yaml`。

## 登录页、邮箱关联用户与移动端布局发布（2026-11-17 00:14）

- 源码：`07d8c6f`（登录页/用户管理/响应式）、`9b47093`（新增模型目录）。镜像 `flowlet:node-20261117-users-07d8c6f`，基于生产 `flowlet:node-20261116-quiet-acp-c575cad` overlay。8 个服务端文件按 HEAD/工作区/线上三方合并，保留线上命令、静态资源与 Host 既有差异；`index.ts` 仅有文件头注释冲突，保留用户目录初始化。前端整体使用本地已通过构建的 dist-web；模型目录保留线上 hy4/decision-model-preview 并追加三个新模型。
- Canary：health/auth config/ipc_ping 通过，list_managed_users 200、原有账号列表 200、前端 index 哈希一致。认证/目录测试 42 项、OIDC 配置 23 项、前端 10 项及类型检查/Web 构建通过。
- 生产切换前两次确认没有进行中的 Agent 请求；旧进程 0.63s 退出，最长健康探测成功间隔 3.04s；egress 未重建。health/models 200、OIDC 模式保持，流式回归 3/3 HTTP 200 且 DONE；前端 index 哈希一致，未登录访问用户列表返回 401。
- 用户目录为数据卷上的 users.json；新登录与已有 Cookie 会话后续访问逐步建立档案。未执行真实用户停用或角色修改。移动端 390px 登录页无横向溢出；截图工具超时，全部业务页面移动端实机验收仍未完成。
- 回滚：`flowlet:node-20261116-quiet-acp-c575cad`；compose 备份 `.agents/skills/flowlet-docker-deploy/.work/compose.before-20261117-001450.yaml`。

## 旧版 OIDC 准入覆盖记录升级修复（2026-11-17 09:48）

- `07d8c6f` 发布引入的完整 OIDC 配置读取逻辑误把旧 `auth_provider_oidc_v1` 纯准入覆盖记录判为损坏，导致 GitLab 登录入口消失；环境凭据及 `auth_login_mode_v1.oidc=true` 均正常。
- 修复提交 `aecefbb`：仅识别完整且有效的旧准入记录，用原部署协议配置与加密后的 client secret 补全；准入/管理员列表保持不变；墓碑、无部署种子、损坏或不完整的新记录继续拒绝启用。迁移落库且重复启动幂等。
- 25 项 OIDC 测试（含旧记录迁移/重复应用/墓碑/损坏完整配置）与 Node 类型检查通过；以当前生产镜像 overlay 单文件，镜像 `flowlet:node-20261117-oidc-legacy-fix`。Canary 冒烟通过后切生产，两次 Agent 活动检查均空；最长健康探测成功间隔 2.94s，egress 未重建。
- 生产 auth/config 已同时返回 oidc（GitLab）和 github；OIDC 登录入口重定向正常，health/models 200，流式 1/1 DONE。未代用户完成 SSO 授权登录。回滚镜像 `flowlet:node-20261117-users-07d8c6f`；迁移后的完整配置兼容该镜像。

## 登录入口卡片样式更新（2026-11-17 09:51）

- 源码 `d8dd039`，镜像 `flowlet:node-20261117-login-cards-d8dd039`。两条实心蓝色登录按钮替换为带品牌图标、说明与箭头的描边卡片；单/多登录方式使用同一渲染路径，保留键盘焦点与减少动态效果支持。
- 类型检查/Web 构建、桌面浏览器 DOM 尺寸与样式检查通过；预览 resize 未实际改变 viewport，未声称完成本次移动端浏览器验收。Canary health/config/ipc_ping 通过。
- 生产前端哈希与构建一致，GitLab/GitHub 均启用；health/models 200、流式 1/1 DONE。两次 Agent 活动检查均空，最长健康探测成功间隔 2.77s，egress 未重建。回滚 `flowlet:node-20261117-oidc-legacy-fix`。


### 2026-11-17：统一用户、会话与实例访问策略

- 发布 `flowlet:node-20261117-access-8a864ac`，基于当前线上 `flowlet:node-20261117-acp-lifecycle-c6af8a0` 合并 19 个服务端文件与 Web UI，保留线上目录和已有运行时差异。
- 生产数据库先以 `VACUUM INTO` 取得一致性副本，旧用户、会话与配置同时私有备份；canary 冒烟及访问策略、用户、审计命令均通过。
- 生产迁移保留原用户 ID：1 个用户、1 个身份、1 个会话，1 名启用管理员；两组旧登录规则迁入实例策略，GitLab / GitHub 登录入口保持启用。
- 发布前 Node 回归 444 项通过、1 项跳过；前端 899 项通过；Web 构建与类型检查通过。生产 `/health`、`/v1/models` 与 1 次流式 `[DONE]` 验证通过。
- 切换总耗时 3.5 秒，探测最长成功间隔 2.97 秒；egress 未重建。授权状态开始变更后，不得直接回滚到仅认旧 JSON 的镜像，详见 `docs/docker.md` 的 SQLite 用户体系契约。


## 混元 HY4 界面支持恢复发布（2026-11-17 14:01）

- 源码 `f089d1a` 将 `8c2a586` 的混元渠道/HY4 接入部分合回 main：注册表、内置预设、
  HY4 身份、离线图标、概览添加入口；保留独立 `hy4-flash`，补齐 Rust 回滚宿主 Adapter。
  腾讯最新官方协议文档明确 Anthropic 使用 `x-api-key`，同步校正预设与测试。
- 镜像 `flowlet:node-20261117-hy4-restore-f089d1a` 以当前生产
  `flowlet:node-20261117-112230-manual-735062e` 为基础，仅覆盖通过构建的 Web UI，
  并合并内置配置中的混元预设/默认模型；保留线上模型目录、systemone 和其他服务端差异。
- 相关前端 140 项、Node 接入/旧库升级 6 项、代理 37 项、Rust 混元/插件契约/模型目录
  20 项测试通过；前端与 Node 类型检查、Web 构建、`cargo check` 通过。
  全库 `cargo fmt --check` 仍报已有 `http_bearer.rs`、`mod.rs`、`service_credentials.rs`
  格式差异，本次新增 Rust 文件已单独格式化，未修改这些无关文件。
- Canary health/auth/ipc_ping 通过；混元三协议与 x_api_key 预设、HY4/Flash 的六个真实
  Node 路由生成候选、模型身份归一及 UI/index/图标字节匹配通过。
- 生产切换前两次 Agent 活动检查均无进行中的调用；切换总耗时 4.0 秒，健康探测最长成功
  间隔 3.37 秒，egress 未重建。health/models 200，流式 1/1 HTTP 200 且 DONE；
  OIDC 登录保留，线上 index、含 HY4/Flash 的资源块与图标匹配构建。
- 发布前后 14 个账号、63 条路由的配置摘要一致（含账号 Key、地址覆盖、模型选择和路由
  启停/优先级）；未改变数据库结构或替用户开放模型，生产目前无已配置的 HY4 路由。
  更新并重启后渠道模板生效，后续模型选择和路由保存继续热更新。
- 回滚镜像 `flowlet:node-20261117-112230-manual-735062e`；compose 备份为部署技能
  `.work/compose.before-20261117-140140.yaml`。OIDC-only 管理日志接口仍要求浏览器登录，
  未声称完成登录后的浏览器视觉验收或实际 HY4 上游推理验收。


## 决策模型前端恢复与源码对齐（2026-11-17 14:19）

- 原因：此前发布分支未合入 `8c2a586` / `7030d5a` / `ef8b2a6` 的决策模型前端与
  System One 契约；HY4 恢复只处理了混元部分，虽保留线上决策模型后端，界面仍缺模型身份。
- 提交 `8e1f34f` 恢复 `decision-model-preview`、`kind` / `systemone`、Qwen/custom
  账号选择及候选对账、旧预设协议升级、Agent 对话模型隔离与原有 Node 协议测试；补齐
  Rust 回滚宿主的协议序列化、路由门控、透传和升级兼容。没有数据库结构变更。
- 新增联合前端契约：同一自定义网关显式开放 HY4、Flash、decision，生成 7 个隔离候选，
  三者均可在模型管理页展示；decision 不进入 Agent 默认模型池，取消选择后可清理候选。
  AGENTS.md 要求今后发布联合校验 HY4/Flash/decision 的 UI、目录和协议。
- 相关前端测试 90 项与新增联合契约 1 项通过；Node 路由/协议/升级 46 项和存储/混元
  18 项通过；Rust System One 2 项、目录 16 项、插件契约 3 项、渠道配置 32 项通过。
  前端/Node 类型检查、Web 构建、cargo check、变更 Rust 文件的格式检查通过。
- 发布前确认源码与生产的 34 个模型身份（含 kind）和 10 个渠道协议声明一致；合回的
  9 个 Node 模块与线上模块经 TS 去注释/转译后可执行内容相同，因此生产仅覆盖 Web UI。
- 镜像 `flowlet:node-20261117-decision-restore-8e1f34f`，基于上一运行镜像
  `flowlet:node-20261117-hy4-restore-f089d1a`。Canary health/auth/ipc_ping 通过，
  同一 UI 资源含三个模型并匹配构建，实际 Node 目录与 7 候选协议隔离验证通过。
- 生产切换前两次活动检查无在途 Agent 调用；切换 3.7 秒，健康探测最长成功间隔
  3.17 秒，egress 未重建。health/models 200、流式 1/1 DONE，容器 healthy，OIDC 保留。
  线上 index、含三个模型的资源块与混元图标字节匹配构建。
- 使用本次发布前最新配置为基线：14 个账号、71 条路由（HY4 4 条），发布前后配置摘要
  一致；保留用户在前一次发布后新增的模型配置。本次不自动选择/开启模型。
- 回滚为 `flowlet:node-20261117-hy4-restore-f089d1a`，compose 备份见部署技能
  `.work/compose.before-20261117-141936.yaml`。未声称浏览器登录后的视觉验收或真实决策
  上游推理验收；决策协议透传使用本地 mock 验证，线上只做普通流式冒烟。


## 发布合并回填与内置配置对齐（2026-11-17 15:18）

- 背景：全量审计发现 A1（models-cn 主站/镜像双源）、A2（桌面协议接受 `systemone`）的
  实现只存在于线上镜像的 overlay 层，仓库 main 缺失；A3（EdgeOne 官网发布）、A4
  （Windows CLI SIGINT 测试）只在 origin/main。审计结论与证据见
  [release-merge-audit-2026-11-17.md](../release-merge-audit-2026-11-17.md)。
- 回填：`3f316a2`（A2）、`29c522b`（A1，含数据源/调度/命令/前端/fetch 脚本与契约测试）、
  `fbf0846`（A4）、`7b193cd`（A3）。回填后 TS 转译的 `catalog/sources.ts`、
  `host/scheduler.ts`、`web/commands.ts`、`desktop/maintenance.ts` 与线上 `/app`
  完全一致；审计脚本以当时 HEAD 重跑，`onlineOnly`、`runtimeDifferences`、
  `typeDifferences` 均为 0。
- 镜像 `flowlet:node-20261117-parity-a1a4-r2`，基于
  `flowlet:node-20261117-acp-images-6f910f9`。本次只覆盖重建的 Web UI（手动目录同步
  改送主站，失败由 Host 回退镜像）与内置 `config.json`（补齐 `kimi-k3.1-pro`、
  `qwen4-max` 两条默认推荐）；没有覆盖后端源码，线上已有等价的 A1/A2 实现。
- 首次构建的 `flowlet:node-20261117-parity-a1a4-98f2577` 曾把共享工作区里另一会话
  未提交的 `flowlet-cred/src/acp.ts` 打进 CLI 下载包；部署后审计发现该文件与 HEAD
  不一致，随即用上一版干净归档重建并发布 r2。最终镜像的 19 个 CLI 源文件、66 个 UI
  产物、内置配置与 HEAD 全部一致。
- 校验：镜像内 `/app/config.json` 与仓库 sha256 一致，`/app/ui/index.html` 与
  `dist-web` 一致；canary health/auth/ipc_ping 通过；切换前两次活动检查均无在途
  Agent 调用。r2 切换 3.4 秒，健康探测最长成功间隔 2.75 秒，egress 未重建；
  health、`/v1/models` 200，流式 3/3 读到 `[DONE]`，OIDC 登录保留。部署后以仓库 HEAD
  重跑只读审计（快照 `deployed-online-r2`）：`onlineOnly`、运行时/类型差异、内置配置
  差异、CLI 19 文件、UI 66 产物全部为 0，退出码 0。
- 发布后 `/v1/models` 返回 8 个模型，包含 `hy4`、`hy4-flash`、`kimi-k3.1-pro`、
  `qwen4-max`；`hy4` 真实推理冒烟 HTTP 200（1.13 秒、23 tokens）。这些路由在发布前
  已由用户启用，本次启动未新增任何路由行，也未修改账号、路由或用户数据。
- 回滚 `flowlet:node-20261117-acp-images-6f910f9`；compose 备份
  `.work/compose.before-20261117-152254.yaml`。A3 的 EdgeOne 工作流需仓库 Secrets
  `TENCENT_CLOUD_SECRET_ID` / `TENCENT_CLOUD_SECRET_KEY` 后才在 CI 生效；A4 仅测试，
  不改变 CLI 运行代码。
