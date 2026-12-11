# ADR 0008: ciclo de vida do modelo, várias telas, repouso e embeddings na GPU

**Status:** decidido pelo dono (desligar ao fechar, compartilhar entre telas, fila justa, paralelismo opcional, repouso de 30 s, embeddings na GPU acima de 4 GB, raciocínio visível e lista de pastas no setup); detalhes de implementação decididos pelo agente em 11/12/2026, revisáveis pelo dono
**Base:** SPEC §6 (Model Manager), §13 (eventos) e §17 (dados locais); ADR 0003 (embeddings na CPU), ADR 0005 (modo longo e modelo forte), ADR 0007 (janela de 256k)

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Fechar desliga | Ao sair (fim do Ink, `/exit`, SIGINT, SIGTERM, SIGHUP de terminal fechado), a tela apaga a própria lease e desliga os servidores de chat e de embedding **se nenhuma outra lease viva sobrou**. Os sinais usam `process.on` (não `once`) | Decisão do dono. Medido: com `once`, o `signal-exit` do Ink se via como único ouvinte e re-emitia o sinal, matando o processo antes da limpeza |
| 2 | Estado compartilhado | `~/.sime/run` (respeita `SIME_HOME`): `chat-server.json` e `embedding-server.json` (estado `loading`, `running` ou `stopped`, com pid, porta, modelo, janela, modo, camadas na GPU, slots e VRAM estimada), `chat.lock` e `embedding.lock`, `leases/<pid>.json` e `queue/`. Escrita atômica (temporário e `rename`) | Arquivos bastam para poucas telas numa máquina; nada de daemon novo |
| 3 | Identidade de processo | pid mais o instante de início (`/proc/<pid>/stat`, campo 22); zumbi conta como morto. Lease, ticket e trava de processo morto são apagados por quem os encontra | O pid sozinho é reaproveitado pelo sistema |
| 4 | Trava | Criada com `link()` de um temporário (atômico, falha se existe, já com o dono e um token único dentro). Quem julga o dono morto guarda o conteúdo julgado, renomeia a trava e compara: se nesse meio-tempo outra tela já a quebrou e criou uma viva, ela volta ao lugar. O `unlock` só apaga se o conteúdo ainda é o seu | `wx` deixaria uma janela com a trava vazia; comparar com o conteúdo relido depois do julgamento apagaria a trava viva de outra tela (achado da revisão) |
| 5 | Servidor destacado | `llama-server` sobe com `detached` (setsid) e `unref`: sobrevive à tela que o criou e ao terminal. Quem desliga usa SIGTERM, 5 s, SIGKILL, pelo pid registrado | Outra tela pode estar usando o servidor |
| 6 | Troca segura | Quem vai trocar ou desligar marca `hold` no registro **antes** de olhar quem está ocupado; quem vai usar marca-se ocupado (ticket ou lease) **antes** de ler o registro. Um dos dois sempre vê o outro. O provedor relê o endereço do servidor antes de cada pedido | Sem isso, uma tela leria a porta de um servidor prestes a morrer |
| 7 | Fila justa | Um ticket por **turno** local, numerado por um contador sob trava própria (`queue.lock`), então a ordem dos nomes é a ordem de chegada. Com N slots, os N primeiros são atendidos; quem espera emite `turn.activity` `queued` com "Na fila, 1 na frente: outra tela do sime está usando o modelo". Turno remoto não entra na fila. Chamada local fora de turno (subagente, provedor) entra pelo próprio provedor; dentro do turno da mesma tela divide o ticket, e cada chamador desiste pelo próprio sinal. Durante uma aprovação humana a tela devolve o ticket e volta ao fim da fila depois | Por turno e não por passo: alternar telas a cada passo jogaria fora o cache do prompt. Numerar pelo relógio lido antes da escrita podia furar a ordem; segurar o ticket durante a aprovação travava as outras telas por minutos (achados da revisão) |
| 8 | Modelo diferente | Uma tela que pede outro modelo (forte ou janela longa) espera (até 120 s, com status) as outras telas atendidas terminarem o turno; nunca sobem dois modelos de chat. Enquanto espera, devolve o ticket, para duas telas querendo modos diferentes não esperarem uma pela outra. A janela longa do mesmo arquivo atende pedido normal quando a troca teria de esperar | Decisão do dono (usar o que está lá ou esperar) |
| 9 | Volta ao normal | Os relógios de 5 min do forte e do longo (ADR 0005) saíram: o próximo pedido normal troca de volta se ninguém mais está no meio de um turno, e o repouso de 30 s desliga de qualquer jeito | O repouso cobre o que o relógio fazia |
| 10 | Repouso | Sem ticket na fila e sem atividade há `localModel.idleUnloadSeconds` (padrão 30; 0 desliga), qualquer tela desliga o servidor de chat (relógio de 2 s; a trava ocupada pula a volta). Atividade = digitação (`Harness.notifyUserActivity`, gravada na lease no máximo 1 vez/s) e fim de turno, somando todas as telas. Digitar com o modelo desligado já carrega em segundo plano; enviar a mensagem espera a carga. **Nota (ADR 0009):** antes de desligar (repouso, troca de modo, última tela) o slot é salvo no disco e restaurado no próximo pedido da conversa; digitar também aquece o prefixo fixo quando ele ainda não tem arquivo, com um ticket na fila | Decisão do dono |
| 11 | Abertura | O sime continua carregando (ou reaproveitando) o modelo ao abrir; sem uso, ele vai ao repouso em 30 s | Erro de runtime aparece antes do chat, como antes |
| 12 | Paralelismo | `localModel.parallelSlots` (1 a 4, padrão 1). `-np N` com `-c` = janela vezes N e `--no-kv-unified`: cada pedido tem a janela inteira. Precisa do modelo inteiro mais N KV mais 512 MiB de folga na VRAM livre (ou KV extra mais 2 GB de reserva na RAM, sem GPU). `sime parallel <n>` valida contra a memória de agora (a VRAM do chat do sime conta como livre, porque ele será trocado) e recusa dizendo quanto precisa e quanto há. Na carga, se não couber mais, atende 1 por vez e avisa. Forte e janela longa sempre com 1 slot | Decisão do dono: nunca automático, nunca a máquina inteira. Medido no b13146: `-np 2 -c 32768` dá `n_ctx_slot = 16384` (o llama-server divide `-c` entre os slots) |
| 13 | Threads | Chat e embeddings com `-t` igual à metade dos núcleos lógicos (os físicos, na prática) | O PC continua usável durante inferência e indexação |
| 14 | Embeddings: onde | Setup: `device: "gpu"` com mais de 4 GB de VRAM, `"cpu"` (GPU escondida) com 4 GB ou menos. `"gpu-assist"` (Fase 2) vale como `"gpu"`. Na hora de subir: GPU com todas as camadas se a VRAM livre comporta os 1180 MiB mais a folga de 512 MiB e o chat não está subindo; senão CPU. Servidor com `-c 4096 -ub 512 -b 512` | Decisão do dono; a regra "na GPU quando couber" virou só proteção para quando outros programas ocupam a VRAM. O lote de 512 não muda o vetor (o Qwen3-Embedding é causal com pooling no último token e divide o trecho em ubatches: cosseno 0,99978 contra `-ub 2048` no maior trecho real) e corta a VRAM de 1746 para 1172 MiB sem perder velocidade (medições abaixo). `-c 4096` cobre o pior trecho do chunker (4000 caracteres; hexadecimal dá 3515 tokens) |
| 15 | Janela do chat | `selectContextTokens` desconta 1180 MiB de embedding quando ele vai para a GPU | Os dois precisam caber juntos. Numa GPU de 6 GB: 6144 - 1024 - 1180 = 3940 MiB, e o 4B a 32k pede 3552: fica com 32k (64k pediria 4256) |
| 16 | Chat tem prioridade | Antes de subir, se a VRAM livre não comporta o chat com a folga, o Model Manager desliga o servidor de embedding que está na GPU, esperando o lote em andamento de qualquer tela (até 30 s). Enquanto o chat está subindo, a indexação de qualquer tela espera antes de cada lote sem se marcar ocupada, então o servidor é cedido entre lotes; o próximo lote sobe na CPU. Se mesmo assim não sair, o chat sobe com menos camadas na GPU e avisa, em vez de falhar. Na CPU, a volta para a GPU é conferida no máximo a cada 30 s, entre lotes | O indexador nunca perde trabalho: cada lote de 16 trechos garante o servidor e relê o endereço, e um lote que falha na troca é repetido uma vez. Sem ceder entre lotes, uma indexação contínua impedia o chat de subir (achado da revisão) |
| 17 | Embeddings compartilhados | Mesmo registro, trava e leases do chat: uma tela usa o servidor de embedding de outra; o repouso continua de 10 min (somando as telas); a última tela a sair desliga | Coube sem complicar: o mecanismo é o mesmo do chat, sem fila |
| 18 | Raciocínio visível | Provedor Anthropic emite `reasoning_delta` a cada `thinking_delta`; o laço vira `assistant.reasoning.delta` (só tela, não persiste, subagente não repassa). O bloco assinado segue só no histórico. O local continua com `thinking: "off"` | Decisão do dono |
| 19 | Andamento do turno | `turn.activity` com `phase` e `message`: `queued`, `retrieving-context`, `waiting-model`, `reasoning`, `responding`, `running-tool`, `waiting-approval` e `idle` (fim do turno). De subagente chega com `agentRunId`. Não persiste | A tela nunca fica parada sem dizer o que acontece |
| 20 | Eventos do modelo | `model.loading` (novo, não persiste), `model.loaded` e `model.unloaded` com `reason` legível e `mode`. Cada tela observa o registro a cada 2 s e emite também o que outra tela fez ("já carregado por outra tela do sime", "sem uso há 30s", "a última tela do sime foi fechada") | A tela mostra "Carregando modelo…" e "Modelo em repouso" sem saber de onde veio a mudança |
| 21 | Setup avisa | Antes de qualquer download, `sime setup` lista executável, runtime, modelos, embeddings, Chromium, pacotes baixados, config e credencial (0600), sessões, índices, memória, logs e `run`, com os caminhos de `SimePaths` e o tamanho de cada coisa | Decisão do dono |
| 22 | Última tela saindo | `releaseIfLast` marca `hold` antes de olhar as leases e o tira se apareceu outra | Uma tela aberta no meio do desligamento receberia o endereço do servidor que estava morrendo (achado da revisão) |
| 23 | Sair durante a carga | A saída aborta a carga em andamento (o llama-server em subida é encerrado) e não espera a fila da própria tela. Um segundo Ctrl+C sai na hora (código 130): a lease já foi apagada no primeiro e os servidores ficam para a próxima tela adotar | Ctrl+C durante a carga esperava o modelo terminar de subir (achado da revisão) |
| 24 | `sime index` | Trata SIGINT, SIGTERM e SIGHUP como o chat: apaga a lease e desliga o embedding se for a última tela | Ctrl+C no meio da indexação deixava o servidor de embedding vivo na GPU |
| 25 | Adoção ao abrir | Cada tela observa e confere ociosidade ao abrir e a cada 2 s (chat) ou 5 s (embedding): servidor sem lease viva é adotado e desligado pelo repouso | Órfão de tela morta não fica para sempre enquanto houver uma tela aberta |
| 26 | Permissões | `~/.sime/run` e subpastas 0700; registros, leases, tickets e travas 0600. Temporários e travas renomeadas esquecidos há mais de 60 s são apagados ao abrir | O estado diz quais processos e portas o sime usa |

