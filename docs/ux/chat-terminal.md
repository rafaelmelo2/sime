# Chat no terminal: abrir, conversar, acompanhar, copiar, sair

Modo: mapear (Hoje + Proposta). Nada construído ainda.

**Tarefa:** o dono abre o `sime` num projeto, pede algo, acompanha o agente usando ferramentas, aprova o que for preciso, lê a resposta, copia trechos e sai.
**Quem:** o dono, dev, Windows Terminal + WSL Ubuntu 24.04, janela de cerca de 110x30. Usa o Claude Code todo dia e espera que funcione do mesmo jeito (lei de Jakob).
**Começa:** ao digitar `sime` no shell. **Termina:** ao sair (Ctrl+C duas vezes ou `/exit`). O que acontece depois fica no scrollback do terminal e na sessão salva (`/resume`).
**Fora do sistema:** o texto copiado vai para outro lugar (editor, navegador, WhatsApp). O modelo local dorme após 30 s sem uso (trabalho paralelo de outro agente).

Fontes: `src/cli/*.tsx|ts`, `src/harness/create-harness.ts`, `src/events/types.ts`, `node_modules/ink` 6.8.0 (instalado), `assets/portrait/*.txt`. Não rodei a TUI em terminal real nesta fase: o diagnóstico vem do código e do comportamento documentado do Ink.

## Hoje

### Passo a passo

| # | Passo | Quem age | O que vê | O que pode dar errado |
|---|---|---|---|---|
| 1 | Digita `sime` | pessoa | nada até o Ink montar | modelo local carregando sem aviso de quanto falta |
| 2 | Cabeçalho | sistema | caixa roxa arredondada: nome, versão, modelo, pasta, atalhos (`history-item.tsx:151-172`) | sem retrato, sem estado do índice nem da última sessão |
| 3 | Digita o pedido | pessoa | caixa arredondada com `›` e cursor (`input-line.tsx:43-48`) | sem cursor móvel (só anexa e apaga); nenhum sinal para acordar o modelo |
| 4 | Envia (Enter) | pessoa | a mensagem vira linha com barra roxa à esquerda | turno já em andamento gera aviso amarelo no histórico |
| 5 | Espera | sistema | só "⠋ Trabalhando…" na barra de baixo, colado a dados fixos (`App.tsx:121-128`) | não diz se está carregando modelo, pensando, escrevendo ou executando; sem tempo decorrido |
| 6 | Ferramentas | sistema | linha por ferramenta com spinner e "(executando)", vira ✓/✗ (`history-item.tsx:29-44`) | ok |
| 7 | Aprova | pessoa | caixa amarela acima da entrada, teclas s/a/n (`App.tsx:130-140`); entrada fica cinza | a decisão e a caixa de texto ficam em lugares diferentes; "y" funciona escondido |
| 8 | Lê a resposta | sistema | texto entra em streaming na área dinâmica inteira (`App.tsx:98-102`) | resposta mais alta que a janela faz o Ink limpar a tela e reescrever todo o histórico a cada quadro (`ink.js:322-327`): pisca e a rolagem salta |
| 9 | Seleciona e copia | pessoa | seleção nativa do Windows Terminal | leva junto `│`, `┃` e recuos das caixas; quebras de linha do Ink viram quebras reais no texto copiado; nenhuma confirmação |
| 10 | Sai | pessoa | Ctrl+C uma vez grava "Pressione Ctrl+C de novo para sair." no histórico (`App.tsx:78-82`) | aviso transitório fica para sempre no scrollback; saída sem frase final |

### Números de hoje

| Medida | Valor |
|---|---|
| Passos | 10 |
| Telas | 1 (chat inline) |
| Campos | 1 (entrada) |
| Decisões | 1 por aprovação (s/a/n) |
| Esperas | 2 (carga do modelo, turno), ambas sem fase nem tempo |
| Coisas fora da mão | o que o modelo está fazendo agora; se o texto copiado saiu limpo |

### Diário de atrito

1. **Espera muda.** "Trabalhando…" é o único sinal de vida, e divide a linha com dados fixos (`App.tsx:124`, `status-format.ts:20-26`). Falha status visível (Nielsen 1) e Doherty: turnos do 4B passam fácil de 400 ms sem dizer a fase.
2. **Carga e repouso do modelo viram histórico.** `model.loaded` vira linha amarela permanente (`screen-state.ts:114-115`). Com repouso a cada 30 s, cada recarga vai poluir a conversa. Todo evento `status` também vira linha (`screen-state.ts:116-117`), inclusive "Aguarde o turno atual terminar" (`create-harness.ts:163`).
3. **Pisca em resposta longa.** Todo o streaming fica na área dinâmica. Passou da altura da janela, o Ink 6.8 escreve `clearTerminal + todo o histórico` a cada atualização (`node_modules/ink/build/ink.js:320-327`). Com o spinner a 10 quadros por segundo, isso vira tela piscando e scrollback reescrito. Hoje é o maior problema técnico da tela.
4. **Cópia suja.** Caixas com borda lateral (cabeçalho, erro, aprovação, entrada) e a barra `┃` da mensagem do usuário (`history-item.tsx:89-103`) entram na seleção. O Ink quebra as linhas ele mesmo, então um parágrafo copiado chega com quebras no meio.
5. **Aprovação longe do olho.** A pergunta fica numa caixa amarela e a entrada fica cinza logo abaixo; parece que dá para digitar. Esc nega tudo e interrompe (`create-harness.ts:157-160`), mas isso não está escrito.
6. **Jargão na barra.** "Ctrl+O saída: não" (`status-format.ts:24`) não diz o que o atalho faz.
7. **Avisos transitórios permanentes.** Ctrl+C uma vez e "Aguarde..." ficam no scrollback para sempre.

## Proposta

### Decisão de base: inline, como o Claude Code no modo normal

Manter o `<Static>` do Ink (conversa rola no scrollback do terminal, entrada sempre por último). É o que o Claude Code faz no modo padrão: a entrada fica "fixa" embaixo porque é sempre a última coisa da tela. Na abertura ela aparece logo abaixo do painel, e desce quando a conversa enche a janela. Fixar no rodapé desde o primeiro segundo só existe em tela cheia (opção a do item 3).

### Percurso novo

