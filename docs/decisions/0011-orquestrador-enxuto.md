# ADR 0011: orquestrador enxuto e especialistas

**Status:** aprovado pelo dono em 11/12/2026 ("Aprovo redirecionar o sime para o orquestrador enxuto mais especialistas"). Os detalhes abaixo foram decididos pela sessão principal e são revisáveis pelo dono.
**Substitui:** ADR 0004, decisão 3 ("um modelo só decide").
**Base:** SPEC §1, §5, §7.4, §9 e §19.1; ADR 0009 (cache do prompt); ADR 0010 (benchmark local).

## Contexto

A proposta do sime é vários agentes pequenos fazendo o trabalho pesado. Desde a Fase 3, porém, a conversa principal faz quase tudo sozinha: ela recebe 22 ferramentas (~4,3 mil tokens de schema), o prompt do sistema e ~6 mil tokens de trechos recuperados em cada mensagem. Os especialistas só entram quando ela decide delegar.

Neste hardware (GTX 1660 SUPER, Qwen3.5-4B), ler o prompt custa ~140 tokens/s. Na linha de base do benchmark (ADR 0010), o primeiro passo de toda tarefa lê de 7 a 7,7 mil tokens novos, e nenhuma tarefa termina em menos de ~28 s. O tamanho do prompt é o que deixa o sime lento, e um modelo de 4B com 22 ferramentas também erra mais (`ts-add-function` bateu no limite de 25 passos).

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Papel da conversa principal | Vira orquestrador: entende o pedido, responde conversa simples direto, junta contexto, delega e consolida. Ferramentas: `gather_context`, `delegate_task`, `run_plan`, `remember` e `recall`. Sem ferramentas de arquivo, comando, web, tabela ou documento | Prefixo pequeno (meta ~1 a 1,5 mil tokens com o prompt); o trabalho pesado fica com quem é especialista nele |
| 2 | Contexto automático | A mensagem do usuário ao orquestrador não recebe mais `<contexto_recuperado>`. A recuperação automática vira material inicial do agente de contexto e dos especialistas, com orçamento de ~1,5 mil tokens | Aprovado pelo dono (reduzir os ~6 mil tokens por mensagem para ~1,5 mil), sem perder completude: quem precisa de mais busca mais |
| 3 | Agente de contexto | Agente novo `contextualizer` (SPEC §5.2, "Construir contexto"), só leitura: `project_overview`, `search_context`, `find_symbol`, `trace_calls`, `search_text`, `list_dir`, `read_file`, `recall`. Busca até ter tudo o que a tarefa precisa e devolve um dossiê denso: fatos com `caminho:linha`, trechos curtos essenciais, relações entre arquivos e lacunas declaradas ("não encontrei X"). Teto do dossiê ~2 mil tokens | "Tem que deixar completo": completo e destilado, em vez de trechos brutos |
| 4 | Dossiê para os especialistas | O último dossiê do turno é anexado automaticamente pelo harness a cada `delegate_task` e a cada tarefa do `run_plan` desse turno, sem depender de o modelo copiá-lo | Um 4B esquece de repassar material; o especialista começa sabendo onde mexer |
| 5 | Especialistas | Continuam com as próprias ferramentas pelo allowlist (ADR 0004, decisão 1). `explorer` continua para exploração aberta; perguntas sobre o código passam pelo `contextualizer` | Cada pedido fica pequeno, que é onde o 4B rende |
| 6 | Prefixo por agente | Cada agente (orquestrador, `contextualizer`, cada especialista) tem prefixo estável (prompt e ferramentas, sem partes variáveis antes deles), aquecido e salvo pelo cache do ADR 0009 | Trocar de agente custa restaurar (~0,1 s), não reler |
| 7 | Profundidade | Orquestrador = 0; `contextualizer` e especialistas = 1 e não delegam (ADR 0004, decisão 4) | Cadeias longas confundem o 4B |
| 8 | Modo | `harness.mode` na config: `orchestrator` ou `single` (padrão definido pela decisão 9; hoje `single`) (comportamento anterior, mantido para o benchmark e como recurso) | Comparar as duas arquiteturas nas mesmas tarefas (SPEC §19.1) |
| 9 | Critério de aceite | `sime bench` roda `single` e `orchestrator` nas mesmas tarefas, 2 repetições. O padrão fica `orchestrator` se acertar pelo menos tanto quanto `single` menos uma tentativa; senão o padrão volta a `single` e o resultado é registrado aqui para o dono decidir | Mudar de arquitetura não pode piorar o que já funciona |