**Nota (ADR 0009):** a fila continua por turno, mas trocar de tela deixou de jogar fora o cache: a tela que assume o slot salva a conversa que estava nele e restaura a sua (ou o prefixo aquecido). O estado de quem está no slot fica em `~/.sime/run/chat-slot.json`.

## API para a tela

- `Harness.notifyUserActivity(): void`: chamar a cada tecla (barato). Zera o relógio de repouso e carrega o modelo em segundo plano se estiver desligado.
- Eventos novos: `model.loading { modelId, contextTokens, mode, reason }`, `assistant.reasoning.delta { text }`, `turn.activity { phase, message, agentRunId? }`. `model.loaded` ganhou `mode?` e `reason?`; `model.unloaded` ganhou `reason?`.

## Medições

Máquina do autor: WSL2, GTX 1660 Super 6 GB (o Windows ocupa ~1 GB), 12 núcleos lógicos, 16 GB de RAM; llama.cpp b13146 CUDA 12.8.

- **Embeddings, Qwen3-Embedding-0.6B Q8_0, todas as camadas na GPU, 480 trechos reais sorteados do índice de 12.343 trechos desta máquina (média de 667 caracteres, maior com 1469 tokens), lotes de 16:**

  | `-c` / `-ub` / `-b` | Trechos/s | Pico de VRAM |
  |---|---|---|
  | 8192 / 2048 / 2048 (antes) | 6,9 | 1746 MiB |
  | 4096 / 1024 / 1024 | 6,9 | 1322 MiB |
  | **4096 / 512 / 512 (escolhido)** | **7,3** | **1172 MiB** |
  | 2048 / 512 / 512 | 7,2 | 949 MiB |

  `-c 2048` foi descartado: um trecho de 4000 caracteres hexadecimais (3515 tokens) é recusado ("exceeds the available context size"). Cosseno entre `-ub 2048` e `-ub 512` no maior trecho real: 0,99978.
