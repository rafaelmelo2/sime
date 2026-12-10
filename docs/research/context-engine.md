# Pesquisa Fase 0: Context Engine (grafo de código, armazenamento, busca híbrida)

Data da pesquisa: 10/12/2026. Escopo: SPEC §7 (Context Engine), §8 (memória), §16 (stack: SQLite, FTS5, LanceDB, Tree-sitter, LSP).

Convenções: **[F]** = fato verificado em fonte citada. **[I]** = inferência ou estimativa minha. "não verificado" = procurei e não achei. Os repositórios foram lidos clonando em área temporária, sem build, sem instalação.

---

## 1. Resumo executivo

| Pergunta | Resposta |
|---|---|
| Usar codebase-memory-mcp (CBM) como dependência? | **Sim, como processo externo via MCP/CLI, atrás de uma porta (interface) do sime.** Não como biblioteca (é um binário em C sem API de biblioteca documentada). MIT. Ver §2. |
| Fazer o próprio grafo de código? | Não na Fase 2. Fazer o próprio só a **camada de montagem de contexto com orçamento** (repo-map ao estilo Aider sobre o grafo do CBM) e o índice de **documentos, planilhas, memória e histórico**, que o CBM não cobre. |
| Armazenamento | **SQLite único** (FTS5 + `sqlite-vec`) para o índice do sime; LanceDB só se a escala de vetores crescer. Ver §3. |
| Busca híbrida | BM25 (FTS5) + vetor + sinal de grafo, fundidos por RRF, com reranker opcional. Ver §4. |
| Orçamento de contexto | Montador com pacotes em 3 níveis (mapa, trecho, arquivo) e expansão progressiva. Ver §5. |

---

## 2. codebase-memory-mcp

### 2.1 Fatos