| # | Momento | O que aparece | Estados |
|---|---|---|---|
| 1 | `sime` | painel de abertura com retrato (abaixo) | carregando modelo: rodapé "Carregando modelo… 4s"; falha: caixa de erro com dica, entrada continua ativa para `/doctor` |
| 2 | Abertura | painel roxo: retrato à esquerda, nome, modelo, pasta, estado do índice, 3 dicas | `/new` e `/resume` mostram só uma linha "Nova conversa · pasta · modelo", sem retrato |
| 3 | Digitar | entrada entre duas linhas horizontais, `›` roxo, placeholder | primeira tecla com modelo em repouso chama `notifyUserActivity()` (no máximo 1 vez a cada 5 s); rodapé passa a "Carregando modelo…" |
| 4 | Enviar | a mensagem entra no histórico com `›` roxo (sem barra lateral) | turno ocupado: aviso no rodapé por 3 s, não no histórico |
| 5 | Agente trabalhando | linha de atividade logo acima da entrada: spinner + fase + segundos | fases na tabela abaixo; com raciocínio, até 2 linhas recentes em cinza sob a atividade |
| 6 | Aprovação | a pergunta ocupa o lugar da entrada, entre as duas linhas | s/a/n; Esc "interrompe o turno" escrito no rodapé; atividade vira "◆ Aguardando sua aprovação · 41s" sem spinner (não está trabalhando, está esperando você) |
| 7 | Resposta | texto em streaming; parágrafos prontos vão para o histórico assim que fecham | turno ≥ 10 s termina com "✓ Pronto em 38s"; cancelado: "Interrompido."; erro: caixa vermelha como hoje |
| 8 | Copiar | ver item 3 | `/copiar` e `/copiar 2` mostram "Copiado!" no rodapé por 2 s; falha: "Não consegui copiar: …" |
| 9 | Ocioso | rodapé "Modelo em repouso, acorda quando você digitar" | |
| 10 | Sair | Ctrl+C uma vez: rodapé "Ctrl+C de novo para sair" por 2 s; ao sair, uma linha "Sessão salva. Para continuar: sime e /resume" | |

### Fases da linha de atividade

| Sinal | Texto | Animação |
|---|---|---|
| `user.message` até o primeiro sinal | `⠼ Pensando · 3s` | spinner roxo + segundos |
| `model.loading` | `⠼ Carregando modelo · 6s` | idem |
| `assistant.reasoning.delta` | `⠼ Pensando · 12s` + até 2 linhas do raciocínio, cinza, com `│` | as linhas rolam conforme chega texto |
| `assistant.delta` | `⠼ Escrevendo · 15s` | |
| `tool.called` (1) | `⠼ Executando: Buscar "StatusBar" em src/cli · 9s` | |
| `tool.called` (vários) | `⠼ Executando 3 ferramentas · 9s` | |
| `agent.started` | `⠼ revisor: <tarefa curta> · 20s` | |
| plano ativo | `⠼ Plano: tarefa 2 de 5 · 40s` | |
| `approval.requested` | `◆ Aguardando sua aprovação · 41s` | amarelo, sem spinner |

Sempre há algo se mexendo: o spinner a 100 ms e o contador de segundos. O modelo local não tem raciocínio, então ele mostra só a fase. No fim do turno o raciocínio não fica no histórico; fica uma linha "Pensou por 12s" (com Ctrl+O ligado, o raciocínio entra truncado como a saída de ferramenta).

### Rodapé (abaixo da entrada)

Esquerda: estado do modelo e dados úteis (`local · Qwen3.5-4B · pronto`, `Carregando modelo… 4s`, `Modelo em repouso…`, custo quando > 0, progresso do índice). Direita: dica do momento (`/ comandos · Ctrl+O mostra saídas`; durante o turno `Esc interrompe`; avisos de 2 a 3 s: `Copiado!`, `Ctrl+C de novo para sair`, `Aguarde o turno terminar`). O spinner sai do rodapé e vai para a linha de atividade.

### Telas em 110x30

Cores: bordas e `›` em roxo (`ACCENT_COLOR`); retrato em 4 tons de roxo pelo brilho; linhas horizontais em cinza (roxo quando a entrada tem foco); rodapé cinza, avisos em roxo; aprovação em amarelo.

**Abertura** (terminal recém-aberto; a entrada desce conforme a conversa enche a janela):

```
╭─ sime ─────────────────────────────────────────────────────────────────────────────────────────────────────╮
│                                                                                                            │
│             ......               sime v0.1.0                                                               │
│           .=#%%%##+=...          harness multiagente no seu terminal                                       │
│        .-+*#%%@@@@%%*- .                                                                                   │
│        ::-=++#@@@%#***: .        Modelo   local · Qwen3.5-4B-Q4_K_M                                        │
│    :--:-===*##*%%###+-:          Pasta    ~/code/sime                                                      │
│    +-:-+#%@%++#@#%*+++..         Índice   [estado real do índice]                                          │
│    =-:=*#%@#++*#*%@@%*:-=                                                                                  │
│    -:.:--+*+=+#*-*@@%=-=.        Para começar                                                              │
│         .*#**#*#*#*#*-=:           Peça algo em linguagem natural                                          │
│       :-=*#%#**@%%#*=-.            /resume continua a última sessão                                        │
│       .:-==+++*##*+-               /help lista os comandos                                                 │
│       -=--:::::-==:       .                                                                                │
│      :-+****##**#*:.      .--    Esc interrompe · Ctrl+C duas vezes sai                                    │
│  .:::--+*%%%%%#%*++==--::...=                                                                              │
╰────────────────────────────────────────────────────────────────────────────────────────────────────────────╯

──────────────────────────────────────────────────────────────────────────────────────────────────────────────
› Pergunte ou peça algo…
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  local · Qwen3.5-4B · pronto                                              / comandos · Ctrl+O mostra saídas
```

**Durante um turno com Opus** (fim do scrollback):

```













  ✓ Ler src/cli/App.tsx (140 linhas)

  A barra de status é o componente `StatusBar`, no fim de `src/cli/App.tsx`. Ela recebe `isBusy` e um texto
  montado por `buildStatusSegments` (src/cli/status-format.ts): provedor, modelo, custo, índice e Ctrl+O.

› Agora troca o rótulo "Trabalhando…" por algo que diga o que está acontecendo

  ✓ Ler src/cli/spinner.tsx (29 linhas)
  ✓ Buscar "Trabalhando" em src/cli (1 resultado)

⠼ Pensando · 23s
  │ preciso trocar o label fixo por um derivado da fase; vou criar activity-format.ts e manter o Spinner
  │ como está, só mudando o texto que ele recebe
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
›
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  opus · claude-opus · US$ 0,04                                        Esc interrompe · Ctrl+O mostra saídas
```

**Aprovação** (a pergunta toma o lugar da entrada):