- **CPU contra GPU:** com `-c 4096 -ub 512`, 96 trechos reais na CPU (GPU escondida, `-t 6`) deram **0,7 trechos/s** contra **7,3** na GPU: ~10x. O índice de 12.343 trechos desta máquina leva ~28 min na GPU contra ~4,9 h na CPU.
- Primeira medição (trechos sintéticos de 1500 caracteres do `src/`, `-c 8192 -ub 2048`): GPU 4,5 trechos/s, CPU 0,8 trechos/s. O comentário antigo do código (Fase 2) citava ~7 trechos/s na CPU com outro conjunto; os números de cada linha valem entre si.
- **Paralelismo:** `-np 2 -c 32768` no b13146 registrou `n_slots = 2, n_ctx_slot = 16384, kv_unified = 'false'`.
- **Duas telas do executável compilado** (`dist/sime`, `~/.sime` real, pastas diferentes), contando processos pelo `ps` (o `nvidia-smi` do WSL não lista processos):
  - antes: 0 servidores de chat, 1011 MiB usados;
  - duas telas abertas: **1 servidor de chat**, 5314 MiB;
  - SIGHUP na primeira (terminal fechado): a tela sai, o servidor fica (5240 MiB);
  - SIGTERM na segunda: **0 servidores**, 1022 MiB.
