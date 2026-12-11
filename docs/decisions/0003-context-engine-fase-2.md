# ADR 0003: Context Engine da Fase 2

**Status:** decidido pelo agente em 10/12/2026 com a autorização "continue as fases até acabar"; revisável pelo dono
**Base:** SPEC §7 e §8, `docs/research/context-engine.md`, ADR 0001 itens 7 a 9

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Tree-sitter | `@vscode/tree-sitter-wasm` 0.3.1 (MIT, Microsoft, sem dependências): runtime e gramáticas em um pacote, wasm embutido no binário | Versões do runtime e das gramáticas casadas; `tree-sitter-*` do npm traz addon nativo e peer deps divergentes |
| 2 | Linguagens com grafo | TypeScript, TSX, JavaScript, Python, Go, Rust, Java. C#, C/C++, Ruby, PHP e Bash só por janelas de linhas | Consultas testadas contra código real; o resto entra depois com teste |
| 3 | Grafo | Arestas `calls` e `imports` resolvidas **por nome** na consulta | O parser vê um arquivo por vez; resolução por tipo exige LSP (fora da Fase 2) |
| 4 | Busca textual | FTS5 com coluna extra de identificadores quebrados (`parseConfig` vira `parse config`) | Achado da validação da Fase 1: o tokenizer não separa camelCase |
| 5 | Busca híbrida | RRF k=60, pesos texto 1, vetor 1, grafo 0,5; 50 candidatos por lista | Padrão do LanceDB; grafo pesa menos por ser resolução por nome |
| 6 | Embeddings | Qwen3-Embedding-0.6B Q8_0 (639 MB, 1024 dimensões) em um segundo `llama-server` | Licença aberta; mesmo runtime do chat |
| 7 | Dispositivo do embedding | `cpu` (GPU escondida, 0 MiB de VRAM) abaixo de 6 GB de VRAM; `gpu-assist` (`-ngl 0` com GPU visível, ~244 MiB) acima | Medido: GPU visível reserva 244 MiB e é 4,6x mais rápida; no alvo de 4 GB, 3.196 + 244 MiB fica perto demais do limite |
| 8 | sqlite-vec no binário | A `vec0.so` vai embutida e é copiada para `~/.sime/runtime/sqlite-vec-0.1.9/` | `dlopen` não lê arquivo embutido no binário do Bun |
| 9 | Monitoramento | `fs.watch` recursivo com debounce de 750 ms; polling de 30 s sob `/mnt/` | Validação da Fase 1: inotify em `/mnt/c` não gera eventos |
| 10 | Indexação automática | Ao abrir o chat, exceto quando o workspace é a home ou `/` (aí só por `/context reindex`) | Evita varrer o disco inteiro sem pedido |
| 11 | Orçamento | Visão do projeto até 6% da janela, contexto recuperado até 18%, reserva de saída fixa, histórico com o resto | Divisão da pesquisa (`context-engine.md` §6.2) ajustada para 16k |
| 12 | Injeção do contexto | Bloco `<contexto_recuperado>` só na última mensagem enviada ao modelo, marcado como referência e não instrução; o histórico guarda a mensagem original | Prefixo estável para o cache do llama-server e proteção contra prompt injection (SPEC §14). **Substituído pelo ADR 0009:** medido que tirar o bloco da mensagem antiga no turno seguinte muda o prompt no meio e faz o servidor reler tudo dali em diante; agora o contexto fica em cada mensagem e é gravado na sessão |
| 13 | Compactação | Determinística: saídas antigas de ferramenta viram aviso; se não bastar, saem turnos inteiros antigos | Resumo por LLM fica para a Fase 6 (otimização de contexto) |
| 14 | Memória | SQLite próprio; o modelo grava como `inferred` (ferramenta `remember`), o usuário grava e confirma como `confirmed` por `/memory`; só confirmadas entram no prompt | SPEC §8 separa fato confirmado de inferência |
| 15 | Risco `internal` | Ferramentas que só escrevem nos bancos do sime não pedem aprovação | Pedir aprovação a cada busca ou memória inviabiliza o uso |

## Medições (RTX 3060 12 GB, repositório do sime com 148 arquivos)

- Primeira indexação: extração cerca de 3 s; embeddings cerca de 90 s com GPU visível (12 trechos/s). Com a GPU escondida, a medida isolada foi 32 trechos em 21,9 s, cerca de 1,5 trecho/s.
- Reindexação incremental sem mudança: 0,2 a 0,5 s.
- Índice: 1.138 trechos, 725 símbolos, 5.442 arestas, 1.138 vetores.
- Chat real (binário compilado, Qwen3.5-4B): pergunta "em qual arquivo e função o sime resolve a aprovação" foi respondida certo usando `find_symbol` e `read_file`.

## Limitações conhecidas

- Para perguntas em português sobre código em inglês, a busca automática traz mais documentação do que código. Ajuste de ranking e reranker ficam para a Fase 6 com benchmark de recuperação.
- Nomes genéricos (`close`, `search`) inflam o ranking de símbolos centrais e o `trace_calls`.
- Planilhas e DOCX fora do escopo (decisão do dono). PDF escaneado sem OCR.
- `/workspace` ainda não troca de workspace dentro do chat.
