# ADR 0009: cache do prompt no disco, prefixo aquecido e contexto mantido no histórico

**Status:** decidido pelo dono (salvar e restaurar o slot por conversa, limite de 5 conversas, prefixo aquecido ao digitar, contexto recuperado mantido nas mensagens antigas; menos checkpoints e teto de 3 GB em 11/12/2026); detalhes de implementação decididos pelo agente em 11/12/2026, revisáveis pelo dono
**Base:** SPEC §6.3, §7.4 e §13; ADR 0003 (decisão 12, substituída aqui), ADR 0008 (repouso, fila entre telas)

## Problema medido

A primeira mensagem depois de o modelo carregar levava ~35 a 40 s: o prefixo fixo do pedido (22 ferramentas ~4,3 mil tokens, `prompts/system.md` ~820, equipe de agentes ~210) soma ~5,2 a 5,4 mil tokens, e a GTX 1660 SUPER lê ~140 a 160 tokens/s no b13146. O repouso de 30 s desligava o servidor e perdia o cache; com duas telas, cada troca relia tudo. E o contexto recuperado só ia na última mensagem: no turno seguinte a mensagem antiga voltava sem ele, o prompt mudava no meio e o servidor relia tudo dali em diante. No Qwen3.5 (híbrido) o servidor só reaproveita até um checkpoint anterior à divergência, então divergir cedo custa a conversa inteira.

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Onde | `~/.sime/cache/prompt` (`SimePaths.promptCache`, respeita `SIME_HOME`), pasta 0700, arquivos 0600 (o llama-server grava 0644; o sime fecha logo depois). O servidor de chat sobe com `--slot-save-path` nessa pasta | O estado do slot contém o texto da conversa |
| 2 | Identidade | Nome `conv-<id>-<conversa>.bin` ou `prefix-<id>-<conteúdo>.bin`. `<id>` = 16 hex do sha256 de: arquivo e sha256 do modelo (catálogo), build e variante do runtime, `--ctx-checkpoints`, janela por slot, tipo do KV, se o KV está na GPU, número de slots e modo (normal ou forte). `<conversa>` = hash do id da sessão; `<conteúdo>` = hash do prompt do sistema e das ferramentas. Camadas na GPU ficam de fora | Mudou qualquer coisa que muda o formato do KV, o nome muda e o arquivo antigo simplesmente não é achado (e sai pelo LRU). As camadas variam com a VRAM livre e não mudam o arquivo |
| 3 | Quando salva | (a) antes de desligar o servidor no repouso, na troca de modo e na saída da última tela (`beforeStop` do `SharedServer`, já com `hold` e ninguém usando); (b) quando outra conversa vai assumir o slot (troca de tela ou `/new`); (c) depois de aquecer um prefixo. Nunca a cada turno | ~150 ms e ~240 a 400 MB por salvamento: a cada turno seria disco à toa |
| 4 | Quando restaura | Antes de cada pedido local, já com a vez na fila (`ModelManager.prepareSlot`, chamado pelo provedor gerenciado): se o slot não é desta conversa, salva o dono atual (se mudou), restaura o arquivo da conversa e, se ela não tem arquivo, o do prefixo. Quem está no slot fica em `~/.sime/run/chat-slot.json` (servidor `pid:início`, dono e se mudou desde o último salvamento); servidor novo = slot vazio | Com 1 slot, a fila garante que só um turno mexe no slot; o arquivo de estado deixa uma tela saber o que a outra deixou lá |
| 5 | Falha | Restauração recusada (arquivo inválido, cortado, de outro modelo) é ignorada e o arquivo é apagado; o pedido segue relendo. Servidor sem `--slot-save-path` (subido por versão antiga, HTTP 501), tempo esgotado ou cancelamento não apagam nada. Falha ao salvar também é ignorada | Cache é otimização: nunca vira erro para a pessoa. O servidor só reaproveita os tokens que batem com o pedido, então restaurar um arquivo desatualizado nunca dá resposta errada, só relê mais |
| 6 | Limite | LRU pela data de modificação (tocada a cada salvamento e restauração): 5 conversas e 3 prefixos; o resto é apagado ao salvar | Decisão do dono para as conversas; 3 prefixos cobrem os projetos recentes |
| 7 | Fora do cache | Servidor com mais de 1 slot (`sime parallel`) e janela longa (KV na RAM) | Com vários slots o servidor escolhe o slot de cada pedido. Uma janela de 256k salva ocuparia vários GB por conversa |
| 8 | O que é o prefixo | Ferramentas e a mensagem de sistema inteira do projeto (prompt base, equipe de agentes, visão do projeto e memórias confirmadas), exatamente como o provedor local envia | O template do Qwen3.5 põe as ferramentas antes do texto do sistema; deixar a visão e as memórias de fora ainda obrigaria a ler até ~2 mil tokens (6% de 32k, ~14 s) em toda conversa nova. O prompt do sistema já é fixo por sessão, então o hash é estável por projeto até mudar a visão ou as memórias, e aí aquece de novo |
| 9 | Como aquece | Renderiza o pedido duas vezes pelo `/apply-template` com mensagens de usuário diferentes, fica com o texto comum (independe do template) e o lê com `/completion` `n_predict: 0` no slot 0; depois salva o arquivo do prefixo | Mesmo corpo do provedor (ferramentas no formato OpenAI, raciocínio desligado); medido que o pedido real depois disso lê só a mensagem nova |
| 10 | Quando aquece | Em `notifyUserActivity`: depois da carga disparada pela digitação, ou na digitação com o modelo já no ar. Só se o prefixo da conversa desta tela não tem arquivo, a conversa não tem arquivo próprio, o slot não é dela, não há turno desta tela em andamento nem ticket de ninguém na fila, e só uma tentativa por prefixo por tela. Com provedor remoto ativo, não aquece | Aquece só o que o próximo pedido desta conversa leria de qualquer jeito |
| 11 | Pedido durante o aquecimento | O aquecimento pega um ticket na fila (o repouso não desliga e outra tela espera). O pedido desta tela que chega no meio divide o ticket e espera o aquecimento terminar antes de preparar o slot, com "Terminando de ler as instruções do sistema" | Ele leria o mesmo prefixo; esperar não atrasa nada e evita dois pedidos disputando o slot |
| 12 | Contexto no histórico | O contexto recuperado fica na mensagem do usuário a que pertence (`retrievedContext`) e é embrulhado em `<contexto_recuperado>` em todas as mensagens enviadas ao modelo, local e remoto. Substitui a decisão 12 do ADR 0003 | Medido: 2º turno com ~1,8 mil tokens de contexto levava 15,6 s; mantendo o contexto, 1,0 s. No remoto o prefixo estável também melhora o cache da Anthropic |
| 13 | Orçamento | Os contextos contam no histórico. Acima do orçamento, os contextos das mensagens antigas saem de uma vez, da mais antiga para a mais nova, até o histórico ocupar metade do orçamento, e o corte é guardado no histórico da sessão em memória. Se ainda não couber, seguem os cortes que já existiam (saídas antigas de ferramenta, depois turnos inteiros). O contexto do pedido atual nunca sai. A reserva de 18% para o contexto atual deu lugar à mesma folga de 15% que o laço usa a cada passo | Cada mudança no meio do prompt faz o servidor reler dali em diante. Tirar um contexto por turno (a primeira versão) mudaria o começo do prompt em todo turno depois de encher a janela; cortando até a metade, o prompt muda uma vez e os turnos seguintes voltam a só acrescentar. Com a mesma folga, o ajuste por passo não corta de novo o que o ajuste do turno já fez caber |
| 14 | `/resume` | O texto do contexto é gravado na sessão, no `context.retrieved` (com segredos mascarados pelo `redactSecrets`, como as saídas de ferramenta), e o replay o devolve à mensagem do usuário | Sem isso, a conversa retomada mudaria o prompt no meio (perdendo o arquivo salvo dela) e o modelo deixaria de ver o que embasou as respostas antigas. Os arquivos `.env*` já ficam fora do índice |
| 15 | Tela | Nada mudou em `src/cli`: o andamento sai como `turn.activity` `waiting-model` ("Restaurando a conversa salva", "Restaurando as instruções salvas", "Terminando de ler as instruções do sistema") | A tela está em avaliação |
| 16 | Checkpoints | O servidor de chat sobe com `--ctx-checkpoints 2` (o padrão do b13146 é 32). O limite entra na identidade (decisão 2) | Cada checkpoint do estado recorrente do Qwen3.5 ocupa ~50 MiB no arquivo. Como o prompt só cresce no fim (decisão 12), o servidor só precisa voltar até perto do fim: medido abaixo, 2, 4, 8 e 32 reaproveitam igual e 2 dá o menor arquivo |
| 17 | Teto em bytes | Além do LRU por quantidade, a pasta inteira tem teto de `localModel.promptCacheMaxGiB` (padrão 3 GiB): a cada salvamento, conversas e prefixos usados há mais tempo saem até caber; o arquivo recém-salvo nunca sai. O processo de saída (ADR 0008) respeita o mesmo teto | Decisão do dono. Medido 2,9 GB antes desta mudança; o teto teórico era ~12 GB |

