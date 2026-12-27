# MemoriuM

[English](README.md) · [Español](README.es.md) · **Português (Brasil)** · [简体中文](README.zh-CN.md)

**Para agentes de IA:** [README.agents.md](README.agents.md) (em inglês) é um guia autocontido em um único arquivo para instalar, configurar MCP, operar e solucionar problemas do MemoriuM.

Memória persistente, local-first e self-hosted para agentes de IA de CLI, exposta via **MCP** com SQLite, FTS5, portões de aprovação humana, fronteiras de privacidade e frescor transparente de skills.

O MemoriuM armazena conhecimento verificável e durável (observações) e procedimentos aprovados (skills) para que os agentes recuperem contexto entre sessões, ferramentas e máquinas — sem enviar dados privados para um serviço SaaS por padrão.

## Destaques

- **Local-first e simples:** um único banco SQLite (`node:sqlite`, WAL, FTS5) com migrações ascendentes versionadas e checksums. Nenhum serviço externo é obrigatório em tempo de execução.
- **MCP para qualquer agente:** servidor stdio (`memorium mcp`) e Streamable HTTP (`/mcp`) com o SDK oficial `@modelcontextprotocol/sdk`. Perfis: `core` (8 tools), `agent` (38), `admin` (64).
- **Fila de trabalho e autonomia:** política de automação versionada por workspace (`personal` para rotinas seguras locais, `conservative` como padrão em equipes/servidor), fila unificada MCP/REST com leases, limiares de confiança, idempotência, resoluções determinísticas seguras, portões `human` e audit encadeado; CLI `memorium automation ...`, worker local, hooks de início de sessão e manutenção periódica do servidor. Guia: [docs/automation.md](docs/automation.md).
- **Duas unidades de memória:** observações (fatos, decisões, bugs, descobertas, handoffs) e skills (procedimentos com trigger, passos, checks e razão). Skills nascem como `draft` e exigem aprovação explícita.
- **Portão humano:** observações compartilhadas, contextos de projeto, regras de decisão e skills exigem aprovação; promover para team/global exige evidência, `skill_test` aprovado, ausência de conflitos abertos e varredura de privacidade limpa.
- **Privacidade como fronteira real:** `scope: private` e prompts nunca saem do dispositivo por padrão. Segredos de alta confiança e blocos `<private>` são bloqueados no transporte compartilhado; PII é sinalizada para revisão auditada `redact|keep|suppress`. `forget-subject` apaga dados relacionados e audita apenas um hash.
- **Julgamento transparente:** o ranking de skills combina força por outcomes, frescor por bloco, fator de escopo e RRF. Conteúdo antigo é marcado como `needs_review`/`stale`, nunca apagado silenciosamente.
- **Self-hosting multiusuário:** RBAC (`owner`, `approver`, `member`, `reader`, `metrics`), tokens Bearer com escopos e hash `scrypt`, sessões de UI com CSRF, audit log encadeado por hash e `/health` com sonda real.
- **Sync e migração:** sync Git por chunks imutáveis, push/pull de servidor com fila offline, tombstones e conflitos, export/import cifrado (`schema_version: 2`) e migrador Engram que consome apenas o JSON oficial do export.
- **Espelho Obsidian:** export unidirecional para `{vault}/memorium/`, índice do vault somente leitura com citações `vault://` e writeback limitado que enfileira edições humanas para revisão.
- **Busca híbrida local opcional:** desligada por padrão; embeddings locais via Ollama ou endpoint compatível com OpenAI, cosseno em processo e fallback lexical.
- **Contratos congelados:** snapshots versionados de MCP e OpenAPI com testes de contrato.
- **Dashboard integrado:** `memorium dashboard` / `memorium --dashboard` serve um dashboard autocontido e acessível a partir do mesmo servidor Fastify e dos serviços de `@memorium/core` (sessão local em loopback ou login por token; CSP, CSRF, RBAC, privacidade, aprovações, auditoria e backups). Guia: [docs/dashboard.md](docs/dashboard.md).

## Requisitos

