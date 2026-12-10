# Pesquisa Fase 0: inferência local (runtime, modelos, meta "qualidade de Opus")

Data da pesquisa: 10/12/2026. Alvo: 4 GB de VRAM (referência), 6 GB (casa do autor), Linux/WSL2, escalonamento para a nuvem (SPEC §6, §10, §16, §19.1).

Convenções: **[F]** = fato verificado em fonte citada. **[I]** = inferência ou estimativa minha, a validar em benchmark. "não verificado" = procurei e não achei.

Observação de ambiente [F]: a máquina de desenvolvimento onde esta pesquisa rodou tem uma RTX 3060 de **12 GB** e 19 GB de RAM (`nvidia-smi`, `free -g`), então o alvo de 4 GB precisa ser simulado por flags (`--fit-target`, `-ngl`, `-c`) ou medido na máquina de 6 GB. Nada foi baixado nem instalado.

---

## 1. Resumo executivo

| Pergunta | Resposta |
|---|---|
| Runtime para 4 GB | **llama.cpp (`llama-server`)**, com GGUF. vLLM não é adequado ao alvo (ver §2). |
| Troca de modelo | Modo router nativo do `llama-server` (`--models-max`, `--models-memory-margin`, `--sleep-idle-seconds`). llama-swap fica como plano B. |
| Modelo base mais forte que cabe em 4 GB | **Qwen3.5-4B** (Apache-2.0), Q4_K_M 2,74 GB. |
| Meta "perto do Opus" | Não é sustentada pela evidência pública para tarefas abertas de engenharia. É plausível para uma **fração** das tarefas (classificação, extração, edições pequenas validadas por teste) com escalonamento. Ver §4. |
| Como medir | Harness de A/B no §19 com métrica de "taxa de escalonamento a custo igual de qualidade" (ver §5). |

---

## 2. llama.cpp contra vLLM

Versões na data: llama.cpp build b13146 (10/12/2026), vLLM v0.35.0 (08/12/2026), llama-swap v280 (07/12/2026), Ollama v0.40.21 (04/12/2026). [F] (GitHub API de cada repositório, releases/latest ou lista de releases).