## Medições

Máquina do autor (WSL2, GTX 1660 SUPER 6 GB, llama.cpp b13146 CUDA 12.8, Qwen3.5-4B Q4_K_M a 32k, 1 slot). Executável compilado da árvore antes (commit d0dc8b2) e depois desta mudança, `~/.sime` real, tela cheia dirigida por um pty (digitação a 80 ms por tecla). "Lidos" = tokens do `prompt eval time` no `~/.sime/logs/llama-server.log`; a velocidade da GPU variou entre as rodadas (150 a 265 tokens/s), por isso os tokens lidos são a medida que compara.

| Cenário | Antes: lidos (tempo de leitura) | Depois: lidos (tempo de leitura) |
|---|---|---|
| "oi" frio, primeira vez | 5.247 (31,8 s) | 5.238 do aquecimento, que começa na primeira tecla, + 13 (32,4 s + 0,3 s) |
| "oi" depois do repouso de 30 s (servidor recarregado) | 5.266 (31,5 s; 40 s de parede) | 23 (0,65 s) depois de restaurar a conversa; 3,6 s de parede com a carga do modelo |
| Conversa nova com o servidor no ar | 13 (0,3 s) | 13 (0,4 s), restaurando o prefixo |
| Conversa nova depois do repouso | 5.247 (19,7 s) | 13 (0,37 s), restaurando o prefixo; 0,9 s de parede |
| 2º turno com contexto recuperado (~6 mil tokens novos) | 12.698 (86 s): releu desde o começo | 6.109 a 6.110 (30 a 45 s): só o turno novo |
| 3º e 4º turnos com contexto | misturados com passos de ferramenta no teste antigo | 6.030 e 5.802 (34 s e 37 s); o total no slot chegou a 24 mil |
| 5º turno, histórico acima do orçamento | (não medido) | corte dos contextos antigos até a metade: 6.457 (31 s), total 12 mil, uma vez |
| Duas telas na mesma pasta vazia, trocas | 602 e 517 | 91 e 91, restaurando a conversa de cada uma (~0,1 s) |
| Duas telas, uma no repositório do sime, trocas | 603 (tela A); 7.603 (tela B, com contexto novo) | 90 (tela A); 6.358 (tela B, só o contexto novo) |

