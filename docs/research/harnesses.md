# Harnesses de agente, plugins e recomendação para o sime

Data da pesquisa: 10/12/2026. Fase 0. Complementa `docs/research/deepseek-harness.md`.
Marcação: **Fato** = lido na fonte citada. **Inferência** = conclusão minha. "Não verificado" = não consegui confirmar.
Números de estrelas vêm da página do GitHub no dia da consulta e variam; não use como critério técnico.

## 1. Comparativo

| Item | OpenAI Codex CLI | OpenCode | Aider | Claude Code | Pi (e little-coder) |
|---|---|---|---|---|---|
| Stack | Rust (`codex-rs`, crates tui, core, exec, linux-sandbox, mcp, apply-patch) com empacotamento npm | TypeScript sobre Bun (inferido de `bun.lock`, `bunfig.toml`); TUI em pacote próprio | Python (inferência; página não mostra linguagens) | Não verificado em fonte pública (produto fechado) | TypeScript em Node 22.19+; monorepo `pi-ai`, `pi-agent-core`, `pi-coding-agent`, `pi-tui` |
| Licença | Apache-2.0 | MIT | Apache-2.0 | Proprietária (código não aberto) | MIT (pi); little-coder Apache-2.0 |
| Agent loop | Loop de turnos com ferramentas, modelo via API Responses | Agentes `build` (padrão) e `plan` (somente leitura), mais subagentes `general` e `explore` | Sem loop agêntico de ferramentas: pedido, edição em formato de texto, git commit, lint e testes | Loop com ferramentas, hooks, skills, subagentes | Loop enxuto, ~1000 tokens de prompt de sistema, 4 ferramentas embutidas |
| Edição | Ferramenta `apply-patch` própria | Ferramentas de edição por agente, controladas por permissão `edit` | Formatos de edição configuráveis (diff, whole etc.; nomes exatos não confirmados na página lida) | `Edit` por troca exata de string, `Write` | `Edit` exige leitura prévia; `Write` não sobrescreve (little-coder) |
| Permissões e sandbox | Modos `read-only`, `workspace-write` (padrão), `danger-full-access`. Rede desligada por padrão em `workspace-write`. Políticas de aprovação (`on-request` etc.). Sandbox por SO: Seatbelt no macOS, bubblewrap no Linux e WSL2 | Regras ordenadas allow/ask/deny com curinga ("a última regra que casa vence"), ações `shell`, `edit`, `subagent`, `read`... Sandbox de SO: não verificado | Sem sandbox; confia no git para desfazer | Modos de permissão (`default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`), regras por ferramenta, hooks `PreToolUse`; sandbox de SO existe, detalhe não lido | Nenhum sistema de permissão: "runs with the launching user's permissions", orienta usar container |
| Contexto e compactação | Compactação do histórico (detalhe não lido) | Agente oculto `compaction` resume o histórico | **Repo map**: arquivos e símbolos em grafo de dependência com ranking, orçamento `--map-tokens` (padrão 1k) | Compactação automática e manual, CLAUDE.md, memória | Sessão em árvore, compactação; little-coder aciona a 80% da janela e pausa se liberar pouco |
| Subagentes | Não verificado na doc lida | Sim: `primary`, `subagent`, `all`; filho com contexto novo; permissão `subagent` controla quem pode lançar | Não | Sim: Markdown com frontmatter (`tools`, `model`, `permissionMode`, `maxTurns`, `isolation: worktree`); contexto novo, só o relatório volta | "Skips sub-agents": extensão, não núcleo |
| Provedor local | `--oss` cobre Ollama e LM Studio. Para llama.cpp, provedor customizado. **Chat Completions foi removido** para provedores customizados: só `wire_api = "responses"`; llama.cpp exige proxy ou build com `/v1/responses` (relatos divergentes) | Auto-descoberta de Ollama (11434), LM Studio (1234), vLLM (8000); qualquer servidor OpenAI-compatível por provedor custom. vLLM descoberto começa com ferramentas desligadas | Conecta a "most LLMs" incluindo Ollama e LM Studio; OpenAI-compatível | Fechado a modelos Anthropic; local só por proxy (não verificado) | Qualquer OpenAI-compatível via `pi-ai`; guia oficial da Hugging Face cita llama.cpp |
| TUI | ratatui (Rust) | OpenTUI (núcleo Zig, bindings TypeScript, reconciler SolidJS), migrou de Go/Bubble Tea | Terminal simples (prompt) | Não verificado em fonte pública (é comumente descrita como Ink; **inferência**) | `pi-tui`, biblioteca própria com renderização diferencial |

