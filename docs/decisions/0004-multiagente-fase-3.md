# ADR 0004: multiagente da Fase 3

**Status:** decidido pelo agente em 10/12/2026 com a autorização "continue as fases até acabar"; revisável pelo dono
**Base:** SPEC §5, §9, §14

> **Nota (11/12/2026):** a decisão 3 foi substituída pelo ADR 0011 (orquestrador enxuto, `contextualizer` e especialistas). O comportamento descrito aqui continua disponível como `harness.mode = "single"`.

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Formato do agente | `agents/*.md` com frontmatter YAML (id, name, description, tools, model, maxSteps, validation, escalation) e o prompt no corpo. Embutidos no binário; `~/.sime/agents/*.md` sobrescreve pelo id | Mesmo formato do Claude Code e do OpenCode; YAML com `Bun.YAML`, sem pacote novo |
| 2 | Catálogo inicial | explorer, developer, debugger, reviewer, tester, documenter. Planner e avaliador são papéis internos em `prompts/` | Subconjunto da SPEC §5 que cobre desenvolvimento; o resto é visão, não obrigação do MVP |
| 3 | Orquestrador | A própria conversa principal, com `delegate_task` e `run_plan` e a lista da equipe no prompt | O usuário não escolhe agente (SPEC §3); um modelo só decide |
| 4 | Profundidade | Conversa principal = 0, subagente = 1, sem delegação abaixo disso (`MAX_DELEGATION_DEPTH = 2`) | Modelo de 4B se perde em cadeias longas; limite de recursão exigido pela SPEC §9 |
| 5 | Isolamento do subagente | Contexto novo (só a tarefa, o material do chamador e o contexto recuperado para a tarefa); ferramentas pelo allowlist; eventos de ferramenta marcados com `agentRunId` e fora do replay da conversa principal | O orquestrador só vê o resumo; evita histórico misturado ao retomar sessão |
| 6 | Plano | Planner devolve JSON validado com zod; no llama-server o JSON Schema vira gramática (`response_format`), com 1 nova tentativa mandando o erro | Medido: JSON válido de primeira nos 3 objetivos de teste, em 1,2 a 4 s |
| 7 | Execução | Ordem topológica, sequencial; dependência falha marca dependentes como puladas; até 2 tentativas com o motivo da falha | SPEC §6.2: execução sequencial em GPU de 4 GB; paralelismo é da Fase 6 |
| 8 | Validação | `checks` roda o comando do projeto (detectado por package.json, pyproject, Cargo, go.mod) **pelo `run_command`**, sujeito a aprovação e permissão; `review` pede parecer JSON ao avaliador com o diff, incluindo arquivos novos | Validação não pode furar a política de permissões |
| 9 | Permissões | Decisão por ferramenta e workspace (allow, ask, deny) em `~/.sime/config/permissions.json`, pasta que as ferramentas não enxergam; padrão por risco; `a` na aprovação grava allow; o path guard vale sempre | SPEC §14: permissões por workspace, agente (allowlist) e ferramenta; o modelo não altera a própria permissão |

## Medições (Qwen3.5-4B, RTX 3060, projeto de teste em TypeScript)

- `delegate_task` ao developer ("adicionar subtract e teste"): 14,8 s, testes passando.
- `run_plan` ("multiply e divide com erro em divisão por zero, testes e README"): 3 tarefas (developer, tester, documenter), todas aprovadas na primeira tentativa (checks 2x, review 1x), 41,4 s.
- Bug achado no teste real e corrigido: o diff do avaliador ignorava arquivo novo não rastreado e reprovava a documentação. Teste de regressão em `tests/validation/workspace-diff.test.ts`.

## Limitações conhecidas

- `delegate_task` não roda a validação do agente; só o `run_plan` valida. A escalada por falha de validação entra na Fase 4.
- O planner às vezes cria tarefas a mais (ex.: reviewer não pedido).
- Retomar um plano interrompido não está implementado; os eventos persistidos permitem reconstruir o que aconteceu.