## Consequências

- Pergunta simples sobre o código passa a ter dois agentes (orquestrador e `contextualizer`). Cada passo lê bem menos, mas há mais passos; o benchmark diz se compensa.
- O prompt do sistema da conversa principal é reescrito para o papel de orquestrador. O prompt anterior fica para o modo `single`.
- A seção de resultados abaixo é preenchida com a comparação do benchmark.

## Resultados

Rodada única de comparação em 11/12/2026, 2 repetições por tarefa, mesmo build e mesma máquina. Arquivos: `bench/results/2026-12-11T05-29-57-single.json` e `2026-12-11T05-45-43-orchestrator.json` (fora do git). As rodadas de ajuste previstas na decisão 9 não aconteceram: o trabalho parou pelo limite de uso da API.

| tarefa | single ok | orch ok | single s (mediana) | orch s (mediana) | single passos | orch passos | single prompt_n | orch prompt_n |
|---|---|---|---|---|---|---|---|---|
| py-add-function | 2/2 | 1/2 | 37,2 | 85,3 | 5 | 18 | 2545 | 6264 |
| py-find-definition | 2/2 | 2/2 | 7,9 | 10,8 | 1 | 3 | 1696 | 1723 |
| py-fix-bug | 2/2 | 2/2 | 16,5 | 58,8 | 5 | 13 | 2136 | 7434 |
| py-flow-rollback | 2/2 | 2/2 | 10,3 | 18,1 | 1 | 3 | 1659 | 2044 |
| py-refactor | 2/2 | 0/2 | 13,9 | 15,1 | 3 | 3 | 1882 | 1960 |
| table-csv-sales | 1/2 | 2/2 | 62,6 | 111,7 | 19,5 | 35,5 | 4379 | 10794 |
| table-xlsx-stock | 0/2 | 2/2 | 13,0 | 33,9 | 3 | 11,5 | 2257 | 3226 |
| ts-add-function | 0/2 | 0/2 | 148,3 | 220,9 | 23 | 44,5 | 6562 | 33314 |
| ts-find-definition | 2/2 | 2/2 | 10,7 | 12,5 | 1 | 3 | 2174 | 1967 |
| ts-fix-bug | 2/2 | 1/2 | 19,3 | 243,4 | 4,5 | 55 | 2710 | 32607 |
| ts-flow-checkout | 2/2 | 0/2 | 20,4 | 24,4 | 1,5 | 3 | 2450 | 2502 |
| ts-rename | 2/2 | 1/2 | 24,3 | 367,6 | 8 | 117,5 | 2816 | 52429 |
| ts-where-tax | 2/2 | 2/2 | 14,3 | 13,4 | 1,5 | 3 | 2424 | 1997 |
| **TOTAL** | 21/26 | 17/26 | 16,5 | 29,4 | 5,9 | 24,1 | 2745 | 12174 |

- O `orchestrator` fez 119 delegações e teve 83 falhas de validação; o `single`, nenhuma delegação.
- Ganhou em planilha (`table-xlsx-stock` 2/2 contra 0/2; `table-csv-sales` 2/2 contra 1/2) e perdeu em mudança de código (refatorar, renomear, corrigir bug), com até 15 vezes mais passos e tokens.
- O `single` desta rodada já roda com o prefixo em cache: mediana de 16,5 s e ~2,7 mil tokens novos por tarefa, contra 34,7 s e ~8,2 mil na linha de base do ADR 0010.

**Decisão do padrão:** 17 de 26 é menos que 21 menos uma tentativa, então o padrão fica `single` (decisão 9). O `orchestrator` continua disponível com `harness.mode = "orchestrator"`. Próximo passo para o dono decidir: ajustar o orquestrador (validação que reprova demais, escolha de agente em mudança de código) e medir de novo.
