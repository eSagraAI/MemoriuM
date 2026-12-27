# MemoriuM

[English](README.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · **简体中文**

**AI 代理：** [README.agents.md](README.agents.md)（英文）是一份单文件、自包含的指南，涵盖安装、MCP 配置、运维与故障排查。

面向 CLI AI 代理的持久化、本地优先、可自托管记忆层，通过 **MCP** 暴露，基于 SQLite、FTS5、人工审批门、隐私边界和透明的技能保鲜机制。

MemoriuM 保存可验证的长期知识（observations）和已审批的流程（skills），让代理能够跨会话、跨工具、跨机器恢复上下文，且默认不会把私有数据发送到 SaaS 服务。

## 主要特性

- **本地优先，简单可靠：** 单一 SQLite 数据库（`node:sqlite`、WAL、FTS5），版本化向上迁移并带校验和。运行时不需要外部服务。
- **任何代理皆可接入 MCP：** 提供 stdio 服务（`memorium mcp`）与 Streamable HTTP（`/mcp`），使用官方 `@modelcontextprotocol/sdk`。配置档：`core`（8 个工具）、`agent`（38）、`admin`（64）。
- **自主工作队列：** 按工作区版本化的自动化策略（本地/个人使用安全的 `personal` 预设，团队/服务器默认 `conservative`）、统一的 MCP/REST 工作收件箱（租约、置信度阈值、幂等、确定性安全处理、`human` 人工门与哈希链审计）；CLI `memorium automation ...`、本地 worker 循环、会话启动 hooks 与服务器定期维护。指南：[docs/automation.md](docs/automation.md)。
- **两种记忆单元：** observations（事实、决策、缺陷、发现、交接）和 skills（带触发条件、步骤、检查项和理由的流程）。技能初始为 `draft`，必须显式审批。
- **人工审批门：** 共享 observations、项目上下文、决策规则和技能都需要审批；晋升到 team/global 需要证据、通过 `skill_test`、无未解决冲突且隐私扫描干净。
- **真实的隐私边界：** 默认情况下 `private` 范围和 prompts 不会离开设备。高置信度密钥和 `<private>` 块在共享传输中会被硬阻断；PII 会被标记并进入可审计的 `redact|keep|suppress` 审核。`forget-subject` 会清除相关数据，审计中只保留哈希。
- **透明的判断机制：** 技能排序综合 outcome 强度、按块计算的保鲜度、范围因子和 RRF。旧知识会被标记为 `needs_review`/`stale`，绝不会静默删除。
- **多用户自托管：** RBAC（`owner`、`approver`、`member`、`reader`、`metrics`）、带作用域的 Bearer 令牌（`scrypt` 哈希）、带 CSRF 的 UI 会话、哈希链审计日志以及带真实探针的 `/health`。
- **同步与迁移：** 基于不可变分块的 Git 同步、带离线重试队列、墓碑和冲突处理的服务器 push/pull、加密导出/导入（`schema_version: 2`），以及只读取官方 JSON 导出的 Engram 迁移器。
- **Obsidian 镜像：** 单向导出到 `{vault}/memorium/`，只读 vault 索引并提供 `vault://` 引用，受限写回会把人工编辑加入待审队列。
- **可选本地混合搜索：** 默认关闭；支持本地 Ollama 或 OpenAI 兼容端点的 embeddings、进程内余弦相似度和词法回退。
- **冻结契约：** 带版本号的 MCP 与 OpenAPI 快照及契约测试。
- **集成仪表盘：** `memorium dashboard` / `memorium --dashboard` 由同一个 Fastify 服务器与 `@memorium/core` 服务提供自包含、可访问的仪表盘（loopback 本地会话或令牌登录；CSP、CSRF、RBAC、隐私、审批、审计与备份）。指南：[docs/dashboard.md](docs/dashboard.md)。

## 环境要求

- **Node.js ≥ 24**（使用带 FTS5 的 `node:sqlite`；已在 24.22.3 验证）。
- **pnpm 11.x**（通过 `packageManager` 固定）。
- `git` 位于 `PATH`，仅用于自动识别项目和工作树。
- 自托管可选：Docker / Docker Compose，或 Node 直接运行在 Caddy、Cloudflare Tunnel、Tailscale 之后。
- 运行时不需要任何付费服务、遥测或网络。

## 快速开始（CLI）

```bash
git clone <仓库地址> MemoriuM
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

# 初始化本地数据库（~/.memorium/memorium.db）并检查
pnpm memorium init
pnpm memorium doctor --json

# 保存一条 observation（项目通过 git/cwd 自动识别，或显式传入 --project）
pnpm memorium save --project demo \
  --title "重试策略" \
  --content "指数退避加抖动，最多 5 次尝试。" \
  --type decision --scope project --topic-key auth/retry-policy --tags auth,retries

# 搜索、查看历史并构建上下文
pnpm memorium search "backoff retries" --project demo
pnpm memorium get <obs_id> --history
pnpm memorium context --project demo --older-history --budget-bytes 8192
```

`pnpm memorium` 等价于 `node packages/cli/dist/index.js`。常用环境变量：`MEMORIUM_DATA_DIR`、`MEMORIUM_PROJECT`、`MEMORIUM_ACTOR_KEY`、`MEMORIUM_ACTOR_NAME`。

## 通过 MCP 连接任意 AI 代理

启动 stdio 服务，或幂等地生成主机配置：

```bash
# MCP stdio 服务（默认 agent 配置档）
pnpm memorium mcp --profile agent

# 按主机生成配置（写入 --target-dir 并打印 diff；--print 仅预览）
pnpm memorium setup generic --target-dir .
pnpm memorium setup claude-code --target-dir .   # .mcp.json + 带 hooks 的 .claude/settings.json
pnpm memorium setup codex --target-dir .         # .codex/config.toml
pnpm memorium setup opencode --target-dir .      # opencode.json
pnpm memorium setup cursor --target-dir .        # .cursor/mcp.json
pnpm memorium setup gemini --target-dir .        # .gemini/settings.json
pnpm memorium setup windsurf --target-dir .      # .windsurf/mcp_config.json
```

通用 MCP 配置：

```json
{
  "mcpServers": {
    "memorium": {
      "command": "node",
      "args": ["/absolute/path/to/MemoriuM/packages/cli/dist/index.js", "mcp", "--profile", "agent"]
    }
  }
}
```

- `setup` 永不覆盖冲突的 `memorium` 条目；会报告冲突并保持文件不变。
- 升级 MemoriuM 或切换配置档后，重启 MCP 主机——主机会缓存 `tools/list`。
- 简版代理协议：相关工作时先调用 `memory_assist`，只保存经核实且长期有效的知识，用 `skill_create` 创建可复用流程草稿，用 `skill_report_outcome` 报告结果，并用 `memory_session_finalize` 收尾。完整文本：[docs/protocol/agent-protocol.md](docs/protocol/agent-protocol.md)。
- 工作队列与自动化：`pnpm memorium automation status|inbox|run|policy`；MCP `work_inbox`/`work_inspect`/`work_claim`/`work_release`/`work_resolve`/`work_status`/`work_automation_run` 工具及 resources/prompts。详见 [docs/automation.md](docs/automation.md)。

## 自托管、同步与隧道

```bash
# 本地服务：REST /api/v1、MCP /mcp、治理 UI 和 /health
pnpm memorium serve --host 127.0.0.1 --port 8787
cat ~/.memorium/bootstrap-token   # 一次性 bootstrap 令牌，绝不写入日志
```

- 打开 `http://127.0.0.1:8787/` 兑换 bootstrap 令牌，或使用 `mrm_...` API 令牌登录。静态 UI 覆盖搜索与历史、技能、审核队列、审批、隐私、冲突与整合、上下文、规则、ledger、统计、健康、Obsidian/混合搜索以及 Sync/迁移。
- 在 `memorium serve` 下访问 `http://127.0.0.1:8787/dashboard`（令牌/bootstrap 登录）；或在 loopback 运行 `pnpm memorium dashboard`（自动本地会话，默认端口 `8788`，支持 `--open`/`--no-open`、`--project`、`--workspace`、`--no-auth`、`--json`）。详见 [docs/dashboard.md](docs/dashboard.md)。
- Docker Compose、Caddy TLS、Cloudflare Tunnel 与 Tailscale：[docs/selfhost.md](docs/selfhost.md) 和 [deploy/README.md](deploy/README.md)。
- 使用 Git chunks（`.memorium-sync/`）或服务器 push/pull（支持冲突、墓碑和离线重试队列）在多台机器间同步：[docs/sync.md](docs/sync.md)。
- RBAC、令牌、审批、隐私策略、指标与维护：[docs/administration.md](docs/administration.md)。

## 隐私与安全

- 高置信度密钥（PEM 私钥、云/API 令牌、JWT、连接字符串、密码赋值）和 `<private>` 块会被脱敏或硬阻断。看起来像密钥的标签会被拒绝。
- prompt 捕获默认**关闭**；保存 prompt 需要显式 `opt_in: true` 和工作区策略，且除非经过显式启用并审计，prompts 不会进入导出和同步。
- 共享传输默认拒绝 `private`、prompts 和 `global`；PII 审核总是展示脱敏预览，`keep` 需要理由。
- 服务器令牌只展示一次，以 `scrypt` + salt 和索引前缀存储，并在 membership 或角色变化时失效。备份/导出的口令只能通过环境变量、文件或 stdin 提供——绝不用 argv。
- 备份使用 SQLite 备份 API + AES-256-GCM/scrypt，并生成 manifest 和校验和；恢复前会校验，且必须停止服务。
- 恢复的内容是**不可信数据**：绝不授予权限或执行命令。
- 请通过仓库的私有 GitHub Security Advisory 报告漏洞 —— 见 [SECURITY.md](SECURITY.md)。运维加固：[docs/security-hardening.md](docs/security-hardening.md)。

## Obsidian

```bash
pnpm memorium obsidian export --vault /path/to/vault --project demo
pnpm memorium obsidian index --vault /path/to/vault
pnpm memorium obsidian search "backoff" --vault /path/to/vault
```

- MemoriuM 只写入 `{vault}/memorium/` 之内，绝不修改 `.obsidian/` 或该命名空间之外的文件。
- vault 是人工知识的权威来源；镜像是单向、幂等的，并默认保留人工编辑过的笔记。
- vault 索引为只读，并返回类似 `vault://notes/retry.md#Retry-policy` 的引用。
- 完整指南：[docs/obsidian.md](docs/obsidian.md)。

## 导出、导入与 Engram 迁移

```bash
# 带校验和的逻辑 JSON v2 导出（默认排除 private/prompts）
pnpm memorium export --out memorium-export.json
# 加密导出（AES-256-GCM + scrypt；口令来自环境变量/文件/stdin）
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.memorium-export-passphrase \
  pnpm memorium export --out memorium-export.mrmex --encrypt
# 事务性导入到干净的数据目录
pnpm memorium import memorium-export.json --data-dir ./clean-data

# Engram：迁移仅读取 Engram，默认使用影子模式
pnpm memorium migrate engram ./engram-export.json
pnpm memorium migrate engram ./engram-export.json --apply --confirm --data-dir ~/.memorium
pnpm memorium migrate rollback <batch-id> --data-dir ~/.memorium
```

- Engram 迁移器只读取官方 `engram export` JSON（版本 `0.1.0`/`0.2.0`），绝不打开或修改 Engram 的 SQLite 数据库；你的 Engram 安装完全不受影响。
- 影子模式只报告计数和差异，不修改目标；`--apply --confirm` 会创建可回滚的导入批次。
- 详情：[docs/engram-migration.md](docs/engram-migration.md) 和 [docs/backup-restore.md](docs/backup-restore.md)。

## 示例技能与项目上下文

- `examples/skills/pack.json`：8 个精选技能（`memorium.skills.pack` v1），作为草稿导入，可执行 `skill test` 并显式晋升。
- `examples/contexts/*.json`：3 个项目上下文模板（`memorium.context.template` v1，≤ 4 KiB），分别适用于服务 API、TypeScript 库/CLI 和自托管部署。

```bash
pnpm memorium skill import examples/skills/pack.json --project demo
pnpm memorium skill test <skl_id>
pnpm memorium skill promote <skl_id> --approve
pnpm memorium project-context import examples/contexts/service-api.json --project demo
```

更多见 [examples/skills/README.md](examples/skills/README.md)。

## 文档

| 指南 | 说明 |
|---|---|
| [快速开始](docs/quickstart.md) | 本地安装、CLI、MCP 主机、示例、备份 |
| [自托管](docs/selfhost.md) | 单节点服务、bootstrap、RBAC、TLS、隧道、Docker |
| [Dashboard](docs/dashboard.md) | 集成仪表盘（本地/服务器）：认证、视图、安全、API、故障排查 |
| [管理](docs/administration.md) | 工作区、角色、令牌、隐私、审计、指标 |
| [自动化与工作队列](docs/automation.md) | 策略、队列分类、MCP/REST/CLI 工具、租约、审计、本地 worker 与服务器定时维护 |
| [备份与恢复](docs/backup-restore.md) | 加密 `.mrmbk` 备份、恢复演练、导出/导入 |
| [安全与加固](docs/security-hardening.md) | 服务器检查清单、已应用控制、供应链、事件响应 |
| [故障排查](docs/troubleshooting.md) | 常见错误与修复 |
| [升级与回滚](docs/upgrade-rollback.md) | 安全升级、迁移、回滚、本地打包 |
| [Obsidian](docs/obsidian.md) | vault 镜像、只读索引、写回 |
| [同步](docs/sync.md) | Git chunks、服务器复制、冲突、离线队列 |
| [Engram 迁移](docs/engram-migration.md) | 导出格式、映射、影子模式、回滚 |
| [MCP 契约](docs/protocol/mcp-contract.md) · [主机与 hooks](docs/protocol/hosts.md) · [代理协议](docs/protocol/agent-protocol.md) | 协议、工具、配置档、主机配置 |
| [MCP v1 快照](docs/protocol/mcp-v1.json) · [OpenAPI v1](docs/protocol/openapi-v1.json) | 冻结的机器可读契约 |
| [路线图](ROADMAP.md) · [变更日志](CHANGELOG.md) | 产品方向和版本说明 |
| [贡献](CONTRIBUTING.md) · [安全](SECURITY.md) | 如何贡献和报告漏洞 |

## 开发

```bash
pnpm lint               # ESLint + typescript-eslint
pnpm typecheck          # 严格 TypeScript，ESM，src + tests
pnpm test               # 构建包 + Vitest：单元、集成、MCP stdio、CLI 端到端
pnpm check:links        # 文档中的相对链接
pnpm audit:deps         # 依赖清单 + pnpm audit
pnpm release:check      # lint、typecheck、test、链接与依赖审计
pnpm release:pack       # 本地 tarball、发布说明、SHA256SUMS 和 manifest（不发布）
pnpm contract:print     # 有意变更后重新生成 docs/protocol/mcp-v0.json
pnpm contract:print:v1  # 重新生成 docs/protocol/mcp-v1.json
pnpm contract:openapi:print  # 重新生成 docs/protocol/openapi-v1.json
```

测试完全在本地运行并使用临时目录，不需要外部服务。

## 许可证

MIT —— 见 [LICENSE](LICENSE)。MemoriuM 是一个独立项目，受 Engram 与 Cognitum/LAM Lab 思路启发，与二者均无关联。“MemoriuM” 是项目名称；代码、包和 CLI 二进制使用 `memorium`。