Fontes:
- Codex: https://github.com/openai/codex, https://raw.githubusercontent.com/openai/codex/main/codex-rs/README.md (Rust, ratatui, Landlock e seccomp no Linux, `--oss`), https://learn.chatgpt.com/docs/sandboxing.md (modos, bwrap, Seatbelt, rede), busca sobre `wire_api`: https://github.com/openai/codex/discussions/7782 e https://docs.ollama.com/integrations/codex. **Conflito:** o README do `codex-rs` cita Landlock, a doc atual cita bubblewrap no Linux; podem coexistir por versão. Não verificado qual vale hoje.
- OpenCode: https://github.com/sst/opencode (hoje `anomalyco/opencode`), https://opencode.ai/docs/agents/, https://opencode.ai/docs/providers/, TUI: https://deepwiki.com/sst/opencode/6.2-terminal-user-interface-(tui) e https://github.com/anomalyco/opentui.
- Aider: https://github.com/Aider-AI/aider, https://aider.chat/docs/repomap.html. Linguagem, número de versão e formatos de edição: não confirmados nas páginas lidas.
- Claude Code: https://code.claude.com/docs/en/sub-agents e https://code.claude.com/docs/en/permissions (documentação pública).
- Pi: https://github.com/badlogic/pi-mono. little-coder: https://raw.githubusercontent.com/itayinbarr/little-coder/main/README.md.
- Visão geral de harnesses locais: https://www.marktechpost.com/2026/09/18/best-open-source-agent-harnesses-for-local-llms-in-2026/ (ranking não lido na íntegra) e https://sebastianraschka.com/blog/2026/local-open-weight-llms-coding-harnesses.html.

### Harness focado em modelo local: o que o little-coder ensina

Fato (README do little-coder): usa Pi como dependência (não é fork) e acrescenta ~30 extensões. Técnicas relevantes ao sime:
reparo de tool call malformada (blocos com cerca, tags `<tool_call>`, JSON solto); trava de leitura que corta arquivo grande em 30 linhas;
limite de tokens de "thinking" por turno com nova tentativa sem thinking; detecção de saída vazia, alucinada ou em loop com mensagem de correção;
cartões curtos de uso de ferramenta injetados no **fim** da conversa para manter o prefixo estável em cache; `AGENTS.md` truncado a 4000 caracteres;
perfis por modelo.

