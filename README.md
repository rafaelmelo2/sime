# sime

Harness multiagente local-first para o terminal. Roda modelos pequenos na sua GPU (alvo: 4 GB de VRAM) com `llama.cpp` e escala para o Claude Opus só quando precisa.

> Estado: Fases 1 a 5 da `SPEC.md` §18 implementadas. São elas: chat com modelo local, Context Engine com índice híbrido e memória, equipe de agentes com plano e validação, escada local → local forte → Opus com custo visível, web (com navegador sem janela), planilhas CSV e XLSX, documentos DOCX e MCP. A Fase 6 (otimização) está em andamento.

## Requisitos

- Linux x86-64 ou WSL2.
- [Bun](https://bun.sh) 1.3 ou mais novo.
- GPU NVIDIA com driver 570 ou mais novo (recomendado). Sem GPU, roda na CPU, mais devagar.
- 8 GB de RAM (16 GB recomendados) e ~6 GB livres em disco.
- Uma chave de API da Anthropic, pedida no primeiro setup.

## Instalação

```bash
git clone https://github.com/rafaelmelo2/sime.git
cd sime
./scripts/install.sh   # gera o executável e copia para ~/.local/bin
sime setup             # detecta hardware, baixa runtime e modelo, pede a chave
```

O setup é idempotente: pode ser interrompido e rodado de novo, e não baixa outra vez o que já foi verificado.

### Instalar em outra máquina (passo a passo)

Testado em Windows 11 + WSL2 (Ubuntu) com GPU NVIDIA. Em Linux nativo, pule o passo 1.

1. **Windows:**
   - Instale o driver NVIDIA mais recente (570 ou mais novo) **no Windows**. O WSL usa o driver do Windows; não instale driver NVIDIA dentro do Ubuntu.
   - Depois, no PowerShell: `wsl --install -d Ubuntu`.
2. **Ubuntu (WSL):**
   ```bash
   sudo apt update && sudo apt install -y git curl unzip
   # bibliotecas do navegador sem janela (Ubuntu 24.04; no 22.04 tire o sufixo t64: o sime setup mostra a lista certa)
   sudo apt install -y libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2
   curl -fsSL https://bun.sh/install | bash   # instala o Bun
   exec $SHELL                                 # recarrega o PATH
   nvidia-smi                                  # deve listar a GPU; se não listar, reveja o driver no Windows
   ```
3. **Código:**
   ```bash
   git clone https://github.com/rafaelmelo2/sime.git   # repositório privado: use `gh auth login` ou chave SSH
   cd sime
   ./scripts/install.sh
   ```
   - Se aparecer o aviso de PATH, rode `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc && exec $SHELL`.
   - Não use o `npm` do Windows dentro do WSL: tudo aqui é com `bun`.
4. **Setup:**
   - Rode `sime setup`. Antes de baixar qualquer coisa, ele mostra as pastas que vai usar e o tamanho de cada coisa (lista em [Dados locais](#dados-locais)). Depois detecta a GPU, escolhe o modelo e a janela de contexto pela VRAM, baixa o llama.cpp (~1,9 GB extraído com CUDA), o modelo (2,7 a 5,7 GB) e o modelo de embeddings (640 MB), confere o SHA-256 de tudo e pede a chave da Anthropic, que só é usada quando o Opus entra.
   - Por último, instala o navegador sem janela do `web_browse` (Chromium, 131 MB baixados, 291 MB em `~/.sime/runtime/chromium`) e testa se ele abre. Se faltar biblioteca do sistema, o setup não falha: mostra o `sudo apt install -y ...` exato e o resto do sime funciona sem o navegador; instale e rode `sime setup` de novo. Para pular: `sime setup --no-browser`.
   - Para forçar o modelo de 4B, rode `sime setup --model qwen3.5-4b`.
   - Se a internet cair, rode de novo: o setup continua de onde parou.
5. **Uso:**
   - Rode `sime doctor` para conferir tudo.
   - Depois, `cd` em um projeto e `sime`.

Para atualizar depois: `cd sime && git pull && ./scripts/install.sh`. A config e os modelos em `~/.sime` são mantidos.

## Uso

```bash
cd meu-projeto
sime
```

O `sime` sobe o modelo local sozinho e abre o chat. Dentro do chat:

| Comando | Efeito |
|---|---|
| `/help` | Lista de comandos |
| `/new` | Nova conversa |
| `/resume` | Abre a escolha de conversas desta pasta (↑/↓, Enter, Esc; Ctrl+A mostra todas as pastas); `/resume 2` retoma a 2ª |
| `/model local` ou `/model opus` | Troca entre o modelo local e o Claude Opus |
| `/status` | Sessão, workspace, modelo e custo da sessão |
| `/cost` | Tokens por provedor (entrada, saída, cache) e custo da sessão em US$, com 4 casas |
| `/context` | Estado do índice e trechos entregues na última mensagem; `/context reindex` reindexa |
| `/memory` | Lista memórias; `add`, `confirm`, `edit`, `forget` |
| `/agents` | Agentes disponíveis: modelo, validação, ferramentas e origem (embutido ou usuário), com avisos de arquivos ignorados |
| `/permissions` | Ferramentas, risco e decisão neste workspace; `allow\|ask\|deny <ferramenta>` e `reset [ferramenta]` |
| `/compact` | Encolhe o histórico (saídas antigas de ferramenta) |
| `/exit` | Sai |

A tela ocupa o terminal inteiro, com a entrada sempre embaixo:

- **Rolar:** roda do mouse, `PgUp`/`PgDn`, `Home`/`End`. Rolando para cima, o que chega não tira você do lugar; `End` volta ao fim.
- **Copiar:** arraste com o mouse e solte; o texto vai para a área de transferência sem bordas nem quebras artificiais e o rodapé mostra "Copiado!". No Windows Terminal, `Shift` + arrastar ainda faz a seleção nativa do terminal.
- **Comandos:** `/` no começo da entrada abre a lista de comandos, filtrada enquanto você digita; ↑/↓ escolhe, `Tab` completa, `Enter` roda, `Esc` fecha.
- **Escrever enquanto ele trabalha:** `Enter` põe a mensagem na fila; ela sai quando o turno termina. `Ctrl+Enter` envia agora (interrompe o turno). `Esc` interrompe o turno e devolve a fila para a entrada.
- **Várias linhas:** `Shift+Enter` (ou `\` + `Enter`, que funciona em qualquer terminal) quebra a linha; a entrada cresce até um terço da janela e rola. Setas, `Home`/`End`, `Ctrl+U`, `Ctrl+W` e `Ctrl+Backspace` (apaga a palavra) funcionam como no shell.
- **Agentes:** com subagentes rodando, cada um aparece numa linha abaixo da entrada, com o que está fazendo e há quanto tempo.
- **Acompanhar:** a linha acima da entrada diz o que está acontecendo e há quantos segundos; o rodapé mostra o estado do modelo.
- `Ctrl+O` mostra ou esconde a saída das ferramentas. `Ctrl+C` duas vezes sai; ao sair, o terminal volta ao normal com o comando para voltar à conversa (`sime --resume <id>`).

`sime --resume <id>` abre direto uma conversa (o id inteiro ou o começo dele, na pasta dela); `sime --resume` sem id abre a escolha.

**Shift+Enter e Ctrl+Enter no Windows Terminal.** O sime pede ao terminal o protocolo de teclado do kitty, em que essas teclas chegam diferentes do Enter. Se no seu Windows Terminal elas ainda se comportarem como Enter, rode `sime terminal-setup`: ele mostra o que vai mudar, pede confirmação, faz backup do `settings.json` e acrescenta dois atalhos (Shift+Enter manda ESC+Enter; Ctrl+Enter manda `ESC[13;5u`), sem mexer nos seus.

Sem terminal interativo (entrada ou saída redirecionada), o `sime` roda em modo simples: uma mensagem por linha, respostas em texto corrido.

Leitura de arquivos dentro do diretório atual é livre. Escrever arquivo ou rodar comando pede sua aprovação: `s` aprova uma vez, `a` aprova sempre essa ferramenta neste workspace e `n` nega. As regras ficam em `~/.sime/config/permissions.json`, fora do alcance do modelo, e `/permissions` as altera. Escrita fora do workspace e `.env` seguem bloqueados mesmo com `allow`.

Ao abrir, o sime indexa o diretório (código, Markdown, PDF e DOCX) em segundo plano e mantém o índice atualizado. Cada mensagem recebe os trechos mais relevantes, com `caminho:linha`. O modelo também pode buscar por texto, símbolo e chamadas.

`sime doctor` confere a instalação. `sime index [pasta]` indexa sem abrir o chat.

### Modelo em repouso e várias telas

- **Fechar o sime desliga o modelo.** Ctrl+C, `/exit`, `kill` ou fechar o terminal liberam a VRAM, a menos que outra tela do sime ainda esteja aberta. O terminal volta na hora: salvar a conversa e desligar os servidores fica com um processo do sime solto do terminal, que termina sozinho em poucos segundos (erros em `~/.sime/logs/release.log`).
- **Várias telas, um modelo.** Abrir o `sime` em outra pasta usa o servidor de chat já carregado, sem subir outro. Os pedidos das telas entram numa fila por ordem de chegada; a tela que espera mostra a posição ("Na fila, 1 na frente"). O estado fica em `~/.sime/run`.
- **Repouso.** Sem turno em andamento e sem ninguém digitando por `localModel.idleUnloadSeconds` (padrão 30; 0 desliga), o modelo é descarregado. Ao começar a digitar, ele já volta a carregar em segundo plano.
- **Conversa salva no disco.** Antes de o modelo entrar em repouso (ou trocar de modo, ou a última tela fechar), o sime salva o que o modelo já leu da conversa em `~/.sime/cache/prompt` e o restaura em décimos de segundo no próximo pedido, em vez de reler tudo (~35 s numa GTX 1660 SUPER). Com duas telas, cada troca salva a conversa de uma e restaura a da outra. As instruções fixas (ferramentas e prompt do sistema do projeto) são lidas uma vez, quando você começa a digitar, e reaproveitadas em toda conversa nova. Ficam as 5 conversas mais recentes e 3 prefixos, com teto de 3 GB para a pasta inteira (`localModel.promptCacheMaxGiB` na config); o resto é apagado sozinho, os usados há mais tempo primeiro. Não vale com `sime parallel` acima de 1 nem na janela longa (ADR 0009).
- **Paralelismo (opcional).** `sime parallel 2` deixa o servidor atender 2 pedidos ao mesmo tempo (até 4). Cada pedido extra reserva a janela inteira de novo (~22 MB por mil tokens no 4B), então o comando só aceita se a VRAM livre (ou a RAM, sem GPU) comporta, e diz quanto precisa e quanto há. O sime nunca aumenta isso sozinho; se na hora de carregar não couber, atende 1 por vez e avisa. `sime parallel 1` volta ao padrão.

## Web, planilhas e documentos

**Web.** `web_fetch` baixa uma página pública (texto, JSON, Markdown, XML ou PDF) e pede sua aprovação a cada uso, porque o pedido sai da máquina e a URL pode vazar dado. Endereços privados, loopback, link-local e de metadata são bloqueados, inclusive em redirecionamentos (limite de 5 saltos, 15 s e 2 MB). Tudo que vem da web chega ao modelo marcado como dado não confiável. Limitação: entre a checagem do DNS e a conexão há uma janela de rebinding de DNS que o Bun não permite fechar (ADR 0006).

**Navegador.** Página que monta o conteúdo com JavaScript volta quase vazia no `web_fetch`, e a resposta sugere `web_browse`. Ele abre a página num Chromium sem janela, espera até 20 s pelo carregamento (mais até 4 s para a rede acalmar) e devolve o texto, também marcado como não confiável e com aprovação a cada uso. Não pesquisa, só abre a URL. Todo pedido da página (redirects, scripts, iframes) passa por um proxy local com a mesma guarda SSRF, que conecta só no IP aprovado; downloads, WebSocket, imagens e vídeos são bloqueados. O Chromium vem do `sime setup` (ADR 0007); sem ele, `web_browse` responde pedindo o setup. `sime doctor` mostra se o navegador abre.

`web_search` só existe se houver um SearXNG configurado. Sem ele, passe as URLs ao sime. Para subir um SearXNG local com Docker (versão fixa, sem `latest`):

```bash
mkdir -p ~/.sime/searxng
cat > ~/.sime/searxng/settings.yml <<'YAML'
use_default_settings: true
server:
  secret_key: "troque-por-um-valor-aleatorio"
  limiter: false
search:
  formats:
    - html
    - json
YAML
docker run -d --name searxng -p 127.0.0.1:8888:8080 \
  -v ~/.sime/searxng:/etc/searxng \
  searxng/searxng:2026.12.6-410179429
```

A tag acima era a mais recente em 10/12/2026 em hub.docker.com/r/searxng/searxng/tags; confira e fixe a que preferir. O `formats` com `json` é o que habilita `format=json` (sem ele o SearXNG responde 403). Depois aponte o sime para a instância no `~/.sime/config/config.json`:

```json
{ "web": { "searxngUrl": "http://localhost:8888" } }
```

A instância é de confiança: o endereço configurado não passa pela guarda SSRF. Mantenha-a em `127.0.0.1`.

**Planilhas.** `table_summary`, `table_query` e `table_compare` leem CSV, TSV e XLSX (até 20 MB, dentro do workspace ou das pastas de leitura) sem pedir aprovação. Aceitam separador `,`, `;` ou tab, números `1.234,56` e `1,234.56`, datas `aaaa-mm-dd` e `dd/mm/aaaa`. `table_query` usa `where` no formato `coluna op valor` (`=`, `!=`, `>`, `<`, `>=`, `<=`, `contém`). Em XLSX, a primeira aba é lida por padrão; o resultado lista as abas e o parâmetro `sheet` escolhe outra. `.xls` e `.ods` não são suportados: exporte como XLSX ou CSV. Para gerar um CSV, o agente usa `write_file`; para uma planilha, `write_xlsx` (abas com cabeçalho e linhas), que pede aprovação e põe um `'` na frente de texto que começa com `=`, `+`, `-` ou `@`, para nunca virar fórmula.

**Documentos.** `read_file` lê `.docx` como texto, e o índice do projeto inclui `.docx`. `write_docx` gera um documento com títulos, parágrafos, listas (com ou sem número) e tabelas, pedindo aprovação como `write_file`.

Agentes novos: `researcher` (pesquisa com fontes por URL), `analyst` (planilhas, gera XLSX e DOCX) e `automator` (scripts testados, nunca agenda nada sem pedido).

## MCP

Servidores MCP (stdio) entram como ferramentas do sime. Configure em `~/.sime/config/mcp.json`, no formato usual:

```json
{
  "mcpServers": {
    "codebase": { "command": "codebase-memory-mcp", "args": [] }
  }
}
```

As ferramentas aparecem como `mcp__<servidor>__<ferramenta>`. Só as marcadas pelo servidor como somente leitura (`readOnlyHint`) rodam sem aprovação; as demais pedem `s/a/n` como qualquer comando. `/mcp` mostra o estado de cada servidor. Um servidor que falha vira aviso e não impede o chat. O log de cada um fica em `~/.sime/logs/mcp-<nome>.log`.

## Custo e envio à nuvem

O único modelo remoto é o Claude Opus 5.5 (`claude-opus-5-5`). Cada passo do modelo grava um evento `usage.recorded` com tokens e custo (US$ 4 por milhão de tokens de entrada, US$ 20 de saída, US$ 5 de escrita de cache e US$ 0,20 de leitura de cache; local custa zero). `/cost` soma a sessão, subagentes inclusos, e a soma é refeita ao retomar uma sessão. Se a Anthropic mudar os preços, atualize `src/providers/pricing.ts`.

O sime só sobe sozinho para o Opus quando um agente com `model: auto` e `escalation: on_failure` falha na validação depois das tentativas locais. Antes de enviar a tarefa e trechos do projeto, ele pede sua aprovação, uma vez por sessão (`s` uma vez, `a` sempre neste workspace, `n` nega). O controle fica em `remote.consent` no `~/.sime/config/config.json`:

| Valor | Efeito |
|---|---|
| `ask` (padrão) | Pergunta uma vez por sessão; "sempre" grava `allow` para a ferramenta `cloud` (`/permissions` altera) |
| `allow` | Escala sem perguntar |
| `deny` | Nunca escala sozinho; avisa por status |

`/model opus` é decisão sua e não pergunta. O esforço de raciocínio do Opus é `remote.effort` (`low`, `medium`, `high`, `xhigh` ou `max`; padrão `high`). Configs antigas, sem esses campos, continuam válidas.

## Dados locais

Tudo fica em `~/.sime` (ou em `$SIME_HOME`), menos o executável. O `sime setup` mostra esta lista com os caminhos reais antes de baixar:

| O quê | Onde | Tamanho aproximado |
|---|---|---|
| Executável | `~/.local/bin/sime` (ou `$SIME_BIN_DIR`), pelo `scripts/install.sh` | 136 MB |
| Runtime do llama.cpp | `~/.sime/runtime/llama.cpp` | 1,9 GB com CUDA |
| Modelo de chat | `~/.sime/models` | 2,7 GB (4B) ou 5,7 GB (9B) |
| Modelo de embeddings | `~/.sime/models` | 640 MB |
| Navegador (Chromium) | `~/.sime/runtime/chromium` | 291 MB (131 MB baixados) |
| Pacotes baixados | `~/.sime/cache/downloads` | até o tamanho dos pacotes |
| Conversas salvas do modelo local (0600) | `~/.sime/cache/prompt` | até 3 GB (teto ajustável em `localModel.promptCacheMaxGiB`): ~250 MB por prefixo e até ~0,7 GB por conversa de 32k |
| Config e credencial (0600) | `~/.sime/config` | poucos KB |
| Sessões, índices e memória | `~/.sime/sessions`, `~/.sime/knowledge`, `~/.sime/memory` | crescem com o uso |
| Logs e estado das telas abertas | `~/.sime/logs`, `~/.sime/run` | pequenos |

## Modelos

Escolhidos pelo setup conforme a VRAM, baixados do Hugging Face com SHA-256 conferido:

| VRAM | Modelo |
|---|---|
| menos de 3,5 GB | Qwen3.5-4B Q4_K_M na CPU |
| 3,5 a 8 GB | Qwen3.5-4B Q4_K_M na GPU |
| 8 GB ou mais | Qwen3.5-9B Q4_K_M na GPU (ou 4B com `--model qwen3.5-4b`, mais rápido) |

**Janela de contexto.** O setup escolhe a maior janela (16k, 32k ou 64k tokens) cujo cache cabe na VRAM com 1 GB de folga e, acima de 4 GB de VRAM, com os ~1,2 GB do servidor de embeddings na GPU ao lado. Cada mil tokens de janela custam ~22 MB de VRAM: o 4B usa 3,2 GB com 16k e 4,3 GB com 64k. Numa GPU de 6 GB isso dá 32k para o 4B.

**Janela longa na RAM, sob demanda.** Se a RAM permite (64k com 8 GB, 128k com 16 GB, 256k com 32 GB, a janela nativa do Qwen3.5), o setup também configura `longContextTokens`. Quando um passo não cabe na janela normal, o sime recarrega o mesmo modelo com o cache de contexto na RAM (`--no-kv-offload`), em cerca de 4 s, e volta ao modo rápido no próximo turno normal (ou descarrega no repouso). Com outra tela no meio de um turno, a troca espera ela terminar. Medido no 4B: geração de 75 a 83 tok/s com o cache na GPU e ~20 tok/s com ele na RAM.

Embeddings da busca: Qwen3-Embedding-0.6B Q8_0 (639 MB). Acima de 4 GB de VRAM roda com todas as camadas na GPU (~1,2 GB; ~10x mais rápido que na CPU numa GTX 1660 Super); com 4 GB ou menos, 100% na CPU. Se na hora o chat precisa subir e não cabe junto, os embeddings passam para a CPU entre um lote e outro, sem perder trabalho. Na CPU, o embedding usa no máximo 1/4 dos núcleos lógicos (3 de 12), para a máquina continuar leve. Enquanto o modelo de chat trabalha num turno (desde a busca de contexto), a indexação de qualquer tela pausa e depois segue de onde parou.

## Benchmark

Mede o sime em tarefas de uso real, só com o modelo local, para comparar arquiteturas (ADR 0010):

```sh
sime bench                                   # todas as tarefas, estratégia single, 1 vez
sime bench --strategy single --repeat 2      # cada tarefa 2 vezes
sime bench --tasks ts-,table                 # só as tarefas cujo id ou categoria contém um dos termos
```

Rode na raiz do repositório (ou passe `--dir <pasta>` com `tasks/` e `fixtures/`). Precisa do `sime setup` feito e de nenhuma outra tela do sime aberta. O modelo carrega uma vez; cada tarefa roda numa cópia descartável (em `bench/.work`, apagada no fim) de um projeto de `bench/fixtures` (TypeScript e Python), com aprovações automáticas só dentro da cópia e a nuvem desligada: qualquer tentativa de chamar a Anthropic ou outro host fora da máquina é recusada e reprova a rodada. Sessões, memória, índice e cache do prompt do benchmark ficam numa pasta temporária, apagada no fim.

Cada tarefa é um YAML em `bench/tasks` (prompt, fixture, tempo limite e verificações: comando com código de saída, regex na resposta, ordem de termos na resposta, conteúdo de arquivo, arquivo inalterado). O resultado vai para `bench/results/<data>-<estratégia>.json` (fora do git) e o terminal mostra uma tabela por tarefa e o total: sucesso, tempo de parede, tempo até a primeira resposta, passos, chamadas e erros de ferramenta, delegações, falhas de validação e os tokens do llama-server (`prompt_n` lidos, `cache_n` reaproveitados, `predicted_n` gerados).

## Desenvolvimento

Ver `AGENTS.md`. Resumo: `bun install` e `bun run check`.

## Licença

A definir antes da primeira publicação.
