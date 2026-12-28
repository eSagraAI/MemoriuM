# MemoriuM

[English](README.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · **简体中文**

**智能体真正拥有的持久记忆。** 面向 CLI AI 智能体的 local-first、
self-hosted 记忆，通过 **MCP** 暴露：可验证的观察与已批准的 skills，
存放在你机器上的单个 SQLite 数据库中。无云端，无锁定。

**面向 AI 智能体：** [README.agents.md](README.agents.md)（英文）是单文件
自包含指南，涵盖安装、MCP 配置、运维与故障排查。

## 包含内容

- **两种记忆单元** — 观察（事实、决策、bug、交接）与 skills（带触发条件、
  步骤、检查与理由的流程）。Skills 以草稿开始，需要显式批准。
- **面向任何智能体的 MCP** — stdio（`memorium mcp`）与 Streamable HTTP
  （`/mcp`），使用官方 SDK。配置档：`core`（8 个工具）、`agent`（38）、
  `admin`（64）。一条命令为 Claude Code、Codex、OpenCode、Cursor、
  Gemini 与 Windsurf 完成 host 配置。
- **本地面板** — `memorium dashboard` 提供自包含面板（今日、收件箱、记忆、
  Skills 与规则、系统），支持浅色/深色主题、西班牙语/英语、桌面与移动端，
  无外部资源。([docs](docs/dashboard.md))
- **智能体工作队列** — 九个队列统一收件箱，带租约、版本化自动化策略、
  带证据的确定性解决、仅人类可过的门与哈希链审计。CLI：
  `memorium automation status|inbox|run|policy`。([docs](docs/automation.md))
- **人类在环** — 分享与晋升需要批准与证据；旧知识标记为
  `needs_review`/`stale`，绝不静默删除。
- **隐私即边界** — `private` 范围与 prompts 默认不离开设备；高置信度秘密
  在共享传输中被硬拦截。恢复的内容是不可信数据：不授予任何权限。
- **Local-first 且无聊** — 单个 SQLite 数据库（`node:sqlite`、WAL、FTS5），
  版本化迁移，可选本地混合搜索，运行时无需外部服务、遥测或付费 API。
- **Self-hosting** — RBAC、带范围的哈希 token、CSRF 保护的 UI 会话、
  加密备份、带离线重试的 Git/服务器同步，以及仅读取官方 JSON 导出的
  Engram 迁移工具。
- **Obsidian 镜像** — 单向导出到 `{vault}/memorium/`，只读 vault 索引带
  `vault://` 引用。

## 快速开始

需要 **Node.js ≥ 22 LTS** 与 **pnpm 11.x**。

```bash
git clone https://github.com/eSagraAI/MemoriuM.git
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

pnpm memorium init
pnpm memorium doctor --json
pnpm memorium dashboard        # 浏览器中的本地面板
pnpm memorium mcp --profile agent
```

通过 CLI 保存与回忆：

```bash
pnpm memorium save --project demo --title "Retry policy" \
  --content "Exponential backoff with jitter, max 5 attempts." \
  --type decision --scope project
pnpm memorium search "backoff retries" --project demo

# 单行快速保存：标题自动从内容派生
pnpm memorium save "Retry policy: exponential backoff with jitter, max 5 attempts."
```

CLI 输出默认使用英文，除非系统 locale 为西班牙语。可通过全局参数 `--lang en|es` 或环境变量 `MEMORIUM_LANG` 确定性地选择语言（`--help`、`doctor`、`search`、`save`、`init` 已本地化；JSON 输出不变）。

完整指南：[docs/quickstart.md](docs/quickstart.md)。最新 release：
[github.com/eSagraAI/MemoriuM/releases](https://github.com/eSagraAI/MemoriuM/releases)

## 文档

[快速开始](docs/quickstart.md) ·
[面板](docs/dashboard.md) ·
[自动化](docs/automation.md) ·
[Self-hosting](docs/selfhost.md) ·
[管理](docs/administration.md) ·
[备份与恢复](docs/backup-restore.md) ·
[安全加固](docs/security-hardening.md) ·
[升级与回滚](docs/upgrade-rollback.md) ·
[Obsidian](docs/obsidian.md) ·
[同步](docs/sync.md) ·
[Engram 迁移](docs/engram-migration.md) ·
[MCP 契约](docs/protocol/mcp-contract.md) ·
[Hosts 与 hooks](docs/protocol/hosts.md) ·
[智能体协议](docs/protocol/agent-protocol.md) ·
[故障排查](docs/troubleshooting.md) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[贡献](CONTRIBUTING.md) · [安全](SECURITY.md)

## 开发

```bash
pnpm lint
pnpm typecheck
pnpm test               # 单元、集成、MCP stdio、CLI e2e — 全部本地
pnpm release:check      # lint、typecheck、测试、链接、依赖审计
```

## 许可证

**MIT** — 见 [`LICENSE`](LICENSE)。MemoriuM 是独立项目，灵感来自 Engram
与 Cognitum/LAM Lab 的想法；与两者均无隶属关系。"MemoriuM" 是项目名；
代码、包与 CLI 二进制使用 `memorium`。
