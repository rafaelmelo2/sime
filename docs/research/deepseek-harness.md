# DeepSeek Harness: verificação e avaliação para o sime

Data da pesquisa: 10/12/2026. Fase 0, tema "harnesses de agente".
Repositório lido: clone raso em `/tmp/claude-1000/s/599110145582/scratchpad/repos/deepseek-harness`
(HEAD `da0d984`, commit de 05/12/2026). Nada foi instalado nem executado de lá.
Caminhos abaixo são relativos a essa raiz. "Fato" = lido no repositório ou na página citada.
"Inferência" = conclusão minha.

## 1. A SPEC §15 está certa?

| Afirmação da SPEC | Resultado | Fonte |
|---|---|---|
| O repositório existe | Fato: existe, público, `deepseek-ai/deepseek-harness` | https://github.com/deepseek-ai/deepseek-harness |
| TypeScript | Fato (monorepo pnpm com ~435 pacotes e ~251 mil linhas de `.ts` fora de testes). Há também SDK Python em `python/` e código nativo em `native/` | `pnpm-workspace.yaml`, pasta `packages/`, `python/`, `native/` |
| Cordis | Fato, com ressalva: o Cordis é **vendorizado** (fork próprio em `vendor/cordis`, pacote `@deepseek-ai/cordis`), não a dependência upstream | `vendor/cordis/package.json`, `docs/cordis-primer.md:5`, `packages/core/agent-loop/package.json` |
| Arquitetura orientada a plugins | Fato: "Everything is a plugin" | `README.md:5`, `docs/architecture.md:9-11` |
| Licença MIT | Fato (Copyright 2026 DeepSeek). Dependências de terceiros listadas à parte | `LICENSE`, `THIRD_PARTY_NOTICES.md` |
| Developer preview | Fato: "THERE WILL BE COMPATIBILITY-BREAKING CHANGES" | `README.md` seção "Developer preview" |
| `docs/architecture.md`, `docs/development.md`, `SAFETY.md` existem | Fato, os três existem | arquivos na raiz e em `docs/` |
| Sem auditoria de segurança | Fato: "has not undergone a security audit and must not be treated as secure or production-ready" | `SAFETY.md` |

O que a SPEC **não** diz e muda a avaliação:

- **Não é um harness de terminal.** Os perfis entregues são `web`, `headless`, `sdk`, `sdk-minimal` e `acp`
  (`docs/architecture.md:17,43`). O app principal é uma UI web em `127.0.0.1:3080` (`README.md`, seção Run),
  mais um app desktop Electron (`apps/desktop`). Não encontrei TUI em `apps/` nem `packages/`.
  O modo mais próximo de CLI é `headless` (executor de um disparo) e `acp`.
- **Exige Node `^24.22.3 || >=26.13.1` e pnpm 11** (`package.json:7-9`). Não há suporte a Bun declarado: não verificado.
- **Tamanho:** 313 MB de checkout raso, lockfile de 1,4 MB, 561 entradas em `docs/dependency-catalog.json`,
  versão `0.1.5-rc.1` (mesmo arquivo). É um produto grande, não uma biblioteca pequena.
- **Estrelas e atividade:** a página mostra "293k estrelas, 36,8k forks, 30.859 commits". Outras fontes
  divergem (95 mil em dois dias, 227,9 mil em um diretório). **Não verificado de forma independente**; não use
  o número como argumento. Atividade: último commit do clone em 05/12/2026, 5 dias antes de hoje (fato). Frequência de
  commits e de releases: não verificada (clone raso).
- Notícias e guias terceiros confirmam o básico: https://thenewstack.io/deepseek-harness-open-source-plugins/ e
  https://www.infoq.com/news/2026/08/deep-seek-harness (resultados de busca; páginas não lidas por inteiro).

## 2. Componentes da §15, um a um