```


















› Agora troca o rótulo "Trabalhando…" por algo que diga o que está acontecendo

  ✓ Ler src/cli/spinner.tsx (29 linhas)

◆ Aguardando sua aprovação · 41s
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  Permitir que o sime edite src/cli/App.tsx?
  substitui 1 linha (124): <Spinner label="Trabalhando…" /> por <Spinner label={activity} />

  s  Sim, desta vez      a  Sim, sempre neste projeto      n  Não
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  opus · claude-opus · US$ 0,04                                                       Esc interrompe o turno
```

**Fim do turno, modelo em repouso, depois de `/copiar`:**

```























  montado por `buildStatusSegments` (src/cli/status-format.ts): provedor, modelo, custo, índice e Ctrl+O.

  ✓ Pronto em 38s
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
› Pergunte ou peça algo…
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  Modelo em repouso, acorda quando você digitar                                local · Qwen3.5-4B · Copiado!
```

### Retrato

- Embutido com `import portrait from "../../assets/portrait/small.txt" with { type: "text" }`. O `bun build --compile` embute o texto. Falta só declarar `*.txt` em `src/text-modules.d.ts` (hoje só tem `*.md`).
- Tamanho pela janela, decidido uma vez na abertura: `rows ≥ 44` e `cols ≥ 90` usa o grande (painel de 25 linhas); `rows ≥ 26` e `cols ≥ 70` usa o pequeno (painel de 17); abaixo disso, painel só com texto (5 linhas). A regra é: painel ≤ `rows − 8`, para sobrar espaço para a entrada e o rodapé. Em 110x30 fica o pequeno.
- Cor pelo brilho, 4 tons em `theme.ts`: `.:` roxo escuro, `-=+` roxo médio, `*#` o `ACCENT_COLOR`, `%@` lavanda clara. Os caracteres seguidos do mesmo tom são agrupados num único `<Text>` para não gerar 600 nós. É decorativo, sem exigência de contraste; com `NO_COLOR` sai monocromático.
- Quando some: só aparece na abertura. Faz parte do histórico estático, então sobe com a rolagem como o painel do Claude Code. Não volta em `/new` nem em `/resume`.
- Recorte: o pequeno está bom. Tem uns 5 pontos soltos de fundo à direita (`.` nas linhas 3 e 4, `.--` e `.` nas linhas 13 e 14) que parecem ruído; vale limpar no gerador (limiar de fundo) ou à mão. O grande tem a linha 1 quase vazia e ruído na borda direita (`.:.`, `.--.`, `-+`, `+` nas últimas linhas): cortar a primeira linha e limpar a margem direita. O dono decide se a semelhança está boa, eu não consigo julgar.

### Item 3: selecionar e copiar

| | (a) Tela cheia com mouse | (b) Seleção nativa + copyOnSelect | (c) Recomendada: (b) + seleção limpa + `/copiar` |
|---|---|---|---|
| "Copiado!" ao soltar o mouse | sim | não (o app não fica sabendo) | não no mouse; sim no `/copiar` |
| Entrada presa no rodapé desde o início | sim | não | não |
| Rolagem com a roda | reimplementada pelo app | nativa | nativa |
| Busca do terminal (Ctrl+Shift+F) | perde; precisaria de `/buscar` | mantém | mantém |
| Histórico depois de sair | some com a tela alternativa; dá para reimprimir a conversa ao sair | mantém | mantém |
| Colar | Ctrl+V e Ctrl+Shift+V funcionam; clique direito vai para o app | nativo | nativo |
| Seleção nativa | Shift+arrastar ainda funciona no WT | nativa | nativa |
| Leitor de tela | pior (buffer alternativo redesenhado) | ok | ok |
| Qualidade do texto copiado | limpa (o app sabe onde estão as quebras e as bordas) | leva bordas e quebras | sem bordas laterais; quebras do Ink continuam no mouse, `/copiar` sai limpo |
| Custo | alto: 5 a 7 arquivos novos, ~700 a 1.000 linhas, testes de largura de caractere | zero código, 1 linha no `settings.json` do WT | ~150 a 250 linhas |

O que (a) exige com o Ink 6.8, que não tem tela alternativa, mouse nem rolagem:
1. Entrar e sair da tela alternativa e do modo mouse SGR (`?1049h`, `?1002h`, `?1006h`) por conta própria, e restaurar em erro, SIGINT e SIGTERM.
2. Filtrar as sequências de mouse do stdin antes do Ink, senão elas viram texto na entrada. Dá para fazer com a opção `stdin` do `render`, um stream intermediário que repassa `setRawMode` e `isTTY`.
3. Trocar o `<Static>` por uma janela virtual: renderizar cada item com `renderToString` (existe no Ink 6.8) na largura atual, guardar as linhas, recalcular no resize, rolar por deslocamento e manter a saída com exatamente `rows` linhas (senão cai no caminho do `clearTerminal`).
4. Seleção desenhada pelo app (inversa), da coordenada do mouse para linha e coluna, com cuidado com emoji e acentos de largura dupla.
5. Copiar por OSC 52 (o Windows Terminal aceita) com plano B via Windows; `clip.exe` sozinho estraga acentos (lê na página de código do console), então o plano B é converter para UTF-16LE antes ou usar `powershell.exe Set-Clipboard`.

**Recomendação: (c) agora.** Ligar `copyOnSelect` no WT (mudança do dono, não do código); tirar as bordas laterais do que se copia (mensagem do usuário com `›` em vez de `┃`; aprovação e erro sem borda lateral, com título colorido); criar `/copiar` (última resposta) e `/copiar N` (bloco de código N da última resposta), com OSC 52 + plano B e "Copiado!" no rodapé. Isso cobre o caso mais comum (copiar resposta ou código) com o retorno que ele pediu, sem perder rolagem, busca e histórico.
(a) fica como fase 2, ligada por opção (`/tela cheia` ou config), se depois de usar (c) o dono ainda quiser o mouse. **Precisa do dono:** é a única forma de ter "Copiado!" ao soltar o mouse e entrada presa no rodapé desde o início, e custa busca nativa, histórico pós-saída e acessibilidade.

Descartei detectar a cópia nativa lendo a área de transferência do Windows em intervalos: `powershell.exe` leva centenas de ms por chamada e daria falso positivo.

### Antes e depois

| Medida | Hoje | Proposta |
|---|---|---|
| Passos | 10 | 10 (mesma tarefa, com retorno em cada um) |
| Telas | 1 | 1 |
| Campos | 1 | 1 |
| Decisões | 1 por aprovação, longe da entrada | 1 por aprovação, no lugar da entrada |
| Esperas sem fase | 2 | 0 (fase + segundos sempre visíveis) |
| Avisos transitórios gravados no histórico | carga do modelo, Ctrl+C, "Aguarde" | 0 (vão para o rodapé) |
| Toques para copiar uma resposta | arrastar + Ctrl+C + limpar bordas | `/copiar` + Enter, ou arrastar com copyOnSelect |

