# ADR 0010: benchmark local

**Status:** objetivo e escopo decididos pelo dono (medir a linha de base antes de trocar a conversa principal por "orquestrador enxuto + especialistas pequenos", revendo a decisão 3 do ADR 0004); detalhes de implementação decididos pelo agente em 11/12/2026, revisáveis pelo dono
**Base:** SPEC §5, §9, §18 (Fase 6), §19 e §19.1; ADR 0004, 0008 e 0009

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Onde | `src/bench` (código), `bench/tasks` (um YAML por tarefa e os testes escondidos em `hidden/`), `bench/fixtures` (projetos `ts-shop` e `py-inventory`), `bench/results` fora do git. Comando `sime bench` | Tarefas e fixtures versionados ao lado do código; resultado é por máquina |
| 2 | Execução | Pela interface `Harness` e pelos eventos, uma cópia nova do fixture por tentativa em `bench/.work` (fora do git), com repositório git próprio; o índice da cópia é montado antes do pedido e fica fora do tempo. O modelo carrega uma vez e não entra em repouso (`idleUnloadSeconds = 0` só no benchmark) | Mesmo caminho da tela; cópia limpa a cada tentativa; recarga do modelo não contamina a medida. Não em /tmp: o `bun` do snap não enxerga /tmp e o `run_command` falhava (primeira rodada descartada: 57 erros de ferramenta, quase todos `bun test`); o processo do Bun também não repassa aos filhos um PATH alterado em execução |
| 3 | Nuvem desligada | Três barreiras: `remote.consent = deny`, credencial falsa (a chave real nunca entra no processo) e o `fetch` global trocado por um que só alcança loopback. Qualquer tentativa (host remoto, pedido de aprovação "cloud" ou passo em provedor remoto) é recusada, reprova a tarefa e encerra a rodada com código 1 | O Opus custa dinheiro; o benchmark mede só o local |
| 4 | Aprovações | Automáticas: escrita sempre (o path guard limita à cópia), comando só se não sai da cópia (sem `..`, `~`, caminho absoluto fora dela, rede, instalação, `sudo`, `eval`), `.env` e ferramenta desconhecida negados. As negadas ficam no JSON | Rodar sem pessoa sem abrir mão do limite da cópia. É filtro para um modelo honesto, não sandbox |
| 5 | Isolamento do `~/.sime` | Sessões, memória, índice, permissões, agentes do usuário, MCP e cache do prompt numa pasta temporária; modelos, runtime, logs e `run` são os reais. Recusa rodar com outra tela do sime aberta | Não poluir /resume nem o cache de conversas (limite de 5, ADR 0009) e não ler memórias pessoais; GPU só para a medida |
| 6 | Tokens do servidor | O `fetch` vigiado copia a resposta de `/v1/chat/completions` e lê `timings` (`prompt_n`, `cache_n`, `predicted_n`, tempos) sem mexer no provedor | O provedor só expõe `prompt_tokens`; o log do llama-server é compartilhado entre telas |
| 7 | Verificação | `command` (código de saída, com arquivos injetados antes, ex.: teste escondido), `answer-matches`, `answer-order`, `file-matches`, `file-not-matches`, `file-unchanged`, `no-match-in-files`. Sucesso = todas passam, sem tempo esgotado, sem turno com erro e sem chamada remota. A resposta é o texto das mensagens finais da conversa principal no turno | Checável sem juiz humano nem LLM |
| 8 | Estratégias | `BenchStrategy` monta um `Harness` por tarefa; registro em `STRATEGIES`. Hoje só `single` | A próxima (`orchestrator`) entra sem mudar executor, métricas nem relatório, desde que emita os mesmos eventos |
| 9 | Testes do sime | `bunfig.toml` com `root = "tests"` | Os fixtures têm testes que falham de propósito |

## Linha de base (11/12/2026, `single`, `--repeat 2`)

