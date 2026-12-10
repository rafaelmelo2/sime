# ADR 0005: inteligência híbrida da Fase 4

**Status:** decidido pelo agente em 10/12/2026 com a autorização "continue as fases até acabar"; revisável pelo dono
**Base:** SPEC §6, §10, §14; referência oficial da API da Anthropic consultada em 10/12/2026

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Cliente do Opus 5.5 | Raciocínio adaptativo sempre ligado (o 5.5 não aceita desligar), `output_config.effort` configurável (padrão `high`), sem `temperature`/`top_p`/`top_k`/`tool_choice` forçado, `max_tokens` 64000 | Regras do Opus 5.5: os parâmetros removidos dão 400; o raciocínio conta no `max_tokens` |
| 2 | Blocos de raciocínio | Capturados do stream e reenviados inalterados no laço de ferramentas; não vão para o log | Exigência da API em laço de ferramentas; são opacos e grandes |
| 3 | Prefixo mutável | `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` com o beta `thinking-binding-controls-2026-08-01` | O harness muda o prefixo entre turnos (contexto recuperado, compactação); assim a API descarta blocos velhos em vez de dar 400 |
| 4 | Cache de prompt | `cache_control` automático no request | Prompt do sistema e ferramentas estáveis por sessão; leitura de cache a US$ 0,20/M |
| 5 | Recusa | `stop_reason: refusal` vira falha do turno com categoria e explicação; **sem** fallback de modelo do servidor | O fallback trocaria para outro modelo, e o dono decidiu só Opus |
| 6 | Custo | Evento `usage.recorded` por passo, com preço do Opus 5.5 (entrada US$ 4, saída US$ 20, escrita de cache US$ 5, leitura US$ 0,20 por milhão); `/cost` e `/status` mostram o total da sessão | SPEC §10 considera custo; custo visível ao usuário |
| 7 | Consentimento de nuvem | `remote.consent` (`ask` padrão, `allow`, `deny`). Escalada automática pergunta uma vez por sessão; "sempre" grava a permissão `cloud` no workspace; `/model opus` do usuário já é consentimento | SPEC §14: controle de envio de dados à nuvem |
| 8 | Escada de escalada | Agentes `model: auto` com `escalation: on_failure`: local (2 tentativas) → local forte (1) → Opus (1). Evento `model.escalated`. Vale para `delegate_task` e `run_plan` | SPEC §10, níveis 1, 2 e 4 |
| 9 | Model Manager | Um servidor de chat por vez; troca de modelo sob demanda com fila serial; forte volta ao principal após 5 min ocioso | SPEC §6.2: GPU de 4 GB, execução sequencial |
| 10 | Camadas na GPU | Planejadas pela VRAM livre na hora (nvidia-smi): tudo na GPU com 512 MiB de folga, offload parcial proporcional, CPU abaixo de 25% das camadas | Outros programas usam a GPU; evita falta de memória |
| 11 | Modelo forte | Qwen3.5-9B opcional quando o principal é o 4B e há 8 GB+ de VRAM, ou forçado por `sime setup --strong-model` | Degrau intermediário antes de gastar com o Opus |
| 12 | Embeddings ociosos | O servidor de embeddings sobe sob demanda e desliga após 10 min sem uso | Libera RAM e até 244 MiB de VRAM |

## Medições (RTX 3060 12 GB, WSL)

- Qwen3.5-9B Q4_K_M, 16k de contexto: 5.536 MiB de VRAM, 55 tokens/s (4B: 3.221 MiB, 83 tokens/s).
- Troca de modelo: 4B → 9B em 3,7 s; 9B → 4B em 1,2 s.
- 9B planejado para 4 GB livres: 20 de 32 camadas na GPU, 3.696 MiB, cerca de 17 tokens/s.
- Escada real com verificação do projeto sempre falhando: 4B (2 tentativas) → 9B (troca e 1 tentativa) → pedido de consentimento do Opus (negado no teste) → volta ao 4B. 38 s no total.

## Não testado

- Chamada real ao Opus: exige a chave do dono e gasta crédito. Coberto por testes contra servidor falso (reenvio dos blocos de raciocínio, corpo do request, recusa, uso com cache).