### Textos

- Placeholder: "Pergunte ou peça algo…" (mantém). Durante o turno: "Escreva enquanto ele trabalha; Enter envia quando terminar" **só se o dono aprovar a fila** (ver perguntas); senão mantém o placeholder.
- Aprovação: "Permitir que o sime edite src/cli/App.tsx?" + resumo + "s  Sim, desta vez   a  Sim, sempre neste projeto   n  Não". O verbo vem da ferramenta (lê, edita, executa, busca na web).
- Rodapé: "Ctrl+O mostra saídas" / "Ctrl+O esconde saídas"; "Copiado!"; "Não consegui copiar: o terminal não aceitou e o Windows não respondeu."; "Nada para copiar ainda."; "Esse bloco não existe; a última resposta tem 2."
- Fim: "✓ Pronto em 38s"; "Interrompido."; saída: "Sessão salva. Para continuar: sime e /resume".

### Riscos técnicos

1. **Altura da área dinâmica.** Tudo que não está no `<Static>` precisa caber em `rows`, senão o Ink limpa a tela a cada quadro. Solução: mandar parágrafos prontos do streaming para o histórico assim que fecham (sem cortar dentro de bloco de código), mostrar só a cauda do que está chegando e limitar ferramentas pendentes e plano a poucas linhas. Isso muda `screen-state.ts`.
2. **Markdown por partes.** Renderizar parágrafo a parágrafo pode quebrar lista ou tabela que atravessa parágrafos; o corte tem que respeitar blocos (cerca de código, tabela, lista).
3. **Contador de segundos** re-renderiza a área dinâmica a cada segundo; está dentro do `maxFps` 30 padrão, mas o spinner e o contador devem estar num componente folha.
4. **Eventos do outro agente.** Dependo de `assistant.reasoning.delta`, `model.loading` e `model.unloaded`, `notifyUserActivity()` e de um jeito de marcar `status` como transitório. Os nomes finais vêm desse trabalho; a construção não começa antes dele terminar.
5. **OSC 52 dentro do Ink**: escrever direto no stdout no meio de um quadro pode embaralhar; usar `useStdout().write`, que o Ink coordena.
6. **Pacote novo:** nenhum para (c). Para (a), também dá sem pacote, mas é código próprio de terminal que precisa de testes.

### Arquivos da construção (opção c)

- `src/cli/App.tsx`: monta atividade, entrada ou aprovação, rodapé; avisos do Ctrl+C no rodapé.
- `src/cli/input-line.tsx`: linhas horizontais no lugar da caixa; `onActivity` para acordar o modelo.
- `src/cli/status-format.ts`: rodapé em esquerda e direita, estado do modelo, avisos com prazo.
- `src/cli/screen-state.ts`: fase, início do turno, cauda do raciocínio, estado do modelo, streaming por bloco; sem nota de `model.loaded`. Vai passar de 300 linhas: a fase sai para `src/cli/activity-state.ts` (novo).
- `src/cli/activity-line.tsx` (novo): spinner + fase + segundos + raciocínio.
- `src/cli/history-item.tsx`: mensagem do usuário com `›`; erro sem borda lateral; `Header` vira painel de abertura e linha de "Nova conversa".
- `src/cli/welcome.tsx` e `src/cli/portrait.ts` (novos): escolha de tamanho e tons.
- `src/cli/approval-prompt.tsx` (novo): sai do `App.tsx`.
- `src/cli/clipboard.ts` (novo): OSC 52 + plano B; `src/cli/commands.ts`: `/copiar` e ajuda.
- `src/cli/theme.ts`: tons do retrato, cinza das linhas.
- `src/cli/render-chat.tsx`: linha final ao sair.
- `src/text-modules.d.ts`: `*.txt`.
- `assets/portrait/*.txt`: recorte limpo.
- `SPEC.md` §3.3: incluir `/copiar` (comando novo na tabela da spec).
- Testes: `tests/cli/screen-state.test.ts`, `screen-frames.test.tsx`, `app.test.tsx`, `commands.test.ts` e novos para fases, rodapé, tons do retrato e codificação OSC 52.

### Perguntas em aberto

1. **(a) ou (c)** para selecionar e copiar (acima). Recomendo (c).
2. **Fila de mensagem durante o turno**: deixar digitar e enviar sozinho quando o turno terminar, como o Claude Code? Hoje recusa com "Aguarde". Isso muda regra do Harness, então precisa do dono.
3. **Painel de abertura**: mostrar "última sessão há X, /resume"? Depende de `listSessions` responder rápido na abertura.
4. **Linha "Pronto em Xs"**: só em turno ≥ 10 s (proposta) ou sempre?
5. **Retrato**: o recorte atual serve ou ele quer gerar de novo?

## Construção (decisões do dono aplicadas)

O dono escolheu **(a) tela cheia**, fila de mensagens na tela, retrato em blocos coloridos (`assets/portrait/*.hex`, meia-célula `▀` em truecolor) e roxo como destaque. Construído assim:

- Tela alternativa + mouse SGR (`src/cli/terminal/`), restaurados no fim, em erro solto (devolve a tela e pede SIGTERM para passar pela limpeza do `startChat`) e nos sinais. Sem TTY: modo simples por linhas (`src/cli/plain-chat.ts`).
- A conversa virou um modelo de linhas (`src/cli/layout/`): cada linha sabe o que é enfeite (recuo, borda, retrato, rótulo de linguagem) e o que é texto, e se a quebra é suave. Daí saem a rolagem própria, a seleção pintada e a cópia lógica. O quadro do Ink tem sempre `rows - 1` linhas, então ele nunca cai no `clearTerminal` (sem piscar no streaming).
- Fila: `src/cli/message-queue.ts` (pura) + `use-message-queue.ts`. Esc interrompe e devolve a fila para a entrada (como o Claude Code).
- Linha de atividade e rodapé a partir de `turn.activity`, `model.*` e `assistant.reasoning.delta` (`src/cli/activity-state.ts`); `model.loaded` não vai mais para o histórico; Ctrl+C e "Aguarde" viram aviso no rodapé.
- "Pronto em Xs" no histórico só em turno de 10 s ou mais que terminou bem (pergunta 4 da proposta, ficou o padrão proposto).