- **`sime index` com Ctrl+C** (executável compilado, pasta nova com o `src/`): sai com 130 e, como última tela, desliga o embedding (`"reason": "a última tela do sime foi fechada"`). Com outra tela viva, o servidor fica.
- **Repouso real:** uma tela aberta sem digitar, servidor desligado em ~35 s com `"reason": "sem uso há 30s"` no registro.
- Com a config antiga desta máquina (64k), havia ~4,8 GB livres: o chat subiu com 31 de 32 camadas na GPU e os embeddings, abertos depois, ficaram na CPU pela regra de proteção.

## Limitações conhecidas

- **Todas as telas mortas por SIGKILL (ou segundo Ctrl+C na saída):** o servidor fica órfão até o próximo `sime` abrir; ele o adota e o repouso o desliga em 30 s (embedding em 10 min). Não há vigia fora do sime. O `sime index` só adota o servidor de embedding, não o de chat.
- **VRAM medida durante a saída de outro servidor:** numa rodada com servidores de um teste anterior ainda morrendo, o plano de camadas leu VRAM livre que logo deixou de existir; o llama.cpp registrou "failed to fit params" e ficou sem responder ao `/health` até a saída da tela abortar a carga. Numa rodada limpa logo depois, tudo funcionou. Não há nova medição de VRAM depois de subir.
- **Trecho acima de 4096 tokens:** o servidor de embedding o recusa e o lote falha; o chunker corta em 4000 caracteres, o que só passa disso com texto muito fora do comum.
- **Fila por turno:** um turno longo de agente (até 25 passos) segura as outras telas até terminar. Com `sime parallel 2` as duas andam juntas, se couber.
- **Config gravada antes deste ADR:** quem fez o setup antes deste ADR mantém a janela e o `device` antigos (`gpu-assist` vale como `gpu`). Numa GPU de 6 GB com 64k, chat e embeddings não cabem juntos e os embeddings ficam na CPU enquanto o chat está carregado. Por isso o estado do setup ganhou `rulesVersion` (agora 2): rodar `sime setup` com um estado de versão anterior refaz as etapas `model`, `download`, `embedding` e `config` sem baixar de novo o que já foi verificado, e avisa na tela.
- **Quebra de trava:** a troca por `rename` e `link` fecha a corrida na prática, mas duas telas quebrando a mesma trava morta no mesmo microssegundo ainda poderiam se cruzar.
- **Sem NVIDIA (Vulkan ou CPU):** a VRAM livre não é lida; embeddings sempre na CPU.
- **macOS:** sem `/proc`, a identidade é só o pid.
- **Tela:** a interface Ink ainda não chama `notifyUserActivity` nem mostra `turn.activity`, `model.loading` e o raciocínio; fica para a reforma da tela.