Qwen3.5-4B Q4_K_M, janela 32k, llama.cpp b13146 CUDA 12.8, GTX 1660 SUPER 6 GB; `bun` do snap no PATH; árvore de trabalho sobre o commit 8eb60ec com mudanças em andamento em `src/models`, `src/app` e `src/context`. Médias por tentativa, exceto erros (soma).

| Tarefa | ok | parede s (mediana) | 1ª resposta s | passos | ferramentas | erros ferr. | prompt_n | cache_n | predicted_n |
|---|---|---|---|---|---|---|---|---|---|
| py-add-function | 2/2 | 53,5 | 37,4 | 6,0 | 6,0 | 1 | 8.487 | 40.706 | 1.258 |
| py-find-definition | 2/2 | 28,2 | 27,5 | 1,0 | 0,0 | 0 | 7.117 | 0 | 44 |
| py-fix-bug | 2/2 | 35,9 | 26,8 | 4,5 | 3,5 | 1 | 7.444 | 25.754 | 424 |
| py-flow-rollback | 2/2 | 30,1 | 27,5 | 1,0 | 0,0 | 0 | 7.082 | 0 | 174 |
| py-refactor | 2/2 | 32,9 | 32,3 | 3,0 | 2,0 | 0 | 7.300 | 14.627 | 291 |
| table-csv-sales | 2/2 | 43,6 | 35,4 | 6,0 | 5,0 | 2 | 9.047 | 39.951 | 432 |
| table-xlsx-stock | 0/2 | 33,7 | 32,3 | 3,0 | 2,0 | 0 | 7.728 | 15.271 | 214 |
| ts-add-function | 0/2 | 170,9 | 38,1 | 25,0 | 26,0 | 22 | 12.926 | 309.679 | 6.388 |
| ts-find-definition | 2/2 | 31,1 | 30,4 | 1,0 | 0,0 | 0 | 7.644 | 0 | 46 |
| ts-fix-bug | 2/2 | 40,1 | 31,3 | 4,5 | 4,0 | 0 | 8.180 | 28.545 | 455 |
| ts-flow-checkout | 2/2 | 37,0 | 29,6 | 1,5 | 0,5 | 0 | 7.722 | 3.837 | 449 |
| ts-rename | 2/2 | 48,5 | 35,6 | 9,5 | 8,5 | 2 | 8.887 | 71.429 | 729 |
| ts-where-tax | 2/2 | 31,9 | 29,9 | 1,5 | 0,5 | 0 | 7.557 | 3.789 | 148 |
| **Total** | **22/26 (85%)** | **34,7** | **31,8** | **5,2** | **4,5** | **28** | **8.240** | **42.584** | **850** |

Tempo somado 1.235 s; nenhuma delegação, falha de validação, escalonamento ou chamada remota. Leituras:

- O piso de toda tarefa é ~28 s: o primeiro passo lê ~7 a 7,7 mil tokens novos (prefixo de ferramentas e prompt, mais contexto recuperado) com `cache_n` 0 ou perto disso. Pergunta simples sem ferramenta leva 28 a 32 s só nisso.
- As falhas: `table-xlsx-stock` respondeu "0" nas duas (o filtro da ferramenta funciona; o modelo filtrou errado); `ts-add-function` esgotou os 25 passos nas duas (slug errado, 22 erros de ferramenta somados).
- Na primeira rodada (descartada) as cópias estavam em /tmp e o `bun` do snap não as enxergava: 57 erros de ferramenta e três tarefas TS no limite de 25 passos.

## Limitações

- O filtro de comandos é por texto: um comando ofuscado passaria. Aceitável porque roda numa cópia descartável e o modelo não é adversário. Também dá falso positivo: um regex como `/[\s-]+/` dentro de `bun -e` foi lido como caminho absoluto e negado (1 vez na linha de base).
- As tarefas de resposta usam regex; uma resposta que cita o termo certo por acaso (ou erra e depois corrige) conta como certa.
- Sem medida de VRAM, RAM, qualidade graduada nem comparação com o Opus sozinho (SPEC §19.1).