Desvios do texto da proposta: a aprovação diz "Permitir que o sime use <ferramenta>?" (o verbo por ferramenta exigiria mapear cada ferramenta; fica para depois); `/copiar` não foi feito (a seleção com o mouse cobre o caso); "Pensou por Xs" depois do raciocínio não foi feito; o painel de abertura não mostra a última sessão (pergunta 3 segue aberta).

## Avaliação (2026-12-11, olhar novo, sem ter construído)

Percorrido com `dist/sime` compilado, num pty do tmux 110x30 (sem `TMUX` no ambiente), modelo local real (Qwen3.5-4B) e duas telas ao mesmo tempo. O quadro "lógico" foi reconstruído do log bruto para separar o que o app quer desenhar do que o terminal mostra. Windows Terminal não foi testado diretamente; os bytes de saída são os mesmos.

**Reprovado** por um defeito de desenho (item 1). O resto do percurso funciona.

1. **A tela se embaralha a cada atualização (grave).** O primeiro quadro tem 29 linhas e termina com `\n` (o Ink só tira o `\n` quando a saída tem `rows` linhas), e o modo incremental do Ink 6.8 volta `cursorUp(previousVisible - 1)` = 28, um a menos (`node_modules/ink/build/log-update.js`, ramo incremental). Daí em diante, linha alterada cai uma linha abaixo do lugar, e quando o rodapé muda o `\n` na linha 30 rola a tela. Resultado visto: rodapé repetido 3 a 4 vezes, "Buscando contexto" parado acima de "Pensando", duas linhas de entrada, separadores sumindo. Só volta ao normal num redimensionamento. Causa no projeto: `src/cli/render-chat.tsx:37` (`incrementalRendering: true`) com `frameHeight = terminalRows - 1` em `src/cli/App.tsx:118`. Reproduzir: abrir `sime`, mandar qualquer pedido, olhar a linha de atividade e o rodapé.
2. **Erro na saída da última tela:** "sime: Database has closed" em toda saída que desliga o modelo (Ctrl+C ou /exit). `src/app/start-chat.ts` fecha o `sessionStore` nos `cleanups` e só depois chama `manager.release()`, que emite `model.unloaded`; `src/harness/create-harness.ts:98` grava o evento na base fechada e o erro sobe para `src/main.ts:98` (sai com código de falha). Não acontece na tela que fecha com outra aberta.
3. **Ctrl+C depois de copiar:** 7 rodadas com atrasos de 0 a 2,4 s fecharam sempre. Hipóteses para o caso visto antes: (a) Ctrl+C por hábito para copiar logo depois de selecionar arma a saída; passados 2 s, o "segundo" Ctrl+C só arma de novo; (b) no WT, com seleção nativa (Shift+arrastar), o primeiro Ctrl+C é comido pelo terminal; (c) Ctrl+C durante o arrasto arma a saída e o "Copiado!" do soltar apaga o aviso "Ctrl+C de novo para sair" com a saída ainda armada (`App.tsx` `handleCtrlC` vem antes de olhar a seleção).
4. **Qualquer tecla acorda o modelo, inclusive Esc e Ctrl+C para sair** (`App.tsx` chama `notifyUserActivity()` na primeira linha de `onKey`): 4 GB de VRAM carregados para fechar o programa.
5. Menores: negar a aprovação aparece como "(erro)" na ferramenta; a aprovação diz `write_file` e não mostra o conteúdo; "Carregando modelo · 221s" na atividade e "· 5s" no rodapé ao mesmo tempo; "local · local:Qwen3.5-4B-Q4_K_M" repete "local"; "Na fila: 2º" seria mais claro como "1 na frente"; o Qwen3.5 pensa 30 a 50 s sem mostrar nada além de "Pensando" (o raciocínio do servidor local é descartado em `src/providers/openai-compatible.ts:189`); texto e Enter no mesmo pedaço de entrada (colar com quebra) viram espaço e não enviam (`use-input-editor.ts:55`); "Sessão … salva" aparece mesmo sem nenhuma mensagem.

Funcionou: abertura com retrato e painel; acordar o modelo ao digitar (~3 s, rodapé "Carregando modelo"); fila na tela ("na fila", sai no fim do turno); aprovação s/n e Esc ("Turno cancelado."); PgUp, roda e "↓ N linhas abaixo · End volta ao fim"; seleção copia texto limpo por OSC 52 e PowerShell (acentos certos) com "Copiado!"; repouso aos 30 s com rodapé certo; fila entre telas ("Na fila: 2º, outra tela…"); terminal restaurado (tela normal, mouse desligado, cursor, `isig icanon echo`); nenhum `llama-server` sobra depois de 1 e de 2 telas; `bun run check` passa (533 testes).

## Correções depois da avaliação

- Tela embaralhada: o modo incremental do Ink 6.8 sobe uma linha a menos quando o quadro termina em `\n`. Desligado (`FULL_SCREEN_OPTIONS` em `src/cli/render-chat.tsx`); o modo padrão reescreve o quadro numa escrita só dentro da saída sincronizada. `tests/cli/terminal-output.test.tsx` passa a saída crua por um terminal mínimo (`tests/cli/support/vt-screen.ts`) e falha com o incremental ligado (1 rolagem). No pty real (110x30, modelo de verdade): 0 rolagens, nenhum `2J`/`3J`.
- Streaming mais leve: um redutor só por evento (`src/cli/chat-state.ts`) e painel de abertura em cache.
- Saída sem "Database has closed": os eventos são silenciados antes das limpezas (`createShutdown` em `src/app/exit-signals.ts`).
- Ctrl+C com seleção copia; "Copiado!" não apaga o aviso de saída armada. Só digitação chama `notifyUserActivity`.
- Recusa aparece como "negado"; a aprovação diz a ação ("crie ou sobrescreva um arquivo") e o resumo; atividade conta o tempo da fase (ou da carga do modelo); "local · Qwen…" sem repetir; "Na fila, 1 na frente"; colar preserva quebras; sem "Sessão salva" quando não houve mensagem.
- "Pensando" de 30 a 50 s no 4B: não é raciocínio (com `enable_thinking: false` o servidor não manda `reasoning_content`, com ou sem ferramentas). É a leitura do prompt: cerca de 6 mil tokens a ~160 tokens/s nesta GPU (36 s). A tela agora mostra "Lendo o pedido · 76%" com o `return_progress` do llama-server; se vier `reasoning_content`, ele vai para a tela como raciocínio, nunca para o histórico.

## Reavaliação (2026-12-11, olhar novo, sem ter construído nem corrigido)

