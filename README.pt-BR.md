# MemoriuM

[English](README.md) · [Español](README.es.md) · **Português (Brasil)** · [简体中文](README.zh-CN.md)

**Memória persistente que seus agentes possuem de verdade.** Memória
local-first e self-hosted para agentes de IA de CLI via **MCP**:
observações verificáveis e skills aprovadas, em um único banco SQLite na
sua máquina. Sem nuvem, sem lock-in.

**Para agentes de IA:** [README.agents.md](README.agents.md) (em inglês) é
o guia autocontido em um único arquivo para instalar, configurar MCP, operar
e resolver problemas do MemoriuM.

## O que inclui

- **Duas unidades de memória** — observações (fatos, decisões, bugs,
  handoffs) e skills (procedimentos com trigger, passos, checks e porquê).
  Skills nascem como rascunho e precisam de aprovação explícita.
- **MCP para qualquer agente** — stdio (`memorium mcp`) e Streamable HTTP
  (`/mcp`) com o SDK oficial. Perfis: `core` (8 tools), `agent` (44),
  `admin` (69). Setup de host em um comando para Claude Code, Codex,
  OpenCode, Cursor, Gemini e Windsurf.
- **Painel local** — `memorium dashboard` serve um painel autocontido
  (Hoje, Caixa de entrada, Memória, Skills e regras, Sistema) com tema
  claro/escuro, espanhol/inglês, desktop e mobile, sem recursos externos.
  ([docs](docs/dashboard.md))
- **Fila de trabalho agêntica** — caixa unificada de nove filas com leases,
  políticas de automação versionadas, resolução determinista com evidência,
  portas só-humanas e auditoria encadeada. CLI:
  `memorium automation status|inbox|run|policy`. ([docs](docs/automation.md))
- **Humanos no loop** — compartilhar e promover exige aprovação e
  evidência; o antigo é marcado `needs_review`/`stale`, nunca apagado em
  silêncio.
- **Privacidade como fronteira** — o scope `private` e os prompts não saem
  do dispositivo por padrão; segredos de alta confiança são bloqueados no
  transporte compartilhado. O recuperado é dado não confiável: não concede
  permissões.
- **Local-first e chato** — um único banco SQLite (`node:sqlite`, WAL,
  FTS5), migrações versionadas, busca híbrida local opcional, sem serviço
  externo, telemetria nem API paga em tempo de execução.
- **Self-hosting** — RBAC, tokens com scope hasheados, sessões de UI com
  CSRF, backups criptografados, sync Git/servidor com retry offline e
  migrador do Engram que só lê o export JSON oficial.
- **Espelho Obsidian** — export de mão única para `{vault}/memorium/` e
  índice do vault somente leitura com citações `vault://`.

## Início rápido

Precisa de **Node.js ≥ 22 LTS** e **pnpm 11.x**.

```bash
git clone https://github.com/eSagraAI/MemoriuM.git
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

pnpm memorium init
pnpm memorium doctor --json
pnpm memorium dashboard        # painel local no seu navegador
pnpm memorium mcp --profile agent
```

Salvar e lembrar pelo CLI:

```bash
pnpm memorium save --project demo --title "Retry policy" \
  --content "Exponential backoff with jitter, max 5 attempts." \
  --type decision --scope project
pnpm memorium search "backoff retries" --project demo

# Salvamento rápido de uma linha: o título é derivado do texto
pnpm memorium save "Política de retry: backoff exponencial com jitter, máximo 5 tentativas."
```

A saída da CLI usa inglês por padrão, a menos que o locale do sistema seja espanhol. Escolha o idioma de forma determinística com a flag global `--lang en|es` ou a variável `MEMORIUM_LANG` (`--help`, `doctor`, `search`, `save` e `init` são localizados; a saída JSON não muda).

Guia completo: [docs/quickstart.md](docs/quickstart.md). Última release:
[github.com/eSagraAI/MemoriuM/releases](https://github.com/eSagraAI/MemoriuM/releases)

## Documentação

[Início rápido](docs/quickstart.md) ·
[Painel](docs/dashboard.md) ·
[Automação](docs/automation.md) ·
[Self-hosting](docs/selfhost.md) ·
[Administração](docs/administration.md) ·
[Backup e restauração](docs/backup-restore.md) ·
[Endurecimento](docs/security-hardening.md) ·
[Atualização e rollback](docs/upgrade-rollback.md) ·
[Obsidian](docs/obsidian.md) ·
[Sync](docs/sync.md) ·
[Migração do Engram](docs/engram-migration.md) ·
[Contrato MCP](docs/protocol/mcp-contract.md) ·
[Hosts e hooks](docs/protocol/hosts.md) ·
[Protocolo de agente](docs/protocol/agent-protocol.md) ·
[Problemas frequentes](docs/troubleshooting.md) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[Contribuir](CONTRIBUTING.md) · [Segurança](SECURITY.md)

## Desenvolvimento

```bash
pnpm lint
pnpm typecheck
pnpm test               # unit, integração, MCP stdio, CLI e2e — tudo local
pnpm release:check      # lint, typecheck, tests, links, auditoria de deps
```

## Licença

**MIT** — veja [`LICENSE`](LICENSE). MemoriuM é um projeto independente
inspirado em ideias do Engram e do Cognitum/LAM Lab; não é afiliado a
nenhum. "MemoriuM" é o nome do projeto; código, pacotes e o binário CLI
usam `memorium`.
