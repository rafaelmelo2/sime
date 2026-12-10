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
| `/status` | Sessão, workspace e modelo |
| `/exit` | Sai |

`Esc` cancela a resposta em andamento. `Ctrl+O` mostra a saída completa das ferramentas.

Leitura de arquivos dentro do diretório atual é livre. Escrever arquivo ou rodar comando sempre pede sua aprovação.

`sime doctor` confere a instalação.

## Dados locais

Tudo fica em `~/.sime` (ou em `$SIME_HOME`): configuração, credencial (permissão 0600), runtime, modelos, sessões e logs.

## Modelos

Escolhidos pelo setup conforme a VRAM, baixados do Hugging Face com SHA-256 conferido:

| VRAM | Modelo |
|---|---|
| menos de 3,5 GB | Qwen3.5-4B Q4_K_M na CPU |
| 3,5 a 8 GB | Qwen3.5-4B Q4_K_M na GPU (16k de contexto, ~3,2 GB medidos) |
| 8 GB ou mais | Qwen3.5-9B Q4_K_M na GPU |

## Desenvolvimento

Ver `AGENTS.md`. Resumo: `bun install` e `bun run check`.

## Licença

A definir antes da primeira publicação.