Percorrido com `dist/sime` recém-compilado, em tmux 110x30 (`TERM=xterm-256color`, `COLORTERM=truecolor`, sem `TMUX`), `~/.sime` real (Qwen3.5-4B, janela 32k), projeto de 2 arquivos em `/tmp`, uma e duas telas. A saída crua de cada tela foi gravada e passada pelo terminal mínimo dos testes (`tests/cli/support/vt-screen.ts`); a grade final bateu linha a linha com o que o tmux mostra. Windows Terminal não foi testado diretamente.

**Reprovado** por um defeito novo na entrada (N1). Os cinco itens da avaliação anterior estão resolvidos.

### Itens reprovados antes

1. **Tela embaralhada: resolvido.** Tela A (pedido longo de 6 parágrafos em streaming, aprovação, fila, rolagem, seleção, repouso e volta, 1.482 quadros): 0 rolagens, 0 `\x1b[3J`, um único `\x1b[2J` (na entrada da tela alternativa). Tela B (391 quadros): idem. Cada quadro apaga 30 linhas e redesenha dentro da saída sincronizada (`?2026h`/`?2026l` pareados), cursor termina na linha 30, coluna 1. Piscar: não dá para ver no tmux; com saída sincronizada não deve haver, mas cada quadro tem ~18 KB (o retrato em truecolor é redesenhado a cada tique do spinner, ~7 quadros/s). Vale o dono olhar no WT. Ao encolher a janela o Ink usa o caminho de limpar (`2J` + `3J`, duas vezes); depois o quadro volta certo.
2. **"Database has closed": resolvido.** Sem erro e com código 0 em: `/exit` com o modelo carregado (última tela), Ctrl+C duas vezes com o modelo carregado (última tela, depois de a outra tela sair por `/exit`), Ctrl+C sem mensagem. Nenhum `llama-server` sobra depois de 1 e de 2 telas.
3. **Ctrl+C e seleção: resolvido.** Com seleção ativa, Ctrl+C copia (OSC 52 e área de transferência do Windows, acentos certos) e não arma a saída. Com a saída armada, selecionar copia e o rodapé mantém "Ctrl+C de novo para sair" (o "Copiado!" não aparece nesse caso).
4. **Teclas que acordam o modelo: resolvido para tecla isolada.** Esc, PgUp, PgDn, End, ↑, ↓, Ctrl+O, roda, clique e seleção, um de cada vez com o modelo em repouso: não acordam. Digitar acorda (~1,5 s, "Carregando modelo · 0s" na atividade e no rodapé). Exceção em N1: duas teclas de controle no mesmo pedaço acordam.
5. **Menores: resolvidos.** "⊘ Escrever extra.md (negado)"; aprovação "Permitir que o sime crie ou sobrescreva um arquivo? / Criar /tmp/sime-aval/notas.md (18 bytes)"; tempo da fase igual na atividade e no rodapé; "local · Qwen3.5-4B-Q4_K_M"; "Na fila, 1 na frente: outra tela do sime está usando o modelo"; colar três linhas preserva as quebras e não envia; sem "Sessão salva" quando não houve mensagem; "Lendo o pedido · 37% · 9s" durante a leitura.

### Falhas novas

- **N1. Teclas de controle em rajada viram texto invisível na entrada (grave).** O `useInput` do Ink 6.8 entrega um pedaço sem escape como um evento só: `\x7f\x7f` não é reconhecido como Backspace e `\x0f\x0f` não é Ctrl+O, e `handleKey` (`src/cli/use-input-editor.ts:52-63`) acrescenta qualquer `input` que não seja `key.ctrl`. Reproduzir: digitar "abcdefghij", segurar Backspace (6 toques a 33 ms, o ritmo da repetição do teclado no Windows, com o app ocioso): sobra `abcdefghi\x7f`. Com Ctrl+O duas vezes rápido, o placeholder some e a entrada parece vazia; o modelo acorda (`App.tsx:236`); Enter envia uma mensagem "›" vazia que começa um turno de 40 s ("Lendo o pedido"), e o `trim` de `submit` não pega caractere de controle. Correção: no editor, dividir o pedaço por caractere quando ele tiver controles (tratar cada `\x7f`/`\b` como apagar, cada `\x0f` como Ctrl+O) e descartar os demais controles em vez de inserir.
- **N2. Enter some quando chega junto com o texto (média).** Texto e `\r` no mesmo pedaço viram quebra de linha (é a regra do colar). Acontece com quem digita durante os ~5 s de "Iniciando o modelo local e o índice do projeto..." (`src/app/start-chat.ts:34`, o terminal ainda está em modo normal: as letras aparecem soltas no console e, quando a tela abre, a entrada tem "oi" + quebra, sem enviar) e com quem digita rápido com o app ocupado. Correção: ligar o colar entre colchetes (`?2004h`) e só tratar como colagem o que vem entre `\x1b[200~` e `\x1b[201~`; abrir a tela antes de esperar o modelo.
- **N3. Rodapé não diz "pronto" na abertura (baixa).** O `model.loaded` da carga inicial sai antes de o Ink assinar os eventos (`emit` ainda é vazio em `src/app/start-chat.ts:35-41`), então o estado fica `unknown` (`src/cli/activity-state.ts:38`) e o rodapé mostra só "local · Qwen3.5-4B-Q4_K_M" até a primeira recarga. A segunda tela nunca mostra "pronto".

### Atritos de uso

- **Espera da primeira mensagem**: a tela comunica bem ("Lendo o pedido · N% · Ns", segundos sempre andando), mas o percentual fica em 0% por 7 a 8 s e anda em degraus (0, 37, 75, 90, 96, 99). Uma frase de contexto na primeira vez ("a primeira mensagem demora; as próximas são rápidas") reduziria a dúvida.
- **Repouso de 30 s custa 40 s na volta**: a segunda mensagem chegou 5 s depois do repouso e levou 51 s para criar um arquivo (recarga + releitura do prompt inteiro). Com duas telas, cada troca de tela relê o prompt (a B esperou 33 s na fila e mais 23 s lendo). É o mesmo problema já registrado do prompt de 5.200 tokens; o prazo de repouso agrava.
- Abertura bloqueada por ~5 s em texto simples antes da tela aparecer.
- Durante a aprovação a linha da ferramenta continua com spinner ("⠙ Escrever notas.md") logo acima de "◆ Aguardando sua aprovação", que é sem spinner de propósito.
- A aprovação de escrita mostra caminho e tamanho, mas não o conteúdo; para arquivo curto, as primeiras linhas ajudariam a decidir.
- "Indexação concluída em 0.2s: 3 arquivos verificados, 0 atualizados, 0 removidos, 0 com falha." entra no histórico em toda abertura.
- A entrada não move o cursor (← e → ignorados); só se apaga do fim, o que pesa em texto colado com várias linhas.
- A linha de saída mostra o UUID inteiro da sessão.