| Item | Fato | Fonte |
|---|---|---|
| Repositório e licença | `DeusData/codebase-memory-mcp`, **MIT**, ~49,9 mil estrelas, push em 10/12/2026, não arquivado; release mais recente v0.13.0 (09/12/2026) | API GitHub; `LICENSE` (linhas 1 a 3) |
| Versão instalada nesta máquina | `codebase-memory-mcp 0.8.1`, binário de 255 MB em `~/.local/bin/codebase-memory-mcp`; config MCP em `~/.claude/.mcp.json` aponta para ele, sem argumentos | `--version`; `.mcp.json` |
| Implementação | "Pure C", backend nativo, sem runtime de linguagem, sem Docker; gramáticas tree-sitter vendorizadas e compiladas no binário (README: **165 gramáticas**; badge de 165 linguagens) | README linhas 1 a 25 e seção "Indexing pipeline" |
| Linguagens e formatos | Código em 165 linguagens; Markdown, reStructuredText e AsciiDoc viram seções navegáveis; **PDF com camada de texto** indexado por página (sem OCR); ADRs, OpenAPI, diagramas; Dockerfile, Compose, Kubernetes, Helm, Kustomize, Terraform, Ansible, Make, CI | README "Documentation connected to code" e "Infrastructure and deployment" |
| Resolução de tipos (Hybrid LSP) | Implementação em C de resolução de tipos para Python, TypeScript/JavaScript/JSX/TSX, PHP, C#, Go, C, C++, Java, Kotlin, Rust, Ruby e Perl. **Não usa servidores LSP externos** [I: pela descrição "lightweight C implementation"] | README "Indexing pipeline" |
| Modelo de grafo | Nós: Function, Method, Class, Route, Resource, Image, EnvVar, Process, Chart, Package etc. Arestas: `CALLS`, `CALL_REFERENCE`, `USAGE`, `IMPORTS`, `DEFINES`, `IMPLEMENTS`, `INHERITS`, `HTTP_CALLS`, `ASYNC_CALLS`, `SPAWNS`, `DEPLOYS`, `DEPENDS_ON`, `CONFIGURES`, `DATA_FLOWS`, `MENTIONS` (doc para código), `SIMILAR_TO` (MinHash + LSH), `SEMANTICALLY_RELATED` | README "Edge types" |
| Armazenamento | SQLite, em `~/.cache/codebase-memory-mcp/` (um `.db` por projeto); pipeline "RAM-first" com SQLite em memória, LZ4 e despejo único no fim | README "Indexing pipeline" e linha 430; listagem local |
| Tamanho observado | Nesta máquina: um projeto TypeScript pequeno com 2.459 nós, 4.651 arestas, ~7,4 MB; outro com 566 nós, 2.359 arestas, ~4,1 MB | `codebase-memory-mcp cli list_projects` |
| Indexação incremental | Watcher em segundo plano re-indexa projetos registrados por sessões MCP ativas; por padrão só projetos **git**; diretórios sem git exigem opção de polling ou `index_repository` manual. Modos: `full` (padrão), `moderate`, `fast`, `cross-repo-intelligence` | README linhas 262 a 266, 430 a 440 |
| Como detecta mudança | Usa mtime e hashing em `src/pipeline` e `src/store` (há uso de xxHash no código); o algoritmo exato de diff por arquivo **não foi lido a fundo: não verificado** | `src/store/store.c` linhas 104 a 105 |
| Consultas | 17 ferramentas MCP, entre elas `index_repository`, `search_graph` (regex de nome, rótulo, grau, escopo de arquivo, `semantic_query`), `query_graph` (Cypher-like), `trace_path` (modos de chamada, topologia, deploy), `get_code_snippet`, `get_architecture`, `search_code` (grep aumentado por grafo, só arquivos indexados), `detect_changes` (impacto de mudanças e testes), `manage_adr`, `ingest_traces`, `index_status`, `list_projects`, `delete_project` | README seção "MCP tools" e linha 23; `--help` do binário |
| Busca textual e semântica | **BM25 via SQLite FTS5** com tokenizador que quebra camelCase e snake_case; **busca vetorial** com embeddings `nomic-embed-code` (768 d, int8) **compilados no binário**, sem API; a busca semântica recebe palavras-chave soltas (array), não frases; tokens desconhecidos caem em vetores esparsos aleatórios e podem suprimir resultados úteis | README linhas 340 a 346; `THIRD_PARTY.md` linhas 215 a 222 |
| Desempenho publicado | Apple M3 Pro: kernel Linux (28 M linhas, 75 mil arquivos) indexado em 3 min (4,81 M nós, 7,72 M arestas); Django ~6 s; consulta Cypher < 1 ms; busca por nome < 10 ms; trace depth 5 < 10 ms. Preprint reporta **10x menos tokens e 2,1x menos chamadas de ferramenta** contra exploração arquivo a arquivo, em 31 repositórios (março/2026) | README "Performance"; arxiv.org/abs/2603.27277 |
| Telemetria e rede | Indexação e consulta locais, sem telemetria; daemon de coordenação compartilhado entre clientes; UI HTTP opcional (CBM Lens, beta v0.0.1) | README |
| Snapshot de equipe | `.codebase-memory/graph.db.zst` (SQLite compactado com zstd), opt-in | README "Team-Shared Graph Artifact" |
| Maturidade | Atividade intensa (PR #3302 mergeado no HEAD de 10/12/2026), SLSA 3, OpenSSF Scorecard, `CONTRIBUTING`, `SECURITY`, fuzz e testes no repositório. Mas é rápido e mudou de Go para C entre versões (resultados de busca descrevem uma fase em Go com 66 linguagens): **API e esquema mudam entre versões** (o README cita um "pre_768_schema" que obriga a reindexar) | README; `ls tests/` ; busca web |

### 2.2 Encaixe com o sime

| Requisito do sime | CBM atende? |
|---|---|
| Tree-sitter para sintaxe (§7.2) | Sim (165 gramáticas) |
| Grafo de dependências e referências (§7.2) | Sim (chamadas, imports, herança, fluxo de dados, impacto de mudança) |
| LSP para símbolos e tipos (§7.2) | Parcial: resolução de tipos própria em 13 linguagens, sem LSP externo |
| Embeddings e busca híbrida (§7.2) | Parcial: BM25 + vetor **só de símbolos** (vocabulário de tokens), não de trechos de texto livre |
| Indexação incremental e monitoramento (§7.2) | Sim (watcher, só git por padrão) |
| Documentos, planilhas, histórico, memória (§7.1) | Documentos Markdown/RST/AsciiDoc/PDF sim; **planilhas, DOCX, sessões e memória não** [I: não aparecem no README] |
| Orçamento de contexto pequeno (§7.4) | Resultados paginados e compactos, mas o **montador por orçamento de tokens não existe** no CBM; isso é do sime |
| Referência à fonte com caminho, versão e posição (§7.3) | Sim: nós trazem `file_path` e linhas; `get_code_snippet` devolve o trecho |
| Distribuição open source | MIT, binário por release; o setup do sime baixa, o repo não redistribui |
| Modelos locais pequenos como consumidores | O CBM **não precisa de LLM** ("relies on your MCP client"); respostas estruturadas e curtas são boas para 4B, desde que o sime as traduza em contexto |

### 2.3 Decisão proposta

| Opção | Veredito |
|---|---|
| Dependência como **biblioteca** | Não: não há API de biblioteca documentada; é binário C com daemon. |
| Dependência via **MCP/CLI** atrás de uma porta `CodeGraphPort` | **Recomendado.** O CLI executa uma ferramenta por vez (`codebase-memory-mcp cli <tool> '{json}'`, [F] `--help`), com saída JSON. Isso evita falar protocolo MCP em processo curto e é testável. Fixar a **versão** no setup (checksum) por causa de mudanças de esquema. |
| Copiar ideias | Sim: `search_code` grafo-aumentado, índice de seções de documentos ligadas a símbolos (`MENTIONS`), MinHash para duplicidade, snapshot compactado do índice. |
| Fazer o próprio | Só se o CBM falhar nos critérios do §6 (medição). Custo estimado alto: 165 gramáticas, resolução de chamadas por linguagem e manutenção. [I] |

Riscos [I]: (1) binário de ~255 MB e daemon compartilhado entre clientes (o sime precisa isolar `CBM_CACHE_DIR` para não misturar com o índice que o Claude Code do usuário usa); (2) projeto de um mantenedor principal com ritmo de mudança alto; (3) o daemon e o watcher compartilham estado com outras sessões; (4) memória: o orçamento interno padrão no log desta máquina é metade da RAM (`budget_mb=10000` com 20 GB), o que exige ajuste em máquinas de 4 GB de VRAM mas pouca RAM. Para o dono: aceitar um binário de terceiros de grande porte como dependência obrigatória, ou torná-la opcional com fallback simples (ripgrep + tree-sitter próprio).

---

## 3. Comparação com alternativas

| Opção | O que é | Licença e estado | Prós para o sime | Contras |
|---|---|---|---|---|
| **codebase-memory-mcp** | Grafo persistente (SQLite) multi-linguagem, MCP | MIT, ativo, v0.13.0 (09/12/2026) | Cobre grafo, FTS, vetor de símbolos, documentos, infra | Binário grande, API instável, sem planilhas/memória |
| **Repo-map do Aider** | Tags tree-sitter por arquivo, grafo definidor/referenciador, **PageRank com personalização** (networkx), orçamento de tokens por busca binária, cache em disco por mtime | Aider Apache-2.0; ~50 mil estrelas; **último release v0.86.0 em 09/08/2025, último push 22/05/2026**: manutenção baixa | Ideia pequena e comprovada para caber em orçamento: `aider/repomap.py` (`get_ranked_tags` linha 365, arestas com peso `mul` x `num_refs` linhas 479 a 514, `map_tokens=1024` linha 49, cache por `mtime` linhas 227 a 262); queries tree-sitter para 32 linguagens em `aider/queries/tree-sitter-language-pack` | É Python com networkx; só tags (sem tipos); sem busca semântica; o cache usa `diskcache` |
| **Serena** | Servidor MCP com **LSP** (40+ linguagens) ou plugin JetBrains; operações semânticas de símbolo (achar, referências, renomear, editar por símbolo) | **App GPL-3.0-or-later, SolidLSP (`src/solidlsp`) MIT**; v2.1.0 (19/10/2026); push em 10/12/2026 [F: `README.md` linhas 271 a 278, API GitHub] | Precisão de tipos e referências de verdade; edição por símbolo | Exige instalar servidores de linguagem por linguagem; licença GPL contamina se **embutido** (usar como processo MCP separado é ok; embutir não); mais lento na partida |
| **ast-grep** | Busca e reescrita estrutural por padrões tree-sitter (CLI em Rust) | MIT, 17,1 mil estrelas, v0.51.3 (16/11/2026) [F: API GitHub] | Ótimo para **ferramenta de refatoração determinística** (nível 0) e regras de lint; binário único | Não é índice nem grafo; sem persistência |
| **ripgrep + tree-sitter próprios** | O que a SPEC §7.2 já lista | n/a | Controle total, mínimo | Reimplementar grafo é caro |
| Outros servidores de grafo de código | Existem forks e variantes do próprio CBM (por exemplo `codebase-memory-mcp-pro`) | Não avaliei a fundo | n/d | **Não verificado** nesta rodada; não recomendo olhar sem necessidade |

---

## 4. Armazenamento e busca híbrida

### 4.1 Opções

| Opção | Fatos | Prós | Contras |
|---|---|---|---|
| **SQLite FTS5** | BM25 nativo no SQLite; o CBM já usa FTS5 com tokenizador camel/snake [F: README linha 343] | Zero dependência extra; transacional com metadados; um arquivo | FTS5 no Bun: a doc do `bun:sqlite` não documenta se o SQLite embutido tem FTS5 nem se `loadExtension` funciona no Linux; **verificar na Fase 0** com `PRAGMA compile_options` [F: bun.sh/docs/api/sqlite] |
| **sqlite-vec** | Extensão em C pura, tabelas virtuais `vec0`, vetores float, int8 e binário, KNN com `MATCH` e `ORDER BY distance`, colunas de metadado, auxiliares e chave de partição; bindings Python, Node, Rust, Go; **pré-v1: "expect breaking changes"**; release v0.1.9 em 31/03/2026, último push 18/05/2026; ~260 issues abertas [F: github.com/asg017/sqlite-vec, API GitHub] | Mesmo arquivo SQLite, KNN força-bruta basta para dezenas de milhares de vetores; Apache-2.0/MIT | Ritmo de desenvolvimento desacelerou (sem push há ~7 meses); ANN não confirmado na doc; sem benchmark na página: **não verificado** |
| **LanceDB** | Embutido, Apache-2.0, v0.42.1 (30/11/2026), push em 10/12/2026; busca híbrida (vetor + texto) com reranker, **RRF como padrão**; SDK TypeScript com `fullTextSearch`, `nearestTo`, `RRFReranker` [F: docs.lancedb.com/search/hybrid-search, API GitHub] | Híbrido pronto, formato colunar bom para vetores grandes, ativo | Segundo armazenamento (fora do SQLite); a doc consultada não diz qual motor de FTS usa; binário nativo a distribuir por plataforma; transações cruzadas com metadados SQLite não existem |
| Outro: **tudo no grafo do CBM** | BM25 + vetor de símbolos já existe | Nada a construir para código | Não indexa texto livre de planilhas e memória; embeddings de código só por token |

### 4.2 Recomendação

**SQLite como armazenamento único do índice do sime** (`context.db`), com FTS5 e `sqlite-vec`, atrás de uma porta `VectorIndexPort`. Motivos [I]:

1. Escala do uso pessoal: o CBM indexou um projeto real com ~2,5 mil nós em 7 MB; mesmo um monorepo grande tem dezenas de milhares de trechos, então KNN força-bruta em `sqlite-vec` é suficiente.
2. Um arquivo, uma transação: metadados, hashes, FTS e vetores mudam juntos, o que simplifica a indexação incremental.
3. Menos binários nativos para distribuir no `sime setup`.
4. **Plano de saída**: a porta isola a troca para LanceDB se a medição mostrar limite (milhões de vetores) ou se `sqlite-vec` estagnar de vez.

Gatilho para trocar para LanceDB: mais de ~1 M de trechos, latência de KNN > 200 ms, ou necessidade de reranker nativo na camada de armazenamento. Esses limiares são hipóteses [I], não medições.

### 4.3 Embeddings locais

Ver `local-inference.md` §3: **Qwen3-Embedding-0.6B** (Apache-2.0, Q8_0 0,64 GB) ou **embeddinggemma-2** (Apache-2.0, Q8_0 0,31 GB), servidos pelo próprio `llama-server` (`/v1/embeddings`). Para código puro, `nomic-embed-code` (o CBM já embute uma versão destilada por token) [F]. Qualidade medida (MTEB, CoIR): **não verificada**; incluir no benchmark do §19 ("qualidade do contexto recuperado"). Embeddings podem rodar na **CPU** para deixar a VRAM livre para o modelo de geração [I].

### 4.4 Indexação incremental e monitoramento

| Etapa | Proposta [I] | Fonte de inspiração |
|---|---|---|
| Descoberta | Respeitar `.gitignore` e uma lista de diretórios autorizados (SPEC §7.1, workspace) | Aider e CBM só indexam o que o repositório inclui |
| Detecção de mudança | `(caminho, mtime, tamanho)` como filtro rápido e **hash de conteúdo** (xxHash ou BLAKE3) como decisão final; reindexar só trechos cujo hash mudou | Aider usa mtime (`repomap.py` linhas 227 a 262); CBM usa watcher e hash |
| Monitoramento | Observador de arquivos do SO com *debounce*; no WSL2, **arquivos em `/mnt/c` não geram eventos inotify de forma confiável**, então preferir o sistema de arquivos Linux ou polling para essas pastas [I, conhecimento geral, não verificado nesta rodada] | CBM expõe polling opcional para não-git (README linha 266) |
| Trechos (*chunks*) | Código: por símbolo (via tree-sitter). Texto: por seção/cabeçalho. Planilha: por aba e bloco de linhas com cabeçalho repetido. Cada trecho guarda `source_path`, `source_hash`, posição | SPEC §7.3 exige caminho, versão e posição |
| Invalidação | Trecho cujo arquivo mudou vira `stale` até reindexar; consulta mostra o aviso | SPEC §7.4 "detectar informações desatualizadas" |

### 4.5 Ranking híbrido (BM25 + vetor + grafo)

| Sinal | Como entra [I] |
|---|---|
| BM25 (FTS5) | Lista A, top 50 |
| Vetor (`sqlite-vec`) | Lista B, top 50 |
| Grafo | Lista C: vizinhança de 1 a 2 saltos dos nós das listas A e B (chamadores, chamados, imports), mais personalização estilo Aider por arquivos da sessão e identificadores mencionados |
| Fusão | **Reciprocal Rank Fusion** das listas (o LanceDB usa RRF como padrão [F]), pesos configuráveis |
| Reranker | Opcional: Qwen3-Reranker-0.6B sobre os 30 melhores, só quando há sobra de orçamento de latência |
| Ajustes | Boost de arquivos tocados na sessão (execução), penalidade para `stale`, diversidade (remover quase duplicatas, MinHash como no CBM) |

---

## 5. Contexto que não é código (SPEC §7.1)

| Tipo | Extração | Observação |
|---|---|---|
| Markdown, RST, AsciiDoc, PDF com texto | O CBM já indexa seções e PDFs com texto [F]. Para o resto do sime, o índice próprio precisa fazer o mesmo | PDF escaneado exige OCR (CBM não faz) |
| Planilhas (XLSX, CSV) | Extrator próprio: abas, cabeçalhos, tipos de coluna, amostra e resumo por aba; **não** vetorizar tabelas inteiras | Planilhas grandes ficam como arquivo + esquema, com consulta por ferramenta (SQL sobre CSV carregado) em vez de contexto bruto [I] |
| DOCX, apresentações | Extrator para texto e estrutura por seção | Biblioteca a escolher (não pesquisada nesta rodada) |
| Sessões anteriores e memória (§8) | Resumos hierárquicos por sessão no mesmo SQLite, com `kind` (fato, inferência, temporário, obsoleto) | Alinha com a distinção da §8 |
| Externo (MCP, web) | Trechos com `source_url`, tratados como dado não confiável | Regra de segurança do usuário: conteúdo da web nunca é instrução |

---

## 6. Recomendação de arquitetura para a Fase 2

### 6.1 Camadas

```
Fontes (arquivos, git, docs, planilhas, sessões, MCP)
   |  descoberta + hash + watcher
   v
Extratores (tree-sitter/CBM, parsers de documento/planilha)
   v
context.db (SQLite): chunks + FTS5 + sqlite-vec + metadados + hashes + staleness
   +--- CodeGraphPort ---> codebase-memory-mcp (grafo de código, CLI/MCP, versão fixa)
   v
Recuperação híbrida (BM25 + vetor + grafo, RRF, reranker opcional)
   v
Montador de contexto com orçamento (Context Budget, §7.4)
   v
Agente local (4B, 8 a 16k de contexto) ou nuvem
```

### 6.2 Montador de contexto com orçamento pequeno [I]

Os modelos locais de 4 GB só sustentam algo como **16k tokens úteis** (ver KV no `local-inference.md` §3). Proposta de divisão do orçamento por chamada:

| Parcela | Fração do contexto | Conteúdo |
|---|---|---|
| Instruções do agente e esquema de ferramentas | 10 a 15% | Fixo e cacheável (prefixo estável aproveita `--cache-prompt`) |
| Tarefa e decisões relevantes da sessão | 10% | Resumo compactado, com ponteiros |
| **Mapa do repositório** (estilo Aider: símbolos ranqueados por PageRank personalizado) | 10 a 15% | Orçamento por busca binária de tokens, como `get_repo_map` em `repomap.py` linhas 103 a 145 |
| **Trechos recuperados** (híbrido) | 40 a 50% | Trechos de símbolo, não arquivos inteiros |
| Reserva para resposta e raciocínio | 20 a 25% | Thinking consome muito: limitar |

Expansão progressiva (SPEC §7.4): o agente pede "mais" por ferramenta (`expand(chunk_id)`, `read(file, range)`) em vez de receber tudo. Todo trecho carrega fonte e hash, e o montador verifica o hash antes de usar (validação, etapa 11 do pipeline §7.3).

### 6.3 Plano de Fase 2 em ordem

1. Porta `CodeGraphPort` com adaptador CBM (CLI), versão e checksum fixados, `CBM_CACHE_DIR` isolado.
2. `context.db` com tabelas de trechos, hashes e FTS5; extratores de Markdown e código (por símbolo).
3. Embeddings via `llama-server` e `sqlite-vec`; recuperação híbrida com RRF.
4. Montador com orçamento e repo-map PageRank sobre as arestas do CBM.
5. Extratores de planilha e DOCX; resumos hierárquicos; staleness.
6. Benchmark de recuperação (abaixo) e decisão sobre trocar `sqlite-vec` ou o CBM.

### 6.4 Como medir o Context Engine (§19, "qualidade do contexto recuperado")

| Métrica | Como |
|---|---|
| Recall@k de trechos | Conjunto de perguntas sobre repositórios reais do autor, com os arquivos/símbolos corretos anotados à mão |
| Tokens por tarefa resolvida | Contexto enviado ao modelo, com e sem o montador (linha de base: ripgrep + leitura de arquivos) |
| Latência de consulta e de reindexação incremental | Medir após editar 1, 10 e 100 arquivos |
| Pico de RAM e disco | Com CBM + `context.db` indexando um monorepo |
| Frescor | Fração de trechos `stale` servidos |
| Impacto na tarefa | Taxa de sucesso do agente de 4B com e sem contexto recuperado (ligada ao `local-inference.md` §5) |

---

## 7. Dúvidas para o dono

1. Aceitar o CBM (binário MIT de ~255 MB, daemon próprio) como dependência obrigatória, ou só opcional com fallback simples?
2. Aceitar `sqlite-vec` (pré-v1, ritmo lento) com a porta de saída para LanceDB, ou já começar com LanceDB?
3. A SPEC deve fixar o suporte a planilhas e DOCX na Fase 2, ou só Markdown, código e PDF?
4. Contexto de 16k como teto de planejamento para o modelo local de 4 GB, é isso mesmo?
5. Linguagem do harness (TS ou Python) ainda aberta: afeta o acesso a FTS5/`sqlite-vec` (no Bun, a extensão precisa de verificação) e as bibliotecas de documentos.

## Fontes

- codebase-memory-mcp: https://github.com/DeusData/codebase-memory-mcp (README, `LICENSE`, `THIRD_PARTY.md`), preprint https://arxiv.org/abs/2603.27277 , binário local `~/.local/bin/codebase-memory-mcp --version` e `--help`
- Aider repo-map: https://github.com/Aider-AI/aider , arquivo `aider/repomap.py`
- Serena: https://github.com/oraios/serena (`README.md`, seção License)
- ast-grep: https://github.com/ast-grep/ast-grep
- sqlite-vec: https://github.com/asg017/sqlite-vec
- LanceDB: https://docs.lancedb.com/search/hybrid-search , https://github.com/lancedb/lancedb
- Bun SQLite: https://bun.sh/docs/api/sqlite
- Datas, estrelas, licenças e releases: https://api.github.com/repos/{dono}/{repo} em 10/12/2026