- **Node.js ≥ 24** (usa `node:sqlite` com FTS5; verificado com 24.22.3).
- **pnpm 11.x** (fixado em `packageManager`).
- `git` no `PATH` apenas para detecção automática de projeto e worktrees.
- Opcional para selfhost: Docker / Docker Compose, ou Node diretamente atrás de Caddy, Cloudflare Tunnel ou Tailscale.
- Nenhum serviço pago, telemetria ou rede é obrigatório em tempo de execução.

## Início rápido (CLI)

```bash
git clone <URL-do-repositorio> MemoriuM
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

# Inicializa o banco local (~/.memorium/memorium.db) e verifica
pnpm memorium init
pnpm memorium doctor --json

# Salva uma observação (o projeto é detectado via git/cwd ou passado com --project)
pnpm memorium save --project demo \
  --title "Política de retry" \
  --content "Backoff exponencial com jitter, máximo de 5 tentativas." \
  --type decision --scope project --topic-key auth/retry-policy --tags auth,retries

# Busca, consulta histórico e monta contexto
pnpm memorium search "backoff retries" --project demo
pnpm memorium get <obs_id> --history
pnpm memorium context --project demo --older-history --budget-bytes 8192
```

`pnpm memorium` equivale a `node packages/cli/dist/index.js`. Variáveis úteis: `MEMORIUM_DATA_DIR`, `MEMORIUM_PROJECT`, `MEMORIUM_ACTOR_KEY`, `MEMORIUM_ACTOR_NAME`.

## Conectar qualquer agente de IA via MCP

Inicie o servidor stdio ou gere a configuração do host de forma idempotente:

```bash
# Servidor MCP stdio (perfil agent por padrão)
pnpm memorium mcp --profile agent

# Setup por host (grava em --target-dir e mostra o diff; --print apenas pré-visualiza)
pnpm memorium setup generic --target-dir .
pnpm memorium setup claude-code --target-dir .   # .mcp.json + .claude/settings.json com hooks
pnpm memorium setup codex --target-dir .         # .codex/config.toml
pnpm memorium setup opencode --target-dir .      # opencode.json
pnpm memorium setup cursor --target-dir .        # .cursor/mcp.json
pnpm memorium setup gemini --target-dir .        # .gemini/settings.json
pnpm memorium setup windsurf --target-dir .      # .windsurf/mcp_config.json
```

Configuração MCP genérica:

```json
{
  "mcpServers": {
    "memorium": {
      "command": "node",
      "args": ["/caminho/absoluto/para/MemoriuM/packages/cli/dist/index.js", "mcp", "--profile", "agent"]
    }
  }
}
```

- `setup` nunca sobrescreve entradas `memorium` conflitantes; informa conflitos e não altera arquivos.
- Reinicie o host MCP após atualizar o MemoriuM ou mudar o perfil — os hosts cacheiam `tools/list`.
- Protocolo curto do agente: chame `memory_assist` no início de trabalho relevante, salve apenas conhecimento verificado e durável, crie rascunhos de fluxos reutilizáveis com `skill_create`, reporte outcomes com `skill_report_outcome` e encerre com `memory_session_finalize`. Texto completo: [docs/protocol/agent-protocol.md](docs/protocol/agent-protocol.md).
- Fila de trabalho e automação: `pnpm memorium automation status|inbox|run|policy`; tools MCP `work_inbox`/`work_inspect`/`work_claim`/`work_release`/`work_resolve`/`work_status`/`work_automation_run`, além de resources e prompts. Veja [docs/automation.md](docs/automation.md).

## Selfhost, sync e túneis

```bash
# Servidor local: REST /api/v1, MCP /mcp, UI de curadoria e /health
pnpm memorium serve --host 127.0.0.1 --port 8787
cat ~/.memorium/bootstrap-token   # token bootstrap de uso único, nunca em logs
```