Funcionou além dos itens: retrato em blocos truecolor (22x17 células, rosto reconhecível; semelhança é com o dono), rolagem por roda (3 linhas), PgUp/PgDn e End com "↓ N linhas abaixo · End volta ao fim", seleção copia texto limpo sem recuo, fila na tela ("na fila" ao lado da mensagem) e entre telas, "Turno cancelado." com Esc, "✓ Pronto em Ns", redimensionar e voltar, terminal restaurado (tela normal, mouse desligado, cursor, `isig icanon echo`).

## Correções depois da reavaliação

- N1: `src/cli/key-chunks.ts` divide o pedaço que o Ink entrega inteiro (uma tecla por controle, texto junto, controle sem atalho descartado); a entrada nunca guarda controle e nunca envia só espaço ou controle (`src/cli/input-buffer.ts`).
- N2: colar entre colchetes (`?2004h`, desligado em toda restauração); o colado chega pelo stdin intermediário (`src/cli/terminal/terminal-input.ts`), fora dele Enter envia. A tela abre antes do modelo e do índice (`src/cli/chat-root.tsx`): "Iniciando o modelo e o índice · Ns", o que se digita fica na entrada e Enter só vale depois; Ctrl+C duas vezes encerra.
- N3: o último evento de modelo de antes da tela (inclusive "já carregado por outra tela") vai para a tela quando ela assina, sem passar pelo barramento.
- Quadro: o Ink roda em `debug` e o `FrameWriter` (`src/cli/terminal/frame-writer.ts`) escreve só as linhas que mudaram, em posição absoluta; o quadro ocupa a janela inteira. Spinner a 4 quadros/s. Medido com o turno parado e o retrato na tela (truecolor): de ~39,5 KB/s (quadro inteiro, já a 4 quadros/s) para ~0,26 KB/s.
- Ferramenta pendente sem spinner durante a aprovação; "Indexação concluída…" sem falhas vira aviso no rodapé (`status` com `transient`); entrada com cursor (← →, Home e End da linha, Backspace, Delete); aprovação de escrita com as 6 primeiras linhas; "(a primeira leitura demora; as próximas são rápidas)" na primeira leitura depois de carregar o modelo.

## Terceira avaliação (2026-12-11, olhar novo, sem ter construído nem corrigido)

Percorrido com `dist/sime` recém-compilado, em tmux 110x30 (`TERM=xterm-256color`, `COLORTERM=truecolor`, sem `TMUX`), `~/.sime` real (Qwen3.5-4B, janela 32k, embeddings na GPU), projeto de 2 arquivos em `/tmp`, uma e duas telas. Saída crua de cada tela gravada (`pipe-pane`) e passada por `tests/cli/support/vt-screen.ts`: a grade bateu linha a linha com o tmux depois do turno longo e depois de redimensionar. Windows Terminal não foi testado diretamente. Como o tmux redesenha a partir do próprio modelo, conferi à parte no xterm.js que `ESC[K` logo depois de escrever a última coluna não apaga o último caractere (bordas e separadores de largura total ficam inteiros).

**Reprovado** por um defeito novo na saída por sinal (S1). O caminho normal (uso, `/exit`, Ctrl+C duplo depois de abrir) passou inteiro.

### Mudanças conferidas

- **N1 (rajadas): ok.** 6 Backspaces num pedaço apagam 6; 40 de uma vez limpam 3 linhas coladas; `\x0f\x0f` alterna Ctrl+O duas vezes sem deixar texto; Ctrl+O e Backspace em rajada com o modelo em repouso não acordam; Enter com 3 espaços não envia.
- **N2 (colar e abertura): ok.** Colar entre colchetes (3 linhas) preserva as quebras e não envia; "responda só: ok\r" num pedaço envia. A tela abre em ~0,15 s com "Iniciando o modelo e o índice · Ns" e "Abrindo…"; o texto digitado nesse tempo ficou na entrada. `?2004h` ao entrar e `?2004l` em toda restauração.
- **N3: ok.** "pronto" no rodapé na abertura da primeira e da segunda tela (depois do aviso da indexação).
- **Desenho novo (FrameWriter): ok no uso.** 0 rolagens, 0 `\x1b[3J`, `?2026h`/`?2026l` pareados (892 e 188), um `2J` por redimensionamento. Parado: 0 B/s. Turno parado na fase: uma linha por quadro, ~134 B a ~4 quadros/s, ~560 B/s (o dobro dos ~256 esperados só porque a linha "Lendo o pedido · 31% (a primeira leitura…)" é longa; não é defeito). Streaming: ~5 KB/s. Resposta longa (8 parágrafos) em streaming sem salto. Redimensionar para 140x40, 80x24, 90x26 e 130x36 (inclusive durante o streaming) e voltar a 110x30: quadro certo em todos, igual à reconstrução.
- **Rolagem: ok.** Roda (3 linhas), PgUp, End, "↓ N linhas abaixo · End volta ao fim".
- **Seleção e cópia: ok.** Arrastar 3 linhas: OSC 52 e área de transferência do Windows com acentos certos, "Copiado!". Ctrl+C com seleção copia e não arma a saída.
- **Aprovação: ok.** Negar: "⊘ Escrever resumo.md (negado)". Aprovar: arquivo criado (8 linhas). Ferramenta pendente com "◆" sem spinner, "◆ Aguardando sua aprovação · Ns", 6 primeiras linhas e "… (+2 linhas)", "Esc interrompe o turno" no rodapé.
- **Fila: ok** na mesma tela ("na fila" ao lado, sai no fim) e entre telas ("Na fila, 1 na frente: outra tela do sime está usando o modelo").
- **Cursor: ok.** ← → Home End, Backspace e Delete no meio do texto, com o cursor em vídeo inverso.
- **"Indexação concluída" no rodapé: ok. "A primeira leitura demora": ok.**
- **Repouso e volta: ok.** Rodapé "Modelo em repouso, acorda quando você digitar" nas duas telas; Esc, PgUp, End e rajadas não acordam; uma letra acorda ("Carregando modelo · 0s", pronto em ~2 s).
- **Saída normal: ok.** `/exit` e Ctrl+C duplo: código 0, tela normal, mouse e colar desligados, cursor visível, `isig icanon echo`, nenhum `llama-server` sobrando depois de 1 e 2 telas e depois de sair durante a abertura.

### Falha nova

