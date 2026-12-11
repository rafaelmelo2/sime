# Guia para agentes de código

`SPEC.md` é a fonte da verdade. Decisões de arquitetura ficam em `docs/decisions/` (ADRs numerados). Mudança de comportamento que contradiz a spec ou um ADR precisa de decisão do dono antes; aprovada, a spec é atualizada no mesmo commit.

## Comandos

| Comando | O que faz |
|---|---|
| `bun install` | Instala dependências |
| `bun run check` | Lint (Biome) + typecheck + testes |
| `bun test` | Só os testes |
| `bun src/main.ts` | Abre o chat no diretório atual |
| `bun src/main.ts setup` | Setup (hardware, runtime, modelo, chave) |
| `bun run build` | Gera o executável `dist/sime` |

## Estrutura

| Pasta | Papel |
|---|---|
| `src/config` | Caminhos de `~/.sime`, schema e leitura de config e credencial |
| `src/events` | Tipos de evento (SPEC §13), barramento e redação de segredos |
| `src/harness` | Fronteira `Harness`, loop do agente |
| `src/providers` | Adaptadores de modelo (llama-server OpenAI-compatível, Anthropic) |
| `src/models` | Ciclo de vida do `llama-server` |
| `src/tools` | Ferramentas com schema zod e risco declarado |
| `src/web` | Guarda SSRF, fetch de páginas, HTML em texto e busca (SearXNG) |
| `src/tables` | Parser CSV, tipos de coluna, resumo, filtro e comparação de planilhas |
| `src/permissions` | Raízes permitidas e bloqueios |
| `src/sessions` | Log de eventos em SQLite e reconstrução da conversa |
| `src/setup` | Hardware, catálogo, download verificado, runtime, credencial, doctor |
| `src/bench` | Benchmark local (`sime bench`): tarefas, verificações, métricas e estratégias (ADR 0010) |
| `src/cli` | Interface Ink; fala com o núcleo só pela interface `Harness` e pelos eventos |
| `prompts/` | Prompts do sistema; o código só lê |

## Regras

- Bun sempre; nunca npm, yarn ou pnpm. Dependência nova só com motivo registrado.
- Nomes no código em inglês. Comentários, docs, commits e textos de tela em pt-BR. Sem travessão como pontuação.
- Arquivo com no máximo 500 linhas (ideal 200 a 300); funções curtas com uma responsabilidade.
- Sem `any`. Estado inválido não representável. Erros dizem operação, valor recebido e esperado.
- Segredo nunca em código, log, evento ou sessão. A chave da Anthropic mora em `~/.sime/config/credentials.json` (0600) ou em `ANTHROPIC_API_KEY`.
- Testes nunca tocam `~/.sime` real (use `SIME_HOME` com pasta temporária) e nunca chamam APIs pagas.
- Commits em pt-BR no formato `tipo(escopo): resumo`, sem trailers.