| Critério | llama.cpp | vLLM | Peso para o sime |
|---|---|---|---|
| Licença | MIT [F: API GitHub] | Apache-2.0 [F: API GitHub] | Ambas servem |
| Requisitos de GPU | CUDA, Vulkan, ROCm, CPU. Binários prontos para Linux: `ubuntu-cuda-12.8-x64` (231 MB), `ubuntu-cuda-13.5-x64` (235 MB), `ubuntu-vulkan-x64` (37 MB), `ubuntu-x64` CPU (24 MB); libs CUDA (`cudart`) à parte, 444 a 594 MB [F: assets do release b13146] | Linux apenas; "vLLM does not support Windows natively", WSL é o caminho; GPU com compute capability 7.5 ou maior; Python 3.11 a 3.14; binários CUDA 13.0 por padrão, versões após 0.32.0 exigem driver com CUDA 13 [F: docs.vllm.ai/en/latest/getting_started/installation/gpu.html] | llama.cpp tem download único e sem Python |
| WSL2 | Funciona com o driver Windows; não instalar driver Linux dentro do WSL; WSL2 tem limites em memória unificada e pinned memory [F: docs.nvidia.com/cuda/wsl-user-guide/index.html] | Mesmo limite de WSL2, e a pilha PyTorch pesa mais em pinned memory | Risco maior para vLLM |
| GGUF e quantização | Formato nativo, Q2 a Q8, IQ4_XS, UD-Q4_K_XL etc. (tamanhos reais no §3) [F: HF `unsloth/Qwen3.5-4B-GGUF`] | GGUF é "experimental" e "under-optimized", exige plugin fora da árvore (`vllm-gguf-plugin`) [F: docs.vllm.ai/en/latest/features/quantization/gguf.html] | Decisivo: 4 GB depende de Q4 |
| Offload para CPU | `-ngl` (camadas na GPU), `-fit on` por padrão ajusta argumentos para caber na memória, `-fitt` margem por dispositivo (padrão 1024 MiB), `-fitc` contexto mínimo (padrão 4096), `-ot` coloca tensores específicos na CPU, `--cpu-moe` para MoE [F: llama.cpp `tools/server/README.md` linhas 79 a 91] | Docs consultadas não mencionam offload de pesos para CPU nesta página; não verificado nas demais | llama.cpp ganha |
| LoRA | `--lora` (vários, separados por vírgula), `--lora-scaled`, `--lora-init-without-apply`, `GET/POST /lora-adapters` para escala global e campo `lora` por requisição (`id`, `scale`) [F: `tools/server/README.md` linhas 95, 96, 253, 623, 1324 a 1353]. Adapters em formato GGUF (conversão via script do repo) [I] | LoRA multi-adapter maduro: `--max-loras`, `--max-lora-rank`, seleção pelo campo `model`, carga e descarga em execução via `/v1/load_lora_adapter` (exige `VLLM_ALLOW_RUNTIME_LORA_UPDATING=True`, com aviso de segurança) [F: docs.vllm.ai/en/latest/features/lora.html] | vLLM é mais rico, mas só em GPU maior |
| API OpenAI | `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, `/v1/models`, rerank (`/v1/rerank`) [F: README do server] | Sim [F: ecossistema, não reverificado] | Empate |
| Tool calling | `--jinja` habilita function calling no estilo OpenAI; handlers nativos por família de template, genérico como fallback; `parallel_tool_calls` opcional [F: `docs/function-calling.md` linhas 1 a 25] | Sim [não verificado nesta rodada] | Empate; validar por modelo |
| Saída estruturada | `--grammar`, `--grammar-file`, `-j/--json-schema`, `response_format` com `json_schema` [F: README do server] | Existe, não verificado | llama.cpp com GBNF é forte para roteador |
| Troca e descarga de modelo | Modo router: `--models-dir`, `--models-preset` (INI), `--models-max` (padrão 4), `--models-memory-margin` descarrega LRU até caber, `--no-models-autoload`; `--sleep-idle-seconds` descarrega modelo e KV após ociosidade [F: README do server linhas 237, 254, 2224 a 2240, 2637 a 2645] | Um modelo por processo; troca exige processo novo (usar llama-swap ou similar) [I] | llama.cpp ganha |
| KV cache | `-ctk/-ctv` (f16 por padrão; tipos quantizados permitidos), `--cache-prompt` ligado, `--cache-reuse`, `-cram` (padrão 8192 MiB em RAM), checkpoints de contexto, save/restore de slot em disco [F: README do server] | PagedAttention, prefix caching [conhecimento geral, não reverificado] | llama.cpp suficiente |
| Embeddings e rerank | `/v1/embeddings`, `/embedding`, `/reranking` com `--reranking` ou `--embedding --pooling rank` [F: README do server] | Suporta [não verificado] | llama.cpp serve os dois |
| Concorrência | Slots (`id_slot`); pensado para poucos usuários | Batching contínuo para muitos usuários [conhecimento geral] | Sime é 1 usuário: não precisa |
| Instalador | Um tarball, sem Python. Pode ser baixado pelo `sime setup` de GitHub Releases | `pip` com PyTorch (vários GB, não medido) e Python 3.11+ [I] | llama.cpp ganha |

**Ollama (só referência de instalação e distribuição).** MIT, 189,8 mil estrelas, v0.40.21 [F: API GitHub]. É um instalador com daemon que gerencia modelos por nome e baixa pesos de um registro. Serve de modelo de UX para `sime setup` (um comando, daemon que sobe sob demanda), mas o sime deve falar direto com `llama-server` para controlar flags de memória, LoRA e gramática. Detalhes de empacotamento do Ollama: não verificados nesta rodada.

**llama-swap** (alternativa ao router nativo): binário único, YAML, troca por campo `model`, `ttl` de descarga, backends llama.cpp e vLLM, MIT, 6,4 mil estrelas [F: github.com/mostlygeek/llama-swap e API]. O router nativo já cobre troca por memória, então llama-swap só entra se o router nativo mostrar defeito.

### Recomendação de runtime para 4 GB

1. **`llama-server` com GGUF**, baixado como binário pronto (variante CUDA 12.8 e 13.5 conforme o driver; fallback Vulkan/CPU). [F] binários existem; [I] o `sime setup` escolhe pela saída de `nvidia-smi`.
2. Rodar em **modo router** com `--models-max 1` no alvo de 4 GB (execução sequencial, como a SPEC §6.2 já prevê), `--models-memory-margin` e `--sleep-idle-seconds`. Embeddings e reranker são processos pequenos (0,3 a 0,7 GB) que podem coexistir ou rodar na CPU. [I]
3. Adapters LoRA via `--lora ... --lora-init-without-apply` e escolha por requisição. **Risco [I]:** o formato e a qualidade de LoRA sobre base quantizada em llama.cpp precisam de teste próprio; não achei medição pública que eu possa citar.
4. vLLM fica **fora do MVP**. Reavaliar só se o sime ganhar um modo "servidor com GPU grande" (>= 16 GB), onde LoRA dinâmico e batching compensam.
5. Registrar como decisão do dono: usar o binário do llama.cpp como dependência baixada no setup (o repo não redistribui, conforme o briefing).

---

## 3. Modelos candidatos por classe (§6.1)

Todos os tamanhos de arquivo vêm da API do Hugging Face (`?blobs=true`) em 10/12/2026 [F]. Licença vem do `cardData` da API [F]. A coluna VRAM é **[I]**: pesos mais KV cache mais cerca de 0,6 a 0,9 GB de buffers CUDA e overhead (estimativa minha, a medir). No WSL2 com Windows usando a GPU para tela, contar 0,3 a 0,8 GB a menos disponíveis [I].

Cálculo de KV do Qwen3.5-4B [I a partir de F]: o card informa 32 camadas em 8 blocos de 3 camadas Gated DeltaNet + 1 de atenção, então só **8 camadas** têm KV; 4 cabeças KV de dimensão 256 [F: HF `Qwen/Qwen3.5-4B`]. KV fp16 = 8 x 2 x 4 x 256 x 2 B = 32 KB por token, ou seja ~0,5 GB em 16k e ~1,0 GB em 32k; com `-ctk q8_0 -ctv q8_0`, metade. O estado das camadas DeltaNet é de tamanho fixo (valor não medido).

### 3.1 Resumo por classe

| Classe (§6.1) | Escolha principal | Alternativa | Observação |
|---|---|---|---|
| Roteador / classificador (1B a 2B) | **Embeddings + classificador leve** (nível 0) e, se precisar de LLM, **Qwen3.5-0.8B ou 2B** com GBNF | Gemma 4 E2B | Roteamento por LLM só quando as regras determinísticas e o classificador de embeddings não decidem |
| Código (3B a 4B, 7B a 8B) | **Qwen3.5-4B** (4 GB); **Qwen3.5-9B** com offload parcial (6 GB) | Gemma 4 E4B (offload do PLE, ver nota) | Não achei coder oficial pequeno e recente: a linha Coder da Qwen é Qwen3-Coder-30B-A3B e Qwen3-Coder-Next (grandes) [F: lista HF da org Qwen] |
| Planejamento / raciocínio | Qwen3.5-4B em modo thinking (padrão do modelo) | Qwen3.5-9B | Thinking consome contexto e tempo; limitar orçamento de tokens de raciocínio |
| Tool calling | Qwen3.5-4B / 9B | Nemotron 3.5 Bolt (não cabe em 4 GB) | Ver nota de divergência de benchmark abaixo |
| Sumarização | Qwen3.5-2B ou 4B sem thinking; Granite 4.2 3B | Gemma 4 E2B | Sem benchmark público verificado de sumarização para esses modelos |
| Embeddings | **Qwen3-Embedding-0.6B** Q8_0; **embeddinggemma-2** | nomic-embed-code (só código) | Rodam em CPU sem custo de VRAM, se necessário |
| Reranker | **Qwen3-Reranker-0.6B** | Nemotron-3.5-Rerank-1B (licença OpenMDW) | llama.cpp serve via `/v1/rerank` |

### 3.2 Tabela detalhada

| Modelo | Params | Quant sugerida (arquivo) | VRAM estimada [I] | Licença [F] | Benchmarks públicos (fonte) |
|---|---|---|---|---|---|
| **Qwen3.5-4B** (`Qwen/Qwen3.5-4B`, criado 27/02/2026) | 4,66 B, multimodal, contexto nativo 262k | Q4_K_M 2,74 GB; IQ4_XS 2,48 GB; UD-Q4_K_XL 2,91 GB; Q8_0 4,48 GB (`unsloth/Qwen3.5-4B-GGUF`) | Q4_K_M com 16k de contexto e KV q8: ~3,4 a 3,8 GB. 32k fp16 estoura 4 GB | Apache-2.0 | MMLU-Pro 79,1; LiveCodeBench v6 55,8; IFEval 89,8; BFCL-V4 50,3; TAU2 79,9; OJBench 24,1 (card oficial, vendor-reported). Terceiro: NVIDIA mediu Q4_K_M com BFCL-v3 70,56, Tau2 61,74 e RULER 95,37 (card `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB`) |
| **Qwen3.5-2B** | 2,27 B | Q4_K_M 1,28 GB; Q8_0 2,01 GB | ~2,0 a 2,5 GB em 16k | Apache-2.0 | Não verificado (card não lista) |
| **Qwen3.5-0.8B** | 0,87 B | Q4 (tamanho do arquivo não verificado; ~0,5 GB por estimativa) | < 1,5 GB | Apache-2.0 | Não verificado |
| **Qwen3.5-9B** (6 GB) | 9,65 B | IQ4_XS 5,17 GB; Q4_K_M 5,68 GB | Não cabe inteiro em 6 GB com KV; offload parcial de camadas (`-ngl`) e mais lento | Apache-2.0 | MMLU-Pro 82,5; LiveCodeBench v6 65,6; IFEval 91,5; BFCL-V4 66,1; TAU2 79,1; OJBench 29,2 (card oficial) |
| **Gemma 4 E4B-it** | 4,5 B efetivos, 8 B totais com Per-Layer Embeddings; janela deslizante 512; 128k | Q4_K_M **4,98 GB**; IQ4_XS 4,72 GB (`unsloth/gemma-4-E4B-it-GGUF`) | O arquivo inteiro não cabe em 4 GB. Só com tabelas PLE na RAM (`-ot`), **não testado** | Apache-2.0 | LiveCodeBench v6 52,0; MMLU-Pro 69,4; Tau2 42,2; Codeforces ELO 940; BFCL não listado (card oficial) |
| **Gemma 4 E2B-it** | 2,3 B efetivos, 5,1 B totais | Q4_K_M 3,11 GB; IQ4_XS 2,98 GB | ~3,6 a 4,0 GB: no limite em 4 GB | Apache-2.0 | LiveCodeBench v6 44,0; MMLU-Pro 60,0; Tau2 24,5 (card oficial) |
| **Nemotron 3.5 Bolt E4B** (pós-treino do Gemma 4 E4B) | 8 B totais, 4 B efetivos | Q4_K_M **6,18 GB** (apesar do sufixo "4GB" no nome do repo) | Não cabe em 4 GB | OpenMDW-1.1 (Gemma 4 base é Apache-2.0) | BFCL-v3 67,31; Tau2 52,32; IFBench 64,00; RULER 64K 85,76 (card NVIDIA). Foco: assistente de voz e tool use, sem código |
| **Nemotron 3.5 Bolt E2B** | n/d | Q4_K_M **4,09 GB** (sufixo "2GB" no nome do repo) | Não cabe em 4 GB | OpenMDW-1.1 | Não verificado |
| **Granite 4.2 3B** (`ibm-granite/granite-4.2-3b-GGUF`) | "3B" no título, "4B" nos metadados | Q4_K_M 2,24 GB; Q8_0 3,89 GB | ~3 GB em 16k [I] | Apache-2.0 | Não verificado (card GGUF não lista) |
| **Qwen3-Embedding-0.6B** | 0,60 B | Q8_0 0,64 GB (`Qwen/Qwen3-Embedding-0.6B-GGUF`) | ~0,8 a 1,0 GB ou CPU | Apache-2.0 | MTEB: não verificado |
| **embeddinggemma-2** | 0,74 B | Q8_0 0,31 GB (`ggml-org/embeddinggemma-2-GGUF`, tamanho como listado) | < 1 GB ou CPU | Apache-2.0 | MTEB: não verificado |
| **Qwen3-Reranker-0.6B** | 0,60 B | Q8_0 (`ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF`; tamanho do arquivo não verificado, ~0,65 GB por estimativa) | < 1 GB | Apache-2.0 | Não verificado |
| jina-embeddings-v5-text-small | 0,60 B | GGUF existe | n/d | **CC-BY-NC-4.0: excluir** (não permite uso comercial; o projeto precisa de licença que permita distribuição aberta) | n/d |

Notas importantes:

- **Divergência de benchmark [F]:** o card da Qwen dá BFCL-V4 50,3 e TAU2 79,9 para o 4B; a NVIDIA mediu o mesmo modelo em Q4_K_M com BFCL-v3 70,56 e Tau2 61,74. Versões de benchmark diferentes, harness diferente e quantização diferente mudam muito os números. **Não comparar números entre fontes**; o sime deve medir os seus próprios (§5).
- **Nomes de repo enganam [F]:** "Bolt-E4B-4GB" tem arquivo de 6,18 GB e "Bolt-E2B-2GB" tem 4,09 GB. Verificar sempre o tamanho real do arquivo.
- **Thinking por padrão [F]:** o Qwen3.5-4B gera raciocínio antes da resposta, salvo desligamento por parâmetro de API. Para classificação e sumarização, desligar.
- **MoE com offload de especialistas [I]:** existem modelos grandes esparsos recentes (Qwen4-35B-A3B, criado 03/12/2026 [F: lista HF], Qwen3-Coder-30B-A3B). Com `--cpu-moe` os especialistas ficam na RAM e só a atenção na GPU, o que pode caber em 4 GB, mas exige >= 20 GB de RAM e a velocidade não foi medida por mim. Candidato para a classe "7B a 8B" depois da Fase 0, não para o MVP.
- **RAM da máquina de desenvolvimento [F]:** 19 GB, então MoE de 30B a 35B em Q4 (~18 a 20 GB, estimativa [I]) já é apertado.

---

## 4. Viabilidade da meta "qualidade de Opus" (§19.1)

### 4.1 O que a evidência pública mostra

| Evidência | Resultado | Fonte |
|---|---|---|
| SWE-bench Verified, topo da tabela | Claude Opus 5: 96,0% (reportado pelo provedor); Opus 4.8: 88,6%; Opus 4.5: 80,9%. Agregador de terceiros, atualizado em 03/12/2026 | llmlearner.com/rankings/swe-bench-verified |
| SWE-bench Verified, menores modelos da mesma tabela | MiniCPM5-2B 46,4% e Spark-X2.5-4B 41,6%, ambos auto-reportados; **nenhum Qwen3.5-4B/9B listado**; o card oficial do Qwen3.5-4B e 9B não publica SWE-bench | mesma página; HF `Qwen/Qwen3.5-4B` e `-9B` |
| Modelos de porte médio | Qwen3.5-27B 72,4%; Qwen3.5-35B-A3B 69,2% (agregadores, sem harness padronizado) | llmlearner.com; codesota.com/benchmark/swe-bench-verified-agentic |
| Ajuste fino de agente pequeno | SWE-agent-LM-32B (SWE-smith): 40,2% pass@1 no SWE-bench Verified com 50 mil instâncias sintéticas de 128 repositórios | arxiv.org/abs/2504.21798 |
| Aider polyglot | Topo: gpt-5 (high) 88,0%. **Nenhum modelo local <= 10B na tabela**; última atualização 20/11/2025, ou seja, desatualizada | aider.chat/docs/leaderboards/ |
| BFCL V4 | Leaderboard existe (atualizado 12/04/2026), mas a tabela não foi extraída: **não verificado**. Só tenho números de cards (acima) | gorilla.cs.berkeley.edu/leaderboard.html |
| Roteamento RouteLLM | Redução de custo de mais de 85% (MT Bench), 45% (MMLU), 35% (GSM8K) frente ao GPT-4 puro, mantendo 95% do desempenho; no MT Bench 26% de chamadas ao modelo forte (14% com augmentação) | lmsys.org/blog/2024-07-01-routellm/ |
| Cascata FrugalGPT | Citado em estudos secundários com custo muito menor a acurácia igual; **número exato não verificado na fonte original** | resultado de busca, não aberto |
| LoRA por tarefa | LoRA Land: 310 modelos LoRA 4-bit, 10 bases, 31 tarefas, superam o GPT-4 em média por 10 pontos e a base por 34; 25 LoRAs Mistral-7B servidos em uma A100 80 GB (LoRAX) | arxiv.org/abs/2405.00732 |
| Tese de SLMs em agentes | NVIDIA argumenta que SLMs bastam para muitas invocações repetitivas e especializadas, com sistemas heterogêneos onde conversa geral é necessária | arxiv.org/abs/2506.02153 |

### 4.2 Leitura honesta [I]

| Tipo de tarefa | Distância para o Opus | Dá para fechar? |
|---|---|---|
| Classificação, roteamento, extração com esquema | Pequena | Sim, com LoRA ou few-shot mais gramática JSON. Resultado do LoRA Land vale para tarefas estreitas com dados rotulados |
| Sumarização e resumo de contexto | Média | Parcialmente; qualidade medida por LLM-juiz e por checagem de referências à fonte |
| Chamada de ferramenta com esquema fechado | Média | Sim, com gramática e validação determinística; falha em encadeamentos longos (Tau2 e BFCL multi-turn mostram quedas grandes entre modelos de 4B, ver divergência acima) |
| Edição de código pequena e localizada com teste que valida | Grande, mas com rede de segurança | Parcial: pass@k local com verificação por teste, depois escalonar |
| Resolução de issue em repositório real (SWE-bench) | **Muito grande** | Não com 4 GB. Os melhores resultados de modelos pequenos que achei (~40 a 46%) são auto-reportados ou de 32B, contra 88 a 96% de modelos de ponta |
| Planejamento arquitetural, depuração ambígua, decisões de design | **Muito grande** | Não; manter no Opus (nível 4) |

O que não encontrei: nenhum estudo público comparando um **sistema** de modelos de 4 GB especializados com cascata contra o Opus em tarefas agênticas. A tese de SLMs e os resultados de roteamento mostram redução de custo, não paridade de qualidade em tarefas difíceis. Os ganhos reportados de roteamento (RouteLLM) vêm de pares modelo forte/fraco em benchmarks de chat e múltipla escolha, não de código agêntico.

### 4.3 Fração local razoável (estimativa, não medida) [I]

| Faixa | Fração das chamadas (por contagem) | Observação |
|---|---|---|
| Nível 0 (determinístico: ripgrep, tree-sitter, git, testes) | 30 a 50% | Sem modelo |
| Nível 1 e 2 (4B local, validado) | 20 a 35% | Contexto, sumário, extração, edição pequena |
| Nível 3 e 4 (nuvem) | 20 a 40% | Planejamento, depuração difícil, falhas de validação |

Esses números **são hipóteses para o benchmark confirmar ou derrubar**. Por tokens ou custo, a fração na nuvem tende a ser maior, porque as tarefas difíceis consomem mais.

**Veredito:** "qualidade comparável à do Opus" como propriedade do conjunto local não é defensável hoje. É defensável como propriedade do **sistema com escalonamento**: o Opus resolve o que o local não valida. A meta mensurável deveria ser reescrita como "X% da taxa de sucesso do Opus a Y% do custo remoto", em vez de "qualidade do Opus em 4 GB". Isso muda a SPEC §19.1 e precisa de decisão do dono.

---

## 5. Como medir (§19)

1. **Conjunto de tarefas próprio e congelado**: 60 a 100 tarefas em 4 baldes (classificação/extração, sumário, edição pequena com teste, tarefa agêntica multi-arquivo). Incluir repositórios do próprio autor, com testes. Evitar contaminação: não usar tarefas públicas conhecidas como único conjunto. [I]
2. **Braços do experimento** (alinhados com a SPEC §19): (a) Opus puro; (b) Qwen3.5-4B puro; (c) 4B com pré-prompts por agente; (d) 4B + LoRA por tarefa; (e) cascata local com validação determinística e escalonamento; (f) cascata + roteador.
3. **Métricas por tarefa**: sucesso (teste passa), qualidade (rubrica ou juiz independente do avaliado), latência, tokens locais e remotos, custo, VRAM e RAM de pico, taxa de escalonamento, retries, erros de ferramenta (lista da SPEC §19).
4. **Métrica-chave**: curva "taxa de sucesso do sistema contra fração de tarefas escalonadas", com o Opus como teto. Reportar o ponto em que o sistema atinge 80%, 90% e 95% do sucesso do Opus e o custo remoto nesse ponto.
5. **Calibração do roteador**: treinar/regular o limiar de escalonamento em metade das tarefas, avaliar na outra metade.
6. **Controles**: mesma temperatura e semente quando possível; 3 rodadas para tarefas não determinísticas; registrar versão do modelo, quantização, build do llama.cpp e flags.
7. **Ordem**: primeiro medir (b) contra (a) por balde para saber onde o 4B já basta, antes de investir em LoRA e cascata.
8. **Hardware**: rodar na máquina de 6 GB e simular 4 GB com `-ngl`, `-c` e `--fit-target`; confirmar em uma máquina real de 4 GB antes de declarar o alvo atendido.

---

## 6. Dúvidas para o dono

1. Reescrever a meta §19.1 para "fração do sucesso do Opus a fração do custo" em vez de "qualidade comparável"?
2. Aceitar llama.cpp como único runtime do MVP, com vLLM fora do escopo?
3. Qwen3.5-4B como modelo base de referência (Apache-2.0, 2,74 GB), com Qwen3.5-9B como opção de 6 GB?
4. Política de nuvem: quais provedores no nível 3 e se há dados que nunca saem da máquina?
5. Quanto de RAM o usuário-alvo tem? Isso decide se MoE com offload de especialistas entra.

## Fontes

- llama.cpp: https://github.com/ggml-org/llama.cpp (README do server em `tools/server/README.md`, `docs/function-calling.md`, releases)
- vLLM: https://docs.vllm.ai/en/latest/getting_started/installation/gpu.html , https://docs.vllm.ai/en/latest/features/lora.html , https://docs.vllm.ai/en/latest/features/quantization/gguf.html
- llama-swap: https://github.com/mostlygeek/llama-swap
- CUDA no WSL: https://docs.nvidia.com/cuda/wsl-user-guide/index.html
- Cards e tamanhos: https://huggingface.co/Qwen/Qwen3.5-4B , https://huggingface.co/Qwen/Qwen3.5-9B , https://huggingface.co/google/gemma-4-E4B-it , https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB , https://huggingface.co/ibm-granite/granite-4.2-3b-GGUF , API https://huggingface.co/api/models/{id}?blobs=true
- Benchmarks e estudos: https://llmlearner.com/rankings/swe-bench-verified , https://aider.chat/docs/leaderboards/ , https://gorilla.cs.berkeley.edu/leaderboard.html , https://lmsys.org/blog/2024-07-01-routellm/ , https://arxiv.org/abs/2405.00732 , https://arxiv.org/abs/2504.21798 , https://arxiv.org/abs/2506.02153