- **S1. Saída por sinal apaga a tela normal do terminal (média).** Quando o processo sai por SIGINT/SIGTERM/SIGHUP, `enterFullScreen` (`src/cli/terminal/screen-mode.ts`, ouvinte dos sinais) devolve a tela normal **antes** de o Ink desmontar; o último quadro do Ink (vazio) passa pelo `FrameWriter`, que escreve em posição absoluta na tela normal. Visto: com 26 linhas de saída do shell na tela, `kill -TERM` no sime apagou as linhas 1 a 18 e 27 a 30 (o comando digitado e a saída anterior somem) e o prompt foi parar na linha 30. O mesmo acontece no Ctrl+C duplo durante a abertura, porque `onAbort` manda SIGINT ao próprio processo (`src/cli/render-chat.tsx:73`): ali ainda sai um quadro com o spinner na linha 26 e depois a limpeza. Reproduzir: `seq 26; sime`, Ctrl+C duas vezes antes de abrir (ou `kill -TERM` depois). Correção provável: o `FrameWriter` para de escrever quando a tela é devolvida (fechar o writer dentro do `onRestore` de `render-chat.tsx:54`), ou desmontar o Ink antes de restaurar; e no Ctrl+C da abertura sair pelo mesmo caminho do `/exit` em vez de SIGINT. Vale um teste com `vt-screen`: depois de `LEAVE_ALT_SCREEN` não pode haver escrita.

### Atritos de uso

- **Enter durante a abertura some sem aviso.** A pessoa digita e aperta Enter; nada é enviado e nada diz isso, porque o placeholder "Pode ir escrevendo; Enter vale quando abrir" só aparece com a entrada vazia (`src/cli/chat-root.tsx:89` descarta o Enter). Melhor: guardar o Enter e enviar quando abrir, ou mostrar "Enter vale quando abrir" no rodapé enquanto houver texto.
- **Eco antes da tela abrir.** O que se digita nos ~150 ms antes da tela alternativa sai ecoado no console e fica no scrollback depois de sair ("leia o README.md…" abaixo do comando). Baixo.
- **"Embeddings passaram para a CPU: o modelo de chat precisa da VRAM."** entra no histórico na segunda tela, na primeira carga do modelo (`src/app/start-chat.ts:104` emite `status` sem `transient`). É detalhe interno; deveria ir para o rodapé como a indexação.
- **"a primeira leitura demora; as próximas são rápidas"** volta a cada recarga depois do repouso, na 4ª ou 5ª mensagem; "primeira" soa errado ali. Sugestão: "(depois de carregar o modelo a leitura demora mais)".
- **Aviso da indexação corta o nome do modelo** ("local · Qwen…  Indexação concluída em 0.4s: 2 arquivos verificados, 2 atualizados, 0 removidos, 0 com falha.") e diz "pronto" só depois. Basta "Índice em dia (2 arquivos)".
- **Ctrl+U não limpa a entrada** (convenção de shell e do Claude Code); apagar texto colado longo exige segurar Backspace.
- **Linha de saída ainda mostra o UUID inteiro** da sessão.

### Fora da tela

`bun run check` falha agora, por arquivos de outro trabalho em andamento em `src/models` (prompt cache): lint (6 erros de formato/imports e `noVoidTypeReturn` em `model-manager.ts:407`), typecheck (`tests/models/managed-provider.test.ts:22` sem `setConversation` e `prepareSlot`) e 2 testes de `managed-provider` falhando; 552 passam. Nada disso é da tela do chat.

## Correções depois da terceira avaliação

- S1: o `FrameWriter` fecha antes de a tela normal voltar (`onRestore` roda antes de `?1049l`), então quadro atrasado do Ink depois de sinal ou erro não cai na tela normal. Ctrl+C duplo na abertura não manda mais SIGINT: espera a abertura terminar, desliga o harness e desmonta, como o `/exit`. `tests/cli/exit-paths.test.tsx` confere com o `vt-screen` que nada é desenhado depois de `?1049l` no `/exit`, Ctrl+C duplo (aberta e abrindo), erro na abertura, sinal e erro solto; o teste do sinal falha sem o fechamento. No pty com `seq 26` antes: as 26 linhas do shell ficam intactas em SIGTERM, SIGHUP, Ctrl+C duplo (aberta e abrindo) e `/exit`.
- Enter durante a abertura põe a mensagem na fila ("na fila"), que sai quando a tela abre.
- Avisos do índice e dos embeddings em funcionamento (`onWarning` do contexto) são `transient`: vão para o rodapé, encurtados até o ":".
- A dica da leitura vale sempre que a leitura passa de 3 s: "Lendo o pedido · N% (leitura completa; depois fica rápido)".
- Rodapé: o estado do modelo tem prioridade; a dica ou o aviso da direita encolhe.
- Ctrl+U apaga do cursor até o início da linha.
- Saída: "Conversa salva. Para continuar: abra o sime nesta pasta e use /resume 1." (o /resume aceita só a posição; a 1 é a mais recente).

## Pedido do dono depois do teste no Windows Terminal (como o Claude Code)

- Paleta do "/" acima da entrada (filtra, ↑/↓, Tab, Enter, Esc); a abertura diz "/ mostra os comandos".
- Retomar: `sime --resume <id ou começo>` (abre na pasta da conversa; erro claro se não achar ou se for ambíguo), `sime --resume` e `/resume` abrem a escolha (data, primeira mensagem, número de mensagens; Ctrl+A alterna esta pasta e todas). Leitura em `src/sessions/session-catalog.ts`, sem mexer no registro nem no replay. Saída: "Conversa salva. Para continuar: sime --resume <8 primeiros>".
- Teclas: o sime pede o protocolo de teclado do kitty (`CSI > 1 u`, desligado na saída). Shift+Enter, Alt+Enter e `\` + Enter quebram a linha; Ctrl+Enter envia agora (a mensagem fura a fila e o turno é interrompido). Ctrl+Backspace (`\x08` no WT; `CSI 127;5u` com kitty), Alt+Backspace e Ctrl+W apagam a palavra. `sime terminal-setup` acrescenta ao `settings.json` do WT atalhos para Shift+Enter (ESC+CR) e Ctrl+Enter (`CSI 13;5u`), com confirmação e backup.
- Entrada com várias linhas até um terço da janela, ↑/↓ entre linhas antes do histórico.
- Painel de agentes entre a entrada e o rodapé (nome, o que faz, tempo).
- Roxo: #7c3aed nas bordas e linhas (3,4:1 sobre #0c0c0c) e #8b5cf6 no texto (4,6:1).
- Largura: no pty o quadro ocupa todas as colunas, inclusive depois de redimensionar; o rodapé agora encosta na última coluna.