- Salvar o slot: ~150 ms; restaurar: 80 a 140 ms (arquivo no cache de disco).
- Arquivos: prefixo 238 a 251 MB (5,2 a 6 mil tokens, 2 checkpoints de 50 MiB); conversas de 288 a 752 MB (24 mil tokens com 6 checkpoints). Total depois das medições: 2,9 GB com 5 conversas e 3 prefixos.
- O tempo por turno com contexto agora é quase todo o contexto novo: ~6 mil tokens por turno (18% de 32k) custam 30 a 45 s nesta GPU.
- Nas rodadas, o servidor entrou em repouso duas vezes enquanto o turno buscava contexto (a busca, com a indexação disputando o servidor de embeddings, passou de 30 s e acontece antes de o turno entrar na fila). A conversa foi salva e restaurada; o custo foi a recarga do modelo. Corrigido depois: o relógio de repouso para desde a busca de contexto (ADR 0008, decisão 28).

### Checkpoints (`--ctx-checkpoints`)

`llama-server` b13146 direto, mesmo corpo do provedor (ferramentas e sistema do sime, raciocínio desligado), Qwen3.5-4B Q4_K_M a 32k com KV q8_0. Quatro turnos com ~4,2 mil tokens de contexto novo cada, salvar o slot, reiniciar o servidor, restaurar e mandar o 5º turno; depois aquecer o prefixo, salvar, reiniciar, restaurar e começar uma conversa nova. Pares = tokens lidos (`prompt_n`) / reaproveitados (`cache_n`).