Resultados que ele publica, **todos autoreportados, em um laptop de 8 GB de VRAM, com modelos e versões diferentes entre si**:
Aider Polyglot 45,56% com Qwen3.5-9B contra 19,11% do Aider puro (versão pré-Pi); Terminal-Bench 2.0 24,6% com Qwen3.6-35B-A3B e 9,2% com Qwen3.5-9B.
Inferência: servem como ordem de grandeza do que modelo pequeno entrega, **não como promessa de "qualidade perto do Opus"**.
Um artigo citado na busca (https://arxiv.org/pdf/2604.00362) afirma que o mesmo modelo pontua diferente conforme o harness (Devstral Small 2: 68% no harness do fornecedor, 56,4% no aberto); lido apenas no resumo da busca.

## 2. Plugins: Cordis contra arquitetura própria

### O que é o Cordis (fato)

- "Meta-Framework of Spatiotemporal Composability", MIT, repositório `cordiverse/cordis`, TypeScript, monorepo (https://github.com/cordiverse/cordis).
- Maturidade: o README diz "under active development. The API is not yet stable and may change without notice" e que a documentação ainda está em construção. 741 commits e ~10,2 mil estrelas no dia da consulta.
- Quem usa: a página lida tem a seção "Used by" vazia. O DeepSeek Harness usa, mas com **fork vendorizado** (`vendor/cordis`), o que indica que o upstream não bastou para eles.
  Menção ao Koishi como usuário: não verificado nesta pesquisa.
- Conceitos (via `docs/cordis-primer.md` do DeepSeek Harness): contexto como repositório de serviços, `inject` para dependências entre plugins,
  eventos tipados com cinco modos de despacho, efeitos reversíveis desfeitos ao descarregar o plugin.

### Comparação

| Critério | Cordis | Registry tipado com manifesto (próprio) |
|---|---|---|
| Atende "Everything is a Plugin" (SPEC §2, §12) | Sim, é o princípio central | Sim, em menor escala |
| Ciclo de vida, hot reload, ordem por dependência | Pronto (efeitos reversíveis, `inject`) | Você implementa: `load`, `unload`, ordem topológica simples |
| Eventos com ordem e retorno (waterfall, bail) | Pronto | Você implementa (pequeno) |
| Estabilidade da API | Declaradamente instável; DeepSeek precisou de fork | Sob seu controle |
| Curva de aprendizado e contribuição open source | Alta: paradigma próprio, docs incompletas, ecossistema de nicho | Baixa: TypeScript comum |
| Versionamento, permissões por plugin (SPEC §12) | Não vem pronto | Entra no manifesto (`version`, `permissions`, `provides`, `requires`) |
| Tipagem de ponta a ponta | Boa, por declaration merging (custo: tipos globais mutáveis) | Boa, por registry com chaves literais |
| Risco | Dependência de projeto de um grupo pequeno, com mantenedor principal único (não verificado) | Reinventar; limitar o escopo evita isso |

### Recomendação sobre plugins (inferência)

Arquitetura própria, mínima, **inspirada** no Cordis e no DSH: registry tipado por categoria (agente, ferramenta, provedor, validador, política...),
manifesto declarativo (`id`, `version`, `kind`, `requires`, `permissions`), ciclo `init` e `dispose`, e um barramento de eventos tipado com dois modos que o DSH comprova úteis:
`emit` (observar) e `waterfall` (interceptar e reescrever). Evitar de início: hot reload, mercado de plugins, múltiplos modos de despacho.
Motivos: o sime precisa de controle fino de recursos de GPU e de permissão por plugin, que o Cordis não traz; a API do Cordis é instável; e a SPEC §2 já diz "sujeito à validação arquitetural".
Reavaliar o Cordis só se aparecerem plugins de terceiros em volume.

### LangGraph (só o grafo de tarefas, SPEC §9)

- Fato: MIT, ~46 mil estrelas, Python (com versão JavaScript separada), "durable execution", "human-in-the-loop", "can be used without LangChain" (https://github.com/langchain-ai/langgraph). Versão atual e detalhes de checkpointer: não verificados.
- Inferência: como **dependência**, não vale para o sime. O DAG do sime é pequeno (tarefas com dependências, retry, cancelamento, checkpoint por evento) e o estado já vive no log de eventos em SQLite. Adotar LangGraph traria um segundo modelo de estado, ligaria o harness a Python
  (se a stack for TypeScript) ou ao pacote JS, e entra em conflito com a regra "interface desacoplada" e com o log como fonte da verdade.
  Como **inspiração** serve: nós com estado explícito, arestas condicionais, `interrupt` para aprovação humana e checkpoint por passo. Tudo isso cabe em ~300 linhas próprias.

## 3. Recomendação para o sime

### Base e componentes

1. **Não usar o DeepSeek Harness como base** nem importar pacotes dele (ver `deepseek-harness.md`, seção 4). Copiar o desenho de 7 padrões lá listados.
2. **Não usar Codex, OpenCode, Pi ou Aider como base.** O diferencial do sime (Model Manager em 4 GB, especialistas, escalonamento, validação determinística) não existe em nenhum. Exceção a avaliar, abaixo.
3. **Reaproveitar bibliotecas pequenas, não harnesses:** `pi-ai` (MIT) como camada de provedores é candidato (o próprio DSH a usa, `packages/llm/llm-pi-ai`), pois cobre OpenAI-compatível, Anthropic e outros. Alternativa: cliente OpenAI-compatível próprio, simples porque o alvo local é só llama.cpp. Decisão fica para o dono (dúvida 2).
4. **Estudar como referência de código** (leitura, não dependência): Codex (`apply-patch`, sandbox Rust), OpenCode (agentes em Markdown, permissões allow/ask/deny, descoberta de servidores locais), Aider (repo map), little-coder (guardas para modelo pequeno), DSH (log de sessão, compactação, aprovação).
5. **Protocolo com a nuvem:** o DSH tem backends de subagente externos (`subagent-codex`, `subagent-claude-code`, `subagent-acp`); o ACP (`@agentclientprotocol/sdk`) aparece como dependência dele. Vale estudar para a escalada ao Opus.

### Stack do harness

| | TypeScript + Bun | Python |
|---|---|---|
| Prós | Ecossistema de TUI e harness de 2026 está em TypeScript (OpenCode, Pi, DSH, Claude Code é Node pelo que se sabe, não verificado em fonte oficial); tipos fortes para contratos e eventos; Zod para schemas; binário único com `bun build --compile` ajuda a instalação | Melhor ecossistema de ML (llama-cpp-python, tree-sitter, embeddings); Textual maduro; LangGraph nativo; instalação com `uv` |
| Contras | Bun é mais novo; DSH exige Node 24 e não declara Bun (não verificado se funciona); bindings de llama.cpp e tree-sitter dependem de nativos | Tipagem e empacotamento de CLI mais frágeis; contratos de plugin e eventos menos garantidos; duas linguagens se a UI for web depois |

**Recomendação (inferência):** TypeScript + Bun, falando com **llama.cpp server por HTTP** (processo separado, gerenciado pelo Model Manager).
Isso evita bindings nativos no harness, mantém a SPEC §4 (interface desacoplada do harness) e deixa Python só para serviços opcionais (embeddings, avaliação) via `uv`.
Validar cedo (Fase 0) que as dependências escolhidas rodam sob Bun no WSL2; se algo falhar, Node 24 é o plano B.

### TUI

| Opção | Prós | Contras |
|---|---|---|
| Ink (React no terminal) | Maduro, componentização, muito conhecido; combina com TypeScript | Renderização por re-desenho de tela inteira pode piscar em streaming longo; comportamento com Bun: não verificado |
| OpenTUI (Zig + TS, Solid ou React) | Usado em produção pelo OpenCode; renderização rápida | Núcleo Zig binário (distribuição e build); projeto jovem; API ainda em mudança (não verificado) |
| `pi-tui` | Renderização diferencial, feita para agente; MIT | Acoplada ao ecossistema Pi, documentação própria limitada |
| Textual (Python) | Muito completo, bom suporte a streaming | Só vale se a stack for Python |
| ratatui (Rust) | O que o Codex usa; muito rápido | Introduz um terceiro idioma |

**Recomendação (inferência):** Ink para o MVP, atrás de uma interface de "cliente de eventos" (a UI só assina eventos do harness e envia comandos),
para trocar por OpenTUI ou outra sem tocar o núcleo. Fazer um spike de 1 dia de streaming + aprovação em Ink sob Bun antes de fixar.

### Prioridades vindas dos concorrentes (inferência para o roadmap)

- Edição: começar com **troca exata de string** e **patch**, ambos com validação determinística antes de aplicar; modelo pequeno erra formato de diff com frequência (indício: little-coder reforça "ler antes de editar" e reparo de tool call).
- Contexto: **repo map** estilo Aider com orçamento pequeno (1k tokens é o padrão dele) casa bem com o Context Budget da SPEC §7.4.
- Permissão: regras ordenadas allow/ask/deny no estilo OpenCode, política de aprovação fail-closed no estilo DSH, sandbox bwrap no Linux (Codex e DSH usam; WSL2 suportado pelo Codex segundo a doc dele).
- Guardas para modelo pequeno: reparo de tool call, limite de thinking, detecção de loop, perfis por modelo.

## 4. Decisões que o dono precisa tomar

1. **Stack:** confirmar TypeScript + Bun (com Node 24 como plano B) ou preferir Python.
2. **Camada de provedores:** adotar `pi-ai` como dependência, ou cliente OpenAI-compatível próprio mínimo (menos dependência, mais manutenção).
3. **Plugins:** confirmar registry próprio com manifesto, sem Cordis.
4. **TUI:** Ink no MVP atrás de interface de eventos, ou apostar já em OpenTUI.
5. **Licença do sime:** continua em aberto na SPEC §2.1. MIT ou Apache-2.0 são compatíveis com tudo que foi lido (DSH MIT, Codex e Aider Apache-2.0, OpenCode, Pi e LangGraph MIT).
6. **Tolerância a Node 24 e instalação:** o público alvo aceita `curl` + binário único, ou espera `npx`/`uv tool`?

## 5. Lacunas desta pesquisa

- Claude Code: stack e TUI não verificados em fonte oficial; sandbox e compactação só pela documentação pública e não lidos por inteiro.
- Codex: detalhe de compactação e subagentes não lido; conflito Landlock versus bwrap não resolvido; compatibilidade real com llama.cpp tem relatos divergentes.
- Aider: linguagem, versão e nomes dos formatos de edição não confirmados nas páginas lidas.
- OpenCode: sandbox de SO e algoritmo de compactação não verificados; hoje o repositório aparece como `anomalyco/opencode`.
- Atividade dos repositórios (frequência de release, contribuidores) não foi medida: `gh` não está instalado e os clones eram rasos.
- Nenhum benchmark foi rodado.
