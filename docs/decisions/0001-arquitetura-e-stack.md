# ADR 0001: arquitetura base e stack da Fase 1

**Status:** aceita pelo dono em 10/12/2026, com o ajuste do item 8 e as decisões abaixo  
**Data:** 10/12/2026  
**Base:** `docs/research/harnesses.md`, `deepseek-harness.md`, `local-inference.md`, `context-engine.md`

## Contexto

A SPEC §16 adia a escolha de stack até a pesquisa da Fase 0. A pesquisa cobriu harnesses existentes, runtime local, modelos que cabem em 4 GB de VRAM e o Context Engine.

## Decisões

| # | Tema | Decisão | Motivo principal | Fonte |
|---|---|---|---|---|
| 1 | Base do harness | Arquitetura própria inspirada no DeepSeek Harness (opção 3 da §15), sem reaproveitar código | O DSH é grande (~251 mil linhas, ~435 pacotes), pré-1.0, sem auditoria, preso a Node 24 + pnpm e a um fork do Cordis | `deepseek-harness.md` |
| 2 | Linguagem | TypeScript + Bun; Node 24 como plano B se alguma dependência falhar sob Bun | Stack que o dono já usa; o runtime de modelo fica fora do processo, então Python não traz vantagem decisiva | `harnesses.md` |
| 3 | Plugins | Registry tipado próprio com manifesto (id, version, kind, requires, permissions) e barramento de eventos; sem Cordis | API do Cordis declarada instável; o próprio DSH precisou de fork | `harnesses.md` |
| 4 | Interface | Ink no MVP, desacoplada do harness por eventos | Maduro; troca futura (OpenTUI, web) sem mexer no núcleo | `harnesses.md` |
| 5 | Runtime local | `llama-server` (llama.cpp, GGUF) com router nativo de modelos; vLLM fora do MVP | vLLM com GGUF é experimental e mira GPU grande; llama.cpp cobre LoRA por requisição, gramática/JSON schema, tool calling, embeddings e rerank | `local-inference.md` §2 |
| 6 | Modelo base | Qwen3.5-4B Q4_K_M (Apache-2.0) para 4 GB; Qwen3.5-9B como opção para 6 GB com offload parcial | Cabe no alvo com 16k de contexto (estimativa, a medir) | `local-inference.md` §3 |
| 7 | Embeddings e rerank | Qwen3-Embedding-0.6B e Qwen3-Reranker-0.6B | Licença aberta, tamanho pequeno | `local-inference.md` §3 |
| 8 | Grafo de código | Grafo de código **interno ao harness**, com o mesmo propósito do codebase-memory-mcp (Tree-sitter, grafo de símbolos e chamadas em SQLite, consultas tipo search_graph e trace_path). O CBM serve de referência de desenho, não de dependência | Decisão do dono: sem binário externo de 255 MB nem daemon compartilhado; o índice fica junto do resto do Context Engine | `context-engine.md` §2 |
| 9 | Índice próprio | SQLite (FTS5 + sqlite-vec) com fusão RRF de BM25 + vetor + vizinhança no grafo; LanceDB como saída | Um arquivo, sem servidor; sqlite-vec é pré-v1, por isso a porta de saída | `context-engine.md` §4 |
| 10 | Meta de qualidade | Reescrever §19.1 como "X% do sucesso do Opus a Y% do custo remoto", medido em conjunto de tarefas próprio | Nenhuma evidência pública sustenta paridade com Opus só com modelos de 4 GB em tarefas abertas | `local-inference.md` §4 |

## Decisões complementares do dono (10/12/2026)

- **Escopo da Fase 2:** só código, Markdown e PDF. Planilhas e DOCX ficam para depois.
- **Nuvem:** somente Claude Opus, usado para programação. A chave de API da Anthropic é obrigatória na primeira inicialização (`sime setup`). Nível 3 (remoto econômico) fica fora do escopo. O Provider Engine continua plugável para não fechar a porta à independência de fornecedores (SPEC §2).
- **Licença:** não definida. Decidir antes da primeira publicação (SPEC §2.1).

## Em aberto

- Cliente de provedores: biblioteca pi-ai (MIT) ou cliente próprio. Com só Anthropic na nuvem e llama.cpp local, um cliente próprio fino tende a bastar.
- Onde e como guardar a chave de API (proposta técnica: arquivo em `~/.sime/config/` com permissão 0600, nunca em log nem em evento; avaliar keyring do sistema).
- Teto de contexto do modelo local (16k proposto).
- RAM do usuário-alvo (decide se modelos MoE com offload de especialistas entram).

## A validar antes da Fase 1

Validado em 10/12/2026; resultados no ADR 0002. Pendências "Em aberto" também decididas lá.


- Medir VRAM real do Qwen3.5-4B com 16k de contexto (simular 4 GB na máquina de 6 GB).
- Testar FTS5 e `loadExtension` (sqlite-vec) no `bun:sqlite` no Linux.
- Confirmar o comportamento de inotify em `/mnt/c` no WSL2.