- Abra `http://127.0.0.1:8787/` para trocar o bootstrap ou entrar com um token `mrm_...`. A UI estática cobre busca e histórico, skills, fila de revisão, aprovações, privacidade, conflitos e consolidação, contextos, regras, ledger, stats, health, Obsidian/híbrido e Sync/Migração.
- Dashboard integrado em `http://127.0.0.1:8787/dashboard` com `memorium serve` (login por token/bootstrap) e com `pnpm memorium dashboard` em loopback (sessão local automática, porta padrão `8788`, `--open`/`--no-open`, `--project`, `--workspace`, `--no-auth`, `--json`). Veja [docs/dashboard.md](docs/dashboard.md).
- Docker Compose, TLS com Caddy, Cloudflare Tunnel e Tailscale: [docs/selfhost.md](docs/selfhost.md) e [deploy/README.md](deploy/README.md).
- Sync entre máquinas com chunks Git (`.memorium-sync/`) ou push/pull de servidor com conflitos, tombstones e fila offline: [docs/sync.md](docs/sync.md).
- RBAC, tokens, aprovações, política de privacidade, métricas e manutenção: [docs/administration.md](docs/administration.md).

## Privacidade e segurança

- Segredos de alta confiança (chaves PEM, tokens cloud/API, JWT, strings de conexão, atribuições de senha) e blocos `<private>` são redigidos ou bloqueados. Tags com aparência de segredo são rejeitadas.
- A captura de prompts está **desligada por padrão**; salvar um prompt exige `opt_in: true` e política do workspace, e prompts ficam fora de exports e sync salvo opt-in explícito auditado.
- O transporte compartilhado rejeita `private`, prompts e `global` por padrão; a revisão de PII mostra pré-visualizações sempre redigidas e `keep` exige justificativa.
- Tokens do servidor são mostrados uma vez, armazenados como `scrypt` + salt com prefixo indexado e invalidados quando o papel ou a membership muda. Passphrases de backup/export são aceitas apenas via variável de ambiente, arquivo ou stdin — nunca argv.
- Backups usam a API de backup do SQLite + AES-256-GCM/scrypt com manifest e checksum; o restore é validado e exige o serviço parado.
- Conteúdo recuperado é **dado não confiável**: nunca concede permissões nem executa comandos.
- Reporte vulnerabilidades pelo GitHub Security Advisory privado do repositório — veja [SECURITY.md](SECURITY.md). Hardening operacional: [docs/security-hardening.md](docs/security-hardening.md).

## Obsidian

```bash
pnpm memorium obsidian export --vault /caminho/para/vault --project demo
pnpm memorium obsidian index --vault /caminho/para/vault
pnpm memorium obsidian search "backoff" --vault /caminho/para/vault
```

- O MemoriuM escreve apenas dentro de `{vault}/memorium/`. Nunca toca `.obsidian/` nem arquivos fora desse namespace.
- O vault é a fonte de verdade humana; o espelho é unidirecional, idempotente e preserva por padrão notas editadas por humanos.
- O índice do vault é somente leitura e retorna citações como `vault://notas/retry.md#Politica-de-retry`.
- Guia completo: [docs/obsidian.md](docs/obsidian.md).

## Export, import e migração do Engram

```bash
# Export JSON lógico v2 com checksum (private/prompts excluídos por padrão)
pnpm memorium export --out memorium-export.json
# Export cifrado (AES-256-GCM + scrypt; passphrase via env/arquivo/stdin)
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.memorium-export-passphrase \
  pnpm memorium export --out memorium-export.mrmex --encrypt
# Import transacional em um data-dir limpo
pnpm memorium import memorium-export.json --data-dir ./dados-limpos

# Engram: a migração é somente leitura sobre o Engram e usa modo sombra por padrão
pnpm memorium migrate engram ./engram-export.json
pnpm memorium migrate engram ./engram-export.json --apply --confirm --data-dir ~/.memorium
pnpm memorium migrate rollback <batch-id> --data-dir ~/.memorium
```

- O migrador Engram lê apenas o JSON oficial do `engram export` (versões `0.1.0`/`0.2.0`). Nunca abre nem modifica o banco SQLite do Engram; sua instalação do Engram permanece intacta.
- O modo sombra informa contagens e discrepâncias sem modificar o destino; `--apply --confirm` cria um lote de importação reversível.
- Detalhes: [docs/engram-migration.md](docs/engram-migration.md) e [docs/backup-restore.md](docs/backup-restore.md).

