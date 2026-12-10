# ADR 0007: documentos (XLSX e DOCX), navegador sem janela e janela de 256k

**Status:** decidido pelo dono (pacotes, escopo e janela de 256k); detalhes de implementação decididos pelo agente em 10/12/2026, revisáveis pelo dono
**Base:** SPEC §3.1, §11 e §18 (Fase 5); ADR 0005 (modo longo) e ADR 0006 (web, planilhas e limitações que este ADR fecha); `.claude/rules/security.md`

## Decisões

| # | Tema | Decisão | Motivo |
|---|---|---|---|
| 1 | Pacotes | Versões exatas: read-excel-file 9.3.25, write-excel-file 4.1.12, mammoth 1.13.1, docx 9.16.2, playwright-core 1.66.0. XLSX usa as entradas `universal-single-thread` | Decisão do dono. A variante sem threads não sobe workers, que não acompanham o executável compilado |
| 2 | Leitura de XLSX | `table_summary`, `table_query` e `table_compare` leem `.xlsx` (e `.xlsm`, mesmo formato; macros nunca rodam). Parâmetro `sheet` (no compare, `sheetA` e `sheetB`), padrão a primeira aba; a saída diz qual aba foi lida e quais existem. As células viram texto (número como `1500.5`, data como `aaaa-mm-dd`, booleano `true`/`false`) e passam pelo mesmo `buildTableFromRows` e pela mesma inferência de tipos do CSV. Linhas em branco somem; linha mais larga que o cabeçalho ganha colunas `coluna_N`. Mesmos 20 MB e mesmas raízes do CSV | Uma lógica só para tipos, filtro e comparação |
| 3 | Formatos recusados | `.xls` e `.ods` respondem "Formato .xls não suportado; exporte como XLSX ou CSV." | Exigiriam outro parser; o dono não pediu |
| 4 | Escrita de XLSX | `write_xlsx` (caminho `.xlsx`, abas com nome, cabeçalho e linhas de texto, número, booleano ou null), risco `write`, mesma aprovação de `write_file`. Até 20 abas, 200 colunas e 10.000 linhas por aba; nome de aba no limite do Excel (31 caracteres, sem `[ ] : * ? / \`) e sem repetição | Planilha gerada é arquivo do usuário: pede aprovação |
| 5 | Neutralização de fórmula | Célula de texto (e cabeçalho) que começa com `=`, `+`, `-` ou `@` ganha `'` na frente; números ficam números | security.md: o arquivo pode virar CSV ou ser colado em outra planilha |
| 6 | Leitura de DOCX | `read_file` em `.docx` devolve o texto (mammoth `extractRawText`, sem HTML) com a mesma numeração e paginação por linhas. O Context Engine indexa `.docx` como tipo `docx` (até 32 MB, como o PDF), em janelas de linhas | DOCX não guarda páginas; texto puro não traz marcação do documento ao modelo |
| 7 | Escrita de DOCX | `write_docx` com blocos `heading` (nível 1 a 6), `paragraph`, `list` (`ordered` opcional; cada lista numerada recomeça do 1) e `table` (cabeçalho em negrito). Risco `write` | Blocos simples o modelo local monta sem errar |
| 8 | Navegador | `web_browse` abre a URL num chrome-headless-shell via playwright-core, espera o DOM (até 20 s) e a rede acalmar (até 4 s), e devolve o texto pelo `html-to-text.ts` e dentro do `<conteudo_externo>`. Risco `execute`. Um navegador e um contexto novos por chamada, fechados no fim (também no cancelamento). Só abre página; não pesquisa | Páginas montadas por JavaScript voltavam quase vazias no `web_fetch` |
| 9 | Guarda SSRF do navegador | **Proxy local com a guarda**, não só interceptação de rotas. O Chromium sobe com `--proxy-server` apontando para um proxy em 127.0.0.1 (porta livre, um por chamada) e `--proxy-bypass-list=<-loopback>`. Cada conexão (navegação, cada salto de redirect, sub-recurso, iframe, worker) passa por `resolvePublicAddresses` e o proxy disca o IP aprovado. QUIC e prefetch de DNS desligados; WebRTC só por TCP via proxy. A interceptação de rotas continua como segunda camada: corta protocolos que não são http(s) e imagem, mídia e fonte. WebSocket é recusado; downloads bloqueados (`acceptDownloads: false`); service workers bloqueados | Medido: com `route.continue()` e com `route.fetch()` + `fulfill`, os saltos de redirect (de navegação, script e fetch) **não passam pelo handler** do Playwright (ele continua redirects sozinho). Uma página pública poderia redirecionar para 169.254.169.254. Pelo proxy, o destino é resolvido e checado por nós, e o Chromium não resolve o host por conta própria |
| 10 | Pista no `web_fetch` | HTML com menos de 200 caracteres de texto ganha a nota "texto quase vazio ... tente web_browse" | O modelo descobre a ferramenta certa sozinho |
| 11 | Instalação do Chromium | Etapa `browser` do `sime setup`, por último: baixa o zip do CDN do Playwright (Chrome for Testing 160.0.8195.19, a revisão 1259 casada com playwright-core 1.66.0) com SHA-256 e tamanho fixos (download retomável existente), extrai com `unzip` em `~/.sime/runtime/chromium/<versão>` (respeita `SIME_HOME`) e abre `about:blank`. O caminho do executável é passado ao `chromium.launch` (`executablePath`), sem `PLAYWRIGHT_BROWSERS_PATH` | O instalador do Playwright roda num processo Node separado (`fork` de um arquivo do pacote), o que não existe dentro do executável compilado. Hash fixo como o do llama.cpp |
| 12 | Falha da etapa | A etapa nunca derruba o setup: sem rede, sem `unzip` ou sem biblioteca do sistema, explica, mostra o `sudo apt install -y ...` exato para a versão do sistema (nomes `t64` no Ubuntu 24.04+ e Debian 13+) e só marca a etapa como concluída quando o Chromium abriu. `--no-browser` pula. `sime doctor` confere o navegador (ausente é opcional; instalado e sem abrir é erro, com o apt) | O resto do sime funciona sem o navegador. No 24.04 o apt recusa o nome antigo (`libasound2` é pacote virtual com dois provedores), medido com `apt-get install -s` |
| 13 | Janela longa de 256k | `LONG_CONTEXT_STEPS` ganha `{ minRamGiB: 32, tokens: 262_144 }` antes do de 16 GB | 262.144 é a janela nativa do Qwen3.5-4B e do 9B: `qwen35.context_length = 262144` no cabeçalho dos dois GGUF (unsloth Q4_K_M) e `max_position_embeddings: 262144` no `config.json` dos dois modelos no Hugging Face |

## Medições

Máquina do autor (WSL2, Ubuntu 24.04, x64), executável compilado (`bun run build` e um script de verificação compilado do mesmo jeito), `SIME_HOME` em pasta temporária:

- Download do Chromium: 137.509.322 bytes (131 MB); extraído, 291 MB. Etapa inteira (download, SHA-256, extração e `about:blank`): 7,7 s nesta rede. Rodada de novo: 0,3 s, sem baixar.
- playwright-core funciona de dentro do executável compilado (lança o Chromium por pipe, rotas e proxy funcionam).
- `web_browse` em example.com: 0,8 s. Em quotes.toscrape.com/js (conteúdo montado por JavaScript): 1,8 s, com as citações no texto.
- Bloqueios pelo binário compilado: `http://127.0.0.1:9/` e `http://169.254.169.254/latest/` recusados antes de abrir o navegador; redirect público (postman-echo `redirect-to`) para `http://169.254.169.254/latest/meta-data/`, `http://127.0.0.1:8080/` e `http://localhost:8080/` recusado pelo proxy com a mensagem da guarda.
- `sime doctor` compilado mostra "Navegador (web_browse)" com o caminho do executável.
- Sem as bibliotecas (simulado rodando no Bun do snap, que não enxerga as do sistema): a etapa termina com status `missing-libraries`, o apt da versão e "O resto do sime funciona sem o navegador".
- `dist/sime` com os pacotes novos: 136 MB.

## Limitações conhecidas

- **Rebinding no proxy:** o proxy conecta no IP que a guarda aprovou, então a janela de rebinding do `web_fetch` (ADR 0006) não existe no navegador. Sobra o prefetch e o preconnect do Chromium, desligados por flag; se algum caminho do Chromium ainda resolver DNS sozinho, ele vaza só o nome do host, não conecta (toda conexão TCP vai ao proxy).
- **WebRTC:** limitado a TCP via proxy por política; UDP direto fica desligado. Não testado contra um servidor TURN.
- **Corpo das respostas:** o proxy repassa bytes sem limite de tamanho; o limite é o do HTML lido (2 milhões de caracteres) e o tempo (20 s mais 4 s). Imagem, mídia e fonte nem são pedidas.
- **Só Linux x64:** é a única build fixada. Em outra plataforma a etapa é pulada com aviso.
- **Página que exige login, captcha ou bloqueia navegador automatizado** volta como o site entregar; não há contorno.
- **XLSX:** fórmulas são lidas pelo valor calculado salvo no arquivo; células mescladas valem só na primeira célula. `.xls` e `.ods` seguem recusados.
- **DOCX:** só texto. Imagens, comentários, cabeçalho e rodapé não entram; tabela vira um parágrafo por célula.
- **Janela de 256k com 32 GB:** o limite compara a RAM total informada pelo sistema, que fica um pouco abaixo do nominal (16 GB aparecem como ~15,6 GiB). Por isso cada degrau aceita até 10% abaixo do valor nominal. O WSL, por padrão, fica com metade da RAM do Windows: uma máquina de 32 GB recebe o degrau de 16 GB.