| Componente | Como funciona (fato) | Onde se confirma |
|---|---|---|
| Agent loop | Um **step** = uma requisição ao modelo + as ferramentas que ela chama. Um **turn** = zero ou mais steps. Fluxo: `turn/start`, claim da entrada, montagem do prompt, `agent/pre-step` (pode aceitar, reescrever ou rejeitar), `step/start`, stream, `tool/call` passando por `tools/pre-execute`, `tools/execute`, `tools/post-execute`, `step/end`, repete enquanto houver ferramenta pendente ou entrada nova. Falha registra resultados de ferramenta ausentes. | `docs/architecture.md:85-128`; código em `packages/core/agent-loop/src/index.ts` (36 KB), `agent.ts`, `inbox.ts` |
| Subagentes | API unificada `startActivation`. Backends: filho em processo (spawn ou fork), e **externos** (`subagent-codex`, `subagent-claude-code`, `subagent-acp`, `subagent-dsh-sdk`). Limite de concorrência e de profundidade (`SubagentCapacity`, `depthLimit`), saída com schema, preset por filho. Há também Agent Teams com quadro de tarefas compartilhado. | `docs/subsystems/subagent.md`, `docs/subsystems/agent-team.md`, `packages/subagent/*` |
| Tool registry | `ToolDefinition` = schema + saída canônica obrigatória (JSON Schema) + `execute(args, exec)` com `AbortSignal`. Registro com escopo por agente. Pipeline protegido com eventos `tools/pre-execute`, `tools/execute`, `tools/post-execute`. Há um registro nativo e um registro PTC (chamada programática de ferramentas). | `docs/subsystems/tools.md`, `packages/core/tools/src/pipeline.ts` (41 KB), `registry.ts`, `packages/core/tool-registry-ptc` |
| System prompt assembly | Seções registradas por provedores com ordem numérica (ex.: `TOOL_EDIT` 1300, `TOOL_APPLY_PATCH` 1350, `TOOL_GLOB` 1400). Cada montagem captura os valores, e depois de compactação o cabeçalho é reconstruído. | `docs/subsystems/system-prompt.md`, `packages/core/system-prompt/src/index.ts`, `assembler.ts` |
| Session store | Log **append-only** de eventos, é a fonte da verdade; o histórico do modelo é derivado (`deriveMessages()`). Persistência plugável: JSONL (com zstd) e **SQLite**. Migrações versionadas `v0` a `v4`. Fork e resume a partir de prefixo do log. Regra: "Model-visible means logged". | `docs/architecture.md:130-138`, `docs/subsystems/session.md`, `packages/session/session-persistence-jsonl`, `session-persistence-sqlite/src/sqlite.ts` |
| Eventos | Três domínios: eventos de sessão (duráveis), `agent/*` (ao vivo) e de capacidade (`fs/*`, `tools/*`, `telemetry/*`). Modos de despacho do Cordis: `emit`, `waterfall`, `parallel`, `serial`, `bail`. Existe telemetria OpenTelemetry. | `docs/architecture.md:69-81`, `docs/cordis-primer.md`, `docs/event-producer-consumer.md`, `packages/session/session-telemetry-otel` |
| Model adapters | Serviço `ctx.llm` com vocabulário de mensagens e stream, adaptador por plugin. Adaptadores: `llm-deepseek` (rota direta), `llm-pi-ai` (multi-provedor via catálogo pi-ai, gateways OpenAI-compatíveis e servidores self-hosted), política de retry (`llm-retry`), medidor de tokens. Replay de metadados nativos por provedor quando o modelo é o mesmo. | `docs/subsystems/llm-streaming.md`, `packages/llm/llm/src/index.ts` (52 KB), `packages/llm/llm-pi-ai/README.md:12` |
| Plugins | Plugin Cordis = função ou `Service` com `inject` e `apply(ctx)`. Registros são efeitos reversíveis (`ctx.effect`, `ctx.on`) que se desfazem ao descarregar. Plugin Manager e mercado de plugins (`plugin-market`), instalação via `dsh plugin`. | `docs/cordis-primer.md`, `packages/boot/plugin-manager`, `packages/boot/plugin-market` |
| Profiles e bundles | **Profile** = composição nomeada (lista de bundles + `cordis.patch.yml` do usuário). **Bundle** = formato de distribuição de linhas de config Cordis e do código que montam. Camadas aplicadas em ordem: bundles do perfil, patch do perfil, patch do home, `--patch`. `dsh --profile web --dump-config` imprime a árvore. | `docs/architecture.md:13-39`, `packages/bundle/base/README.md`, `packages/boot/app-boot` |
| Sandbox | Costura `ctx.sandbox` que embrulha o argv do subprocesso numa política de efeitos em arquivo. Modos `read-only`, `workspace-write`, `danger-full-access`. Backends: **Linux bwrap/Landlock**, macOS Seatbelt, Windows ACL com token restrito, e remoto via SSH. Relata `enforcement: 'full' | 'partial'`. **Rede e visibilidade de processos ficam fora do vocabulário do sandbox.** | `docs/subsystems/sandbox.md`, `packages/sandbox/sandbox-local`, `packages/shell/bash-sandbox` |
| Aprovação | `ctx.approval` com cadeia de "answerers"; resultado fechado e fail-closed (`allowed-once`, `rejected`, `cancelled`, `unavailable`); política por sessão `ask` ou `never` registrada no log; eventos de auditoria `approval/asked` e `approval/decided`. Também há presets de permissão. | `docs/subsystems/approval.md`, `docs/subsystems/permission-presets.md`, `packages/interaction/user-approval` |
| Compactação | Capacidade opcional (`ctx.compaction`), fora do loop. Eventos `compaction/start`, `compaction/summary`, `compaction/end` com **lock registrado no log** (crash vira lock órfão detectável). Backend `compaction-basic` com `thresholdRatio`. O resumo entra como `user/message` que substitui um intervalo. Há ainda offload de imagens e poda de resultados de ferramenta. | `docs/subsystems/compaction.md`, `packages/compaction/compaction-basic/src/config.ts`, `compaction-tool-result-pruner`, `compaction-image-offload` |
| Streaming | Frames `agent/assistant-stream` (start, chunk, end) são locais ao processo; o loop confirma a mensagem completa como um único evento durável antes do frame final. O stream compacto vai embutido no `assistant/message`. Tentativas falhas ou canceladas ficam em `assistant/attempt`. | `docs/architecture.md:112,132`, `packages/core/agent-loop/src/assistant-stream.ts`, `packages/llm/llm/src/assistant-stream.ts` |
| SDK | SDK TypeScript e SDK Python. O Python empacota o `dsh` como wheel de runtime e lança `dsh --profile sdk` (JSON-RPC). | `docs/architecture.md:43,47`, `packages/sdk`, `python/` |
| Comunicação entre agentes | Controles de subagente (identidade, mensagens, descoberta, interrupção, espera de inbox) e Agent Teams com política de tarefas. | `docs/architecture.md:148`, `packages/subagent/tool-subagent-control` |
| Cancelamento e recuperação | `Agent.cancel(cause, { keepInbox })`; ferramentas recebem `AbortSignal` e devem terminar só em quiescência; o executor não abandona a promise nem consegue matar código do mesmo processo. Reparo de cauda interrompida do log, passos falhos registram resultados ausentes. | `packages/core/agent/src/runtime-types.ts:213`, `docs/architecture.md:126`, `docs/subsystems/tools.md` |

