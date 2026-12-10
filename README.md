# sime

Harness multiagente local-first para o terminal. Roda modelos pequenos na sua GPU (alvo: 4 GB de VRAM) com `llama.cpp` e escala para o Claude Opus só quando precisa.

> Estado: **Fase 1 (Foundation)**. Chat no terminal com modelo local, ferramentas básicas com aprovação, sessões persistentes e setup automático. Contexto de projeto, multiagente e escalonamento automático chegam nas próximas fases (ver `SPEC.md` §18).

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
| `/resume` | Lista e retoma conversas deste diretório |
| `/model local` ou `/model opus` | Troca entre o modelo local e o Claude Opus |
| `/status` | Sessão, workspace, modelo e custo da sessão |
| `/cost` | Tokens por provedor (entrada, saída, cache) e custo da sessão em US$, com 4 casas |
| `/context` | Estado do índice e trechos entregues na última mensagem; `/context reindex` reindexa |
| `/memory` | Lista memórias; `add`, `confirm`, `edit`, `forget` |
| `/agents` | Agentes disponíveis: modelo, validação, ferramentas e origem (embutido ou usuário), com avisos de arquivos ignorados |
| `/permissions` | Ferramentas, risco e decisão neste workspace; `allow\|ask\|deny <ferramenta>` e `reset [ferramenta]` |
| `/compact` | Encolhe o histórico (saídas antigas de ferramenta) |
| `/exit` | Sai |

`Esc` cancela a resposta em andamento. `Ctrl+O` mostra a saída completa das ferramentas.

Leitura de arquivos dentro do diretório atual é livre. Escrever arquivo ou rodar comando pede sua aprovação: `s` aprova uma vez, `a` aprova sempre essa ferramenta neste workspace e `n` nega. As regras ficam em `~/.sime/config/permissions.json`, fora do alcance do modelo, e `/permissions` as altera. Escrita fora do workspace e `.env` seguem bloqueados mesmo com `allow`.

Ao abrir, o sime indexa o diretório (código, Markdown e PDF) em segundo plano e mantém o índice atualizado. Cada mensagem recebe os trechos mais relevantes, com `caminho:linha`. O modelo também pode buscar por texto, símbolo e chamadas.

`sime doctor` confere a instalação. `sime index [pasta]` indexa sem abrir o chat.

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

Tudo fica em `~/.sime` (ou em `$SIME_HOME`): configuração, credencial (permissão 0600), runtime, modelos, sessões, índices por workspace (`knowledge/`), memória (`memory/`) e logs.

## Modelos

Escolhidos pelo setup conforme a VRAM, baixados do Hugging Face com SHA-256 conferido:

| VRAM | Modelo |
|---|---|
| menos de 3,5 GB | Qwen3.5-4B Q4_K_M na CPU |
| 3,5 a 8 GB | Qwen3.5-4B Q4_K_M na GPU (16k de contexto, ~3,2 GB medidos) |
| 8 GB ou mais | Qwen3.5-9B Q4_K_M na GPU |

Embeddings da busca: Qwen3-Embedding-0.6B Q8_0 (639 MB). Roda só na CPU abaixo de 6 GB de VRAM, para não disputar memória com o modelo de chat.

## Desenvolvimento

Ver `AGENTS.md`. Resumo: `bun install` e `bun run check`.

## Licença

A definir antes da primeira publicação.
