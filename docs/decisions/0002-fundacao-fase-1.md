# ADR 0002: fundação da Fase 1 e pendências do ADR 0001

**Status:** decidida pelo agente em 10/12/2026, com autorização do dono para seguir sem novas perguntas ("faça tudo"). Revisável.  
**Data:** 10/12/2026

## Pendências do ADR 0001

| Tema | Decisão | Motivo |
|---|---|---|
| Cliente de provedores | Cliente próprio fino sobre `fetch`: um adaptador OpenAI-compatível para o `llama-server` e um adaptador da Messages API da Anthropic | Só existem dois destinos; dois adaptadores pequenos custam menos que uma dependência e deixam o formato interno sob nosso controle (`src/providers/types.ts`) |
| Chave de API | Arquivo `~/.sime/config/credentials.json` com permissão 0600, gravado pelo `sime setup`. A variável `ANTHROPIC_API_KEY`, se existir, tem precedência. Nunca vai para log, evento ou sessão. Keyring do sistema fica para depois | O dono decidiu que a chave é pedida na primeira inicialização. Por ser uma ferramenta instalada por terceiros, não existe `.env` de projeto: a credencial é dado do usuário, como em `~/.aws/credentials` |
| Validação da chave | `GET /v1/models` da Anthropic, que não consome tokens | Valida a chave sem gastar crédito |
| Teto de contexto local | 16k tokens por padrão, configurável em `config.json`; KV cache em q8_0 | Medido na seção abaixo |
| RAM do usuário-alvo | 16 GB recomendados, 8 GB mínimos. MoE com offload de especialistas fora do MVP | O modelo base inteiro cabe na VRAM; RAM só pesa no offload do 9B |

## Fundação da Fase 1

- **Runtime:** o setup baixa o binário oficial do llama.cpp de uma build fixa (`b13146`), com SHA-256 conferido pelo `digest` da release. A variante sai do hardware: CUDA 12.8 ou 13.5 conforme o driver, Vulkan sem CUDA, CPU sem GPU. O sime sobe e derruba o `llama-server` sozinho (SPEC §3.2).
- **Modelos:** catálogo fixo no código com arquivo, tamanho e SHA-256 do Hugging Face. Download retomável e idempotente: arquivo com hash certo não é baixado de novo.
- **Setup retomável:** cada etapa grava seu estado em `~/.sime/config/setup-state.json`. Uma falha retoma da etapa que parou.
- **Ferramentas básicas:** ler arquivo, listar pasta, buscar texto, escrever arquivo, editar por substituição exata e rodar comando. Leitura dentro do workspace é livre; escrita e comando pedem aprovação na interface.
- **Sessões:** log de eventos em SQLite (`~/.sime/sessions/sessions.db`), com a conversa reconstruída a partir dele no `/resume`.
- **Lint e formato:** Biome. Testes: `bun test`.

## Resultado das validações pedidas no ADR 0001

Medidas desta seção feitas em 10/12/2026 numa RTX 3060 de 12 GB (driver 595.95), WSL2, Bun 1.3.14.

- **FTS5 no `bun:sqlite`:** funciona (SQLite 3.53.0). O tokenizador padrão não separa `parseConfig`; a Fase 2 precisa quebrar camelCase e snake_case antes de indexar.
- **sqlite-vec no `bun:sqlite`:** `loadExtension` funciona no Linux, `vec0` e busca k-NN ok (sqlite-vec v0.1.9).
- **inotify em `/mnt/c`:** o watch do Bun não recebeu nenhum evento, nem de escrita feita pelo Linux nem pelo Windows. Em ext4 funciona. A Fase 2 usa watch em ext4 e varredura periódica por mtime em `/mnt/*`.
- **VRAM do Qwen3.5-4B Q4_K_M** (llama.cpp b13146 CUDA 12.8, `-np 1 -ngl 99 -fa on`, KV q8_0), medida como aumento de `memory.used` no `nvidia-smi`, contexto CUDA incluído:

  | Contexto | VRAM | Geração | Prompt |
  |---|---|---|---|
  | 16k | 3.196 MiB | 87 tok/s | 291 tok/s |
  | 32k | 3.548 MiB | 89 tok/s | 308 tok/s |

  Cabe em 4 GB nos dois casos. O KV cresce pouco porque o Qwen3.5 mistura camadas de atenção linear. Mantemos 16k como padrão: numa placa de 4 GB que também serve o monitor, sobram ~500 MiB de folga. Quem tem folga pode subir para 32k editando `localModel.contextTokens` em `~/.sime/config/config.json`.
- **Achados da medição:** sem `-np 1` o servidor abre 4 slots; sem as libs do pacote `cudart` no `LD_LIBRARY_PATH` o backend CUDA falha em silêncio e tudo roda na CPU (16 tok/s). O setup copia as libs do cudart para a pasta do binário.
- **Ponta a ponta (Fase 1):** com o Qwen3.5-4B, a tarefa "corrigir o bug de `soma` em math.ts" passou 3 de 3 vezes (read_file, edit_file com aprovação, confirmação, e resposta certa depois de `/resume`), ~5 s por rodada incluindo subir o servidor (~1,5 s). Numa rodada anterior, sem os parâmetros de amostragem do card do Qwen3.5 e sem a regra "chame a ferramenta, não anuncie" no prompt, o modelo anunciou a leitura e encerrou o turno sem agir.
- **Tool calling:** com `--jinja`, o Qwen3.5-4B devolve `tool_calls` no formato OpenAI, inclusive em streaming com argumentos fatiados.