Também presentes e úteis para comparar com a SPEC §11: edição por patch (`packages/fs/fs-patch`, `packages/fs/tool-fs/src/apply-patch.ts`),
editor str-replace (`tool-str-replace-editor`), MCP (`packages/mcp/mcp-client`, `mcp-manager`), LSP (`packages/lsp`),
skills (`packages/skill`), plano e todo (`packages/plan`, `todo`), jobs em segundo plano, agendador, workflow, memória de contexto.

## 3. Funciona com modelo local por servidor OpenAI-compatível?

Sim, em tese, pela rota `llm-pi-ai`. Fato:

- O pacote roteia para "OpenAI-compatible gateways, or self-hosted servers" e permite declarar rota própria sem código
  (`packages/llm/llm-pi-ai/README.md:12`; exemplos com `api: openai-completions` nas linhas 66 e 118).
- Para endpoints Chat Completions self-hosted há `thinkingTokenBudgetField` e `vllmPriority`, ou seja,
  vLLM foi considerado explicitamente (`README.md:142`).
- Descoberta de modelos por `GET {baseURL}/models` (`README.md:150`).
- Limitação: rota sem credencial ainda exige uma chave placeholder ou header `Authorization`,
  porque a implementação OpenAI-compatível do pi-ai exige (`README.md:307`).
- Não encontrei menção a llama.cpp server no pacote. Funcionar com ele é inferência (protocolo Chat Completions padrão), **não testado**.

Não verificado, e crítico para o sime: se o harness funciona bem com modelos de 4 a 9 B parâmetros. O prompt montado
(muitas ferramentas, seções, skills) e o formato de tool call foram desenhados para a API da DeepSeek e modelos de fronteira.
Nenhum benchmark do repositório mede modelo pequeno local (pasta `benchmarks/` não analisada a fundo).
Inferência: o custo de tokens do prompt base e a tolerância a chamadas de ferramenta malformadas seriam os pontos de dor com 4 GB de VRAM.