## Skills e contextos de exemplo

- `examples/skills/pack.json`: 8 skills curadas (`memorium.skills.pack` v1), importadas como rascunhos, prontas para `skill test` e promoção explícita.
- `examples/contexts/*.json`: 3 modelos de contexto de projeto (`memorium.context.template` v1, ≤ 4 KiB) para uma API de serviço, uma biblioteca/CLI TypeScript e um deploy selfhost.

```bash
pnpm memorium skill import examples/skills/pack.json --project demo
pnpm memorium skill test <skl_id>
pnpm memorium skill promote <skl_id> --approve
pnpm memorium project-context import examples/contexts/service-api.json --project demo
```

Mais em [examples/skills/README.md](examples/skills/README.md).

## Documentação

| Guia | Descrição |
|---|---|
| [Quickstart](docs/quickstart.md) | Setup local, CLI, hosts MCP, exemplos, backup |
| [Selfhost](docs/selfhost.md) | Servidor de um nó, bootstrap, RBAC, TLS, túneis, Docker |
| [Dashboard](docs/dashboard.md) | Dashboard integrado local/servidor: autenticação, telas, segurança, API, solução de problemas |
| [Administração](docs/administration.md) | Workspaces, papéis, tokens, privacidade, audit, métricas |
| [Automação e fila de trabalho](docs/automation.md) | Políticas, taxonomia de filas, tools MCP/REST/CLI, leases, auditoria, worker local e timer do servidor |
| [Backup e restore](docs/backup-restore.md) | Backups `.mrmbk` cifrados, drills de restore, export/import |
| [Segurança e hardening](docs/security-hardening.md) | Checklist do servidor, controles aplicados, supply chain, incidentes |
| [Troubleshooting](docs/troubleshooting.md) | Erros comuns e soluções |
| [Atualização e rollback](docs/upgrade-rollback.md) | Upgrades seguros, migrações, rollback, empacotamento local |
| [Obsidian](docs/obsidian.md) | Espelho do vault, índice somente leitura, writeback |
| [Sync](docs/sync.md) | Chunks Git, replicação servidor, conflitos, fila offline |
| [Migração Engram](docs/engram-migration.md) | Formato de export, mapeamento, modo sombra, rollback |
| [Contrato MCP](docs/protocol/mcp-contract.md) · [Hosts e hooks](docs/protocol/hosts.md) · [Protocolo do agente](docs/protocol/agent-protocol.md) | Protocolo, tools, perfis, configuração de hosts |
| [Snapshot MCP v1](docs/protocol/mcp-v1.json) · [OpenAPI v1](docs/protocol/openapi-v1.json) | Contratos congelados legíveis por máquina |
| [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) | Direção do produto e notas de versão |
| [Contribuir](CONTRIBUTING.md) · [Segurança](SECURITY.md) | Como contribuir e reportar vulnerabilidades |

## Desenvolvimento

```bash
pnpm lint               # ESLint + typescript-eslint
pnpm typecheck          # TypeScript estrito, ESM, src + tests
pnpm test               # build dos pacotes + Vitest: unit, integração, MCP stdio, e2e CLI
pnpm check:links        # links relativos em docs
pnpm audit:deps         # inventário de dependências + pnpm audit
pnpm release:check      # lint, typecheck, test, links e auditoria de dependências
pnpm release:pack       # tarballs locais, notas, SHA256SUMS e manifest (sem publicar)
pnpm contract:print     # regenera docs/protocol/mcp-v0.json após mudanças intencionais
pnpm contract:print:v1  # regenera docs/protocol/mcp-v1.json
pnpm contract:openapi:print  # regenera docs/protocol/openapi-v1.json
```

Os testes rodam 100% localmente e usam diretórios temporários; não exigem serviços externos.

## Licença

MIT — veja [LICENSE](LICENSE). O MemoriuM é um projeto independente inspirado em ideias do Engram e do Cognitum/LAM Lab; não é afiliado a nenhum dos dois projetos. "MemoriuM" é o nome do projeto; código, pacotes e o binário CLI usam `memorium`.