| N | Turno 2 | Turno 3 | Turno 4 | Turno 5 restaurado | Conversa nova pelo prefixo | Conversa salva (22 mil tokens) | Prefixo |
|---|---|---|---|---|---|---|---|
| **2 (escolhido)** | 4.221 / 9.563 | 4.256 / 13.780 | 4.247 / 18.032 | 45 / 22.275 | 13 / 5.348 | **522 MiB** | 240 MiB |
| 4 | igual | igual | igual | igual | igual | 622 MiB | 240 MiB |
| 8 | igual | igual | igual | igual | igual | 723 MiB | 240 MiB |
| 32 (padrão) | igual | igual | igual | igual | igual | 723 MiB | 240 MiB |

Com 32 o arquivo parou em 723 MiB porque o servidor só cria checkpoint a cada pedido (8 nesta conversa); numa conversa longa de agente, com muitos passos, ele chegava aos 32 (~1,6 GB só de checkpoints). Uma conversa cheia (32k) com 2 checkpoints fica em ~0,7 GB, e o teto de 3 GiB guarda umas 4 conversas cheias com os prefixos.

## Limitações conhecidas

- **Espaço em disco:** o arquivo tem ~19 KB por token de KV mais 50 MiB por checkpoint do estado recorrente do Qwen3.5. Com `--ctx-checkpoints 2` e o teto de 3 GiB (decisões 16 e 17), a pasta não passa de 3 GiB; com 5 conversas cheias, as mais antigas saem antes do limite de quantidade. Os arquivos salvos antes desta mudança têm outra identidade: não são achados e saem pelo teto.
- **Divergência longe do fim:** com só 2 checkpoints, um pedido que muda o prompt bem antes do fim (subagente no mesmo slot, corte do histórico) volta ao começo em vez de a um checkpoint intermediário. Esses casos já reliam quase tudo antes.
- **Subagentes no mesmo turno** usam o mesmo slot com outro prompt: o arquivo salvo da conversa pode ficar com o prompt do subagente. Não erra (o servidor só reaproveita o que bate), mas o turno seguinte relê.
- **Índice vazio ao digitar:** se o índice ainda está sendo criado, o prefixo aquecido não tem a visão do projeto; quando ela aparece, o prompt muda e o aquecimento é feito de novo na próxima digitação.
- **Morte sem saída limpa** (SIGKILL, queda do servidor): o slot não é salvo; a próxima vez relê.
- **Tokenização na emenda do prefixo:** o prefixo aquecido é lido como texto; se a tokenização na emenda com a mensagem divergisse, o servidor releria só a partir do último checkpoint antes dela.
- **Segredo mascarado no contexto gravado:** se um trecho recuperado tiver um padrão de chave, o `/resume` reconstrói o texto com `[segredo omitido]` e o prompt diverge ali uma vez.