## 4. As três opções da §15

| Critério | 1. Usar como base | 2. Reaproveitar componentes | 3. Arquitetura própria inspirada |
|---|---|---|---|
| Maturidade | Developer preview, `0.1.5-rc.1`, quebra de compatibilidade avisada (`README.md`, `package.json`/`dependency-catalog.json`) | Mesma instabilidade, mas só nos trechos que você escolher; pacotes são acoplados ao Cordis | Você controla, mas começa do zero |
| Atividade | Alta (commit de 5 dias atrás, repositório grande). Estrelas não verificadas | Idem | n/a |
| Dependências | Node 24+, pnpm 11, Cordis vendorizado, ~561 pacotes no catálogo, Electron, Python SDK | Os pacotes `@deepseek-ai/dsh-*` se ligam por serviços Cordis (`ctx.llm`, `ctx.tools`, `ctx.sessions`, `docs/architecture.md:57-65`) e por pacotes irmãos (`agent-loop/package.json` lista `dsh-session`, `dsh-llm`, `dsh-tools`, `cordis`, ainda que como devDependencies). Extrair um componente isolado exige levar o ecossistema | Escolha livre (Bun, poucas dependências) |
| Licença | MIT, compatível com open source | MIT permite copiar trechos com aviso de copyright | Sem restrição |
| Segurança | Sem auditoria; SAFETY.md pede VM descartável; sandbox sem rede nem processos; plugins de terceiros executam com os privilégios do processo | Pode-se copiar o desenho de sandbox e aprovação, não a garantia | Responsabilidade sua, mas superfície menor |
| Aderência local-first | Não foi projetado para 4 GB de VRAM; sem Model Manager, sem escalonamento por tarefa, sem TUI | Ideias servem; código não resolve o núcleo do sime (Model Manager, escalonamento) | Total |
| Esforço | Baixo no começo, alto para adaptar o que o sime tem de único | Médio | Alto, mas é o próprio produto |

**Conclusão técnica (inferência):** usar como base (opção 1) é a pior combinação: herda o peso (web, Electron, mercado de plugins)
e a instabilidade, e o diferencial do sime (Model Manager em 4 GB, especialistas pequenos, escalonamento, validação determinística)
não existe lá. Reaproveitamento de **código** (opção 2) é caro porque tudo é Cordis. A opção 3, copiando **desenho**, é a melhor:
o repositório é um excelente material de referência, com licença que permite copiar trechos pontuais.

Padrões do DSH que valem copiar como ideia, com a fonte:

1. Log de sessão append-only como fonte da verdade, histórico do modelo derivado, "model-visible means logged" (`docs/architecture.md:136`).
2. Compactação com lock registrado no log e resumo que substitui intervalo (`docs/subsystems/compaction.md`).
3. Aprovação fail-closed com resultado fechado, política `ask` ou `never` no log (`docs/subsystems/approval.md`).
4. Sandbox com `enforcement: 'full' | 'partial'` informado, sem fingir garantia (`docs/subsystems/sandbox.md`).
5. Tabela "onde entra comportamento novo" por ponto de extensão (`docs/architecture.md:154-175`).
6. Saída de ferramenta com schema obrigatório e projeção explícita do que o modelo vê (`docs/subsystems/tools.md`).
7. Subagente como interface com backends variados, inclusive externos como Codex e Claude Code (`docs/subsystems/subagent.md`). Interessa ao escalonamento do sime para a nuvem.

Pontos de atenção de segurança observados (fato): `SAFETY.md` afirma que sandbox e aprovação "não garantem isolamento";
o sandbox cobre efeitos em arquivo, não rede (`docs/subsystems/sandbox.md`); `packages/` inclui `computer-use`, `browser-use`,
`webhook`, `ssh`, que ampliam a superfície se alguém adotar o perfil `base` inteiro.

## 5. Dúvidas abertas

- Frequência real de releases e quantidade de contribuidores externos: não verificado (clone raso, sem API do GitHub; `gh` não está instalado).
- Estrelas: números conflitantes, não verificado.
- Funcionamento com llama.cpp server e com modelo de 4 a 9 B: não testado (instrução da tarefa proíbe rodar).
- Suporte a Bun: não verificado.
