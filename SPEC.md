# SIME — Technical Specification

**Versão:** 0.4.0  
**Status:** Planejamento e pesquisa  
**Interface inicial:** CLI interativa  
**Ambiente:** Linux / WSL2  
**Hardware de referência:** GPU com 4 GB de VRAM (alvo mínimo; o ambiente do autor tem 6 GB)

## 1. Visão do produto

O sime é um harness de inteligência artificial multiagente, local-first, projetado para operar sobre o ambiente computacional do usuário, compreender contextos, executar tarefas e desenvolver soluções.

A experiência deverá ser semelhante ao Claude Code e ao OpenAI Codex CLI, porém utilizando predominantemente agentes especializados baseados em pequenos modelos locais, com possibilidade de escalonamento para modelos superiores na nuvem.

O usuário interage com uma única inteligência. Internamente, o sistema coordena uma equipe de agentes especializados.

O sime não deverá ser limitado ao desenvolvimento de software.

## 2. Princípios fundamentais

- Local-first.
- Chat-first.
- Context-first.
- Multiagent by design.
- Everything is a Plugin, sujeito à validação arquitetural.
- Modelos intercambiáveis.
- Especialização de agentes.
- Contexto persistente.
- Configuração inicial simplificada.
- Gerenciamento automático de recursos.
- Escalonamento inteligente.
- Validação determinística.
- Segurança e privacidade.
- Independência de fornecedores.
- Open source desde a concepção.

### 2.1. Uso pessoal, destino open source

O sime nasce como infraestrutura pessoal do autor, mas o objetivo final é ser publicado como ferramenta open source. Isso implica, desde o início:

- Nenhum caminho, credencial, hardware ou preferência pessoal fixos no código: tudo vem de configuração ou detecção.
- Dependências e modelos com licenças compatíveis com distribuição aberta; modelos são baixados pelo setup, nunca redistribuídos no repositório.
- Documentação e decisões arquiteturais escritas para terceiros, não só para o autor.
- Licença do projeto a definir antes da primeira publicação.

## 3. Experiência do usuário

A utilização normal do sime deverá ocorrer exclusivamente através de uma interface conversacional interativa no terminal.

O usuário não deverá precisar selecionar agentes, iniciar servidores, carregar modelos, construir contextos ou executar comandos administrativos durante o uso cotidiano.

### 3.1. Instalação e setup

Após instalar o executável, o usuário deverá realizar a configuração inicial através de:

```bash
sime setup
```

O setup deverá:

1. Detectar o sistema operacional.
2. Identificar GPU, CPU, RAM, VRAM e armazenamento.
3. Verificar compatibilidade com aceleração por GPU.
4. Instalar ou configurar dependências necessárias.
5. Selecionar os modelos adequados ao hardware.
6. Baixar e verificar os modelos.
7. Configurar o catálogo de agentes.
8. Solicitar e validar a chave de API da Anthropic (Claude Opus), obrigatória na primeira inicialização.
9. Inicializar o banco de conhecimento.
10. Configurar permissões de acesso.
11. Realizar testes de funcionamento.
12. Salvar as configurações persistentemente.

O setup deverá ser idempotente, permitir retomada após falhas e não baixar novamente recursos válidos já existentes.

### 3.2. Utilização cotidiana

Após o setup, o comando principal será:

```bash
sime
```

Esse comando abrirá diretamente o chat interativo.

O sime deverá detectar o diretório atual, recuperar o contexto existente, preparar os recursos necessários e iniciar a sessão automaticamente.

Não deverá ser necessário iniciar manualmente llama.cpp, servidores de inferência ou agentes.

Exemplos de solicitações:

- Entenda este projeto.
- Implemente uma funcionalidade.
- Investigue os erros deste sistema.
- Organize meus documentos.
- Pesquise sobre determinado assunto.
- Analise estes arquivos.
- Compare essas planilhas.
- Crie uma automação.
- Encontre informações nos meus projetos.
- Continue o trabalho da última sessão.

### 3.3. Comandos internos

Comandos administrativos deverão estar disponíveis dentro do chat, sem serem obrigatórios para a utilização normal.

| Comando | Finalidade |
|---|---|
| /help | Ajuda |
| /context | Visualizar contexto |
| /agents | Visualizar agentes |
| /model | Configurar modelos |
| /permissions | Gerenciar permissões |
| /memory | Gerenciar memória |
| /workspace | Alterar workspace |
| /resume | Recuperar sessão (escolha na lista; `sime --resume <id>` abre direto) |
| /new | Nova conversa |
| /compact | Compactar contexto |
| /status | Estado do sistema |
| /doctor | Diagnóstico |
| /setup | Reconfigurar instalação |
| /exit | Encerrar sessão |

A interface deverá suportar streaming, Markdown, diffs, logs expansíveis, acompanhamento de agentes, cancelamento e solicitações de aprovação.

A tela do chat ocupa o terminal inteiro (tela alternativa), com a entrada fixa embaixo entre duas linhas e o rodapé abaixo:

- A conversa rola sozinha: roda do mouse, PgUp/PgDn, Home/End. Conteúdo novo só desce a tela quando a pessoa já está no fim; rolada para cima, o rodapé diz quantas linhas há abaixo.
- Arrastar com o mouse seleciona (a seleção é desenhada pelo sime) e soltar copia o texto lógico, sem bordas, recuos nem quebras de linha criadas pela largura da janela, com "Copiado!" no rodapé. A cópia vai por OSC 52 e, no WSL, também pelo PowerShell (UTF-8).
- Mensagem enviada durante um turno entra numa fila da tela, aparece marcada "na fila" e sai quando o turno termina; Esc interrompe o turno e devolve a fila para a entrada. O Harness continua recebendo uma mensagem por vez.
- Uma linha de atividade acima da entrada sempre mostra a fase do turno e os segundos (pensando, carregando modelo, na fila do modelo, executando uma ferramenta, aguardando aprovação). O rodapé mostra o estado do modelo local (pronto, carregando, em repouso). Esses estados passageiros não entram no histórico.
- A aprovação toma o lugar da entrada. A abertura mostra um painel com o retrato em blocos coloridos quando a janela comporta.
- `/` no começo da entrada abre a paleta de comandos (filtra enquanto se digita; ↑/↓, Tab completa, Enter roda, Esc fecha). `/resume` sem argumento abre a escolha de conversas desta pasta (data, primeira mensagem, número de mensagens; Ctrl+A alterna para todas as pastas); conversa de outra pasta mostra o comando para abri-la lá.
- Enter envia; Shift+Enter, Alt+Enter e `\` + Enter quebram a linha; Ctrl+Enter envia agora (interrompe o turno). O sime liga o protocolo de teclado do kitty (`CSI > 1 u`) e desliga na saída; para o Windows Terminal que não o use, `sime terminal-setup` acrescenta atalhos ao `settings.json` (com confirmação e backup).
- Subagentes em andamento aparecem abaixo da entrada, um por linha, com o que fazem e o tempo.
- Ao sair (inclusive por erro ou sinal), o terminal volta ao normal e fica uma linha com `sime --resume <id curto>`. `sime --resume <id>` aceita o id inteiro ou um começo único. Sem terminal (stdin ou stdout redirecionados), o chat roda em modo simples, uma linha por mensagem.

## 4. Arquitetura

| Componente | Responsabilidade |
|---|---|
| CLI / TUI | Interface conversacional |
| Harness | Coordenação do ambiente de execução |
| Agent Engine | Ciclo de vida dos agentes |
| Orchestrator | Planejamento e delegação |
| Model Manager | Inferência e gerenciamento de hardware |
| Context Engine | Construção e recuperação de contexto |
| Memory Engine | Conhecimento persistente |
| Tool Engine | Registro e execução de ferramentas |
| Task Engine | Tarefas, dependências e filas |
| Plugin Engine | Extensibilidade |
| Permission Engine | Controle de acesso |
| Validation Engine | Verificação de resultados |
| Event Engine | Eventos e observabilidade |
| Session Engine | Histórico e retomada de sessões |
| Provider Engine | Integrações com modelos locais e remotos |
| Setup Engine | Instalação e configuração |

A interface deverá ser desacoplada do harness, permitindo interfaces desktop ou web posteriormente.

## 5. Sistema multiagente

Agentes são unidades especializadas de execução, não necessariamente modelos físicos diferentes.

Cada agente deverá possuir:

- Identidade.
- Especialidade.
- System prompt.
- Modelos compatíveis.
- Ferramentas autorizadas.
- Permissões.
- Estratégia de recuperação de contexto.
- Schema de entrada e saída.
- Critérios de validação.
- Limites de execução.
- Estratégia de escalonamento.
- Histórico de desempenho.

O catálogo deverá ser extensível sem alteração do núcleo.

### 5.1. Agentes de inteligência e coordenação

| Agente | Responsabilidade |
|---|---|
| Orchestrator | Coordenar operações |
| Router | Identificar intenção |
| Planner | Decompor tarefas |
| Strategist | Elaborar estratégias |
| Scheduler | Organizar dependências |
| Evaluator | Avaliar qualidade |
| Critic | Questionar resultados |
| Synthesizer | Consolidar resultados |

### 5.2. Agentes de contexto

| Agente | Responsabilidade |
|---|---|
| Explorer | Explorar ambientes e diretórios |
| Scanner | Mapear arquivos |
| Code Scanner | Analisar código-fonte |
| Indexer | Indexar conteúdos |
| Contextualizer | Construir contexto |
| Dependency Mapper | Identificar dependências |
| Retriever | Recuperar informações |
| Summarizer | Compactar conteúdos |
| Memory Agent | Organizar memórias |
| Knowledge Agent | Manter conhecimento estruturado |

### 5.3. Agentes de desenvolvimento

| Agente | Responsabilidade |
|---|---|
| Architect | Arquitetura de software |
| Developer | Implementação |
| Frontend | Desenvolvimento frontend |
| Backend | Desenvolvimento backend |
| Debugger | Investigação de bugs |
| Reviewer | Revisão de código |
| Tester | Testes |
| Refactorer | Refatoração |
| Security | Segurança |
| Database | Bancos de dados |
| DevOps | Infraestrutura |
| Git | Versionamento |
| Documenter | Documentação técnica |

### 5.4. Agentes operacionais

| Agente | Responsabilidade |
|---|---|
| Terminal | Operações no sistema |
| Filesystem | Manipulação de arquivos |
| Browser | Navegação |
| Researcher | Pesquisa |
| Web Extractor | Extração de conteúdo web |
| Data Analyst | Análise de dados |
| Spreadsheet | Planilhas |
| Document | Documentos |
| Writer | Produção textual |
| Translator | Tradução |
| Automation | Construção de automações |
| Integration | Integrações externas |

O catálogo representa a visão funcional do produto, não uma obrigação de criar todos os agentes no primeiro MVP.

Novas especialidades poderão ser adicionadas através de arquivos de configuração ou plugins.

**Implementado (ADR 0004 e ADR 0011):** agentes em `agents/*.md` (embutidos) e `~/.sime/agents/*.md` (do usuário): explorer, developer, debugger, reviewer, tester, documenter, researcher, analyst, automator e o `contextualizer` (Contextualizer da §5.2), interno, chamado só pela ferramenta `gather_context`. Planner e avaliador são papéis internos em `prompts/`. A conversa principal tem dois modos (`harness.mode` na config): `orchestrator`, um orquestrador enxuto com `gather_context`, `delegate_task`, `run_plan`, `remember` e `recall` que responde conversa simples direto, junta contexto pelo `contextualizer` e delega o trabalho aos especialistas; e `single`, a conversa com todas as ferramentas e a equipe no prompt (ADR 0004). O padrão é `single`: na primeira comparação o `orchestrator` acertou menos (ADR 0011, Resultados).

## 6. Model Manager

O sistema deverá suportar três formas de especialização:

1. Modelo compartilhado com pré-prompts diferentes.
2. Modelo base com adaptadores LoRA.
3. Modelos independentes especializados.

A estratégia será selecionada com base em benchmarks.

### 6.1. Classes de modelos

| Classe | Aplicação |
|---|---|
| 1B–2B | Classificação, extração e operações simples |
| 3B–4B | Contextualização e execução especializada |
| 7B–8B | Implementações mais complexas |
| Embeddings | Pesquisa semântica |
| Cloud | Planejamento complexo e escalonamento |

Os tamanhos são classes experimentais, não requisitos fixos.

### 6.2. Gerenciamento de recursos

O Model Manager deverá:

- Detectar recursos disponíveis.
- Armazenar pesos no SSD.
- Carregar modelos sob demanda.
- Compartilhar modelos entre agentes.
- Reutilizar pesos carregados.
- Descarregar modelos ociosos.
- Gerenciar KV Cache.
- Ajustar janelas de contexto.
- Controlar concorrência.
- Evitar falta de memória.
- Utilizar CPU e RAM como fallback.
- Medir velocidade e consumo.
- Selecionar quantizações adequadas.

Em uma GPU de 4 GB (alvo de referência), a execução será inicialmente sequencial, com paralelismo permitido somente quando houver recursos suficientes.

### 6.3. Ciclo de vida implementado

Decidido pelo dono e detalhado em `docs/decisions/0008-ciclo-de-vida-do-modelo.md`:

- **Um servidor de chat por máquina.** Todas as telas do sime usam o mesmo `llama-server`, registrado em `~/.sime/run` (servidor, trava, uma lease por tela e a fila). O servidor sobe destacado do terminal; só a última tela a sair o desliga (Ctrl+C, `/exit`, SIGTERM ou SIGHUP de terminal fechado). Quem desliga (e salva o slot) é um processo do sime solto do terminal, que espera a tela sair: o terminal volta na hora e nada fica órfão. Lease, trava e ticket de processo morto são descartados.
- **Fila justa.** Cada turno local pega um ticket por ordem de chegada; com 1 slot (padrão) só um turno por vez usa o servidor, e a tela que espera mostra a posição.
- **Paralelismo opcional.** `localModel.parallelSlots` (1 a 4, padrão 1, `sime parallel <n>`) sobe o servidor com `-np N` e `-c` vezes N (cada pedido com a janela inteira). Só é aceito se a VRAM livre (ou a RAM, sem GPU) comporta, com a folga; nunca aumenta sozinho.
- **Repouso.** Sem turno em andamento (contado desde a busca de contexto, antes da fila) e sem digitação por `localModel.idleUnloadSeconds` (padrão 30), o servidor de chat é descarregado. A tela avisa que a pessoa começou a digitar (`Harness.notifyUserActivity`), o que zera o relógio e carrega o modelo em segundo plano.
- **Janela longa.** O mesmo arquivo recarregado com o KV na RAM quando o passo não cabe na janela normal. A troca vale para todas as telas, por isso só acontece quando nenhuma outra tela está no meio de um turno; enquanto isso, a janela longa já carregada também atende pedidos normais. O provedor de cada tela relê o endereço do servidor antes de cada pedido.
- **Cache do prompt no disco.** Decidido pelo dono e detalhado em `docs/decisions/0009-cache-do-prompt.md`. O estado do slot do servidor de chat é salvo por conversa (`~/.sime/cache/prompt`) antes de o servidor sair (repouso, troca de modo, última tela) e quando outra conversa assume o slot, e é restaurado antes do próximo pedido daquela conversa; ficam as 5 conversas mais recentes, com teto total de `localModel.promptCacheMaxGiB` (padrão 3 GiB). O prefixo fixo (ferramentas e prompt do sistema do projeto) é aquecido uma vez, em segundo plano quando a pessoa começa a digitar, e restaurado ao começar uma conversa nova. Restauração que falha vira releitura, sem erro. Só com 1 slot e fora da janela longa.
- **Embeddings.** Servidor também compartilhado entre as telas. Acima de 4 GB de VRAM roda com todas as camadas na GPU e a janela do chat no setup desconta essa VRAM; com 4 GB ou menos, 100% na CPU. O chat tem prioridade: se ele precisa subir e não cabe, os embeddings voltam para a CPU entre lotes, sem perder trabalho. Na CPU, o embedding usa no máximo 1/4 dos núcleos lógicos (mínimo 2), e a indexação de qualquer tela pausa entre lotes enquanto um turno do chat local estiver em andamento na máquina.

## 7. Context Engine

O Context Engine é um componente central do sime.

O objetivo é fornecer contexto amplo e preciso sem exigir que todos os agentes recebam todos os dados disponíveis.

O sistema deverá construir uma representação persistente do ambiente computacional autorizado.

### 7.1. Tipos de contexto

- Global: preferências e informações do usuário.
- Environment: hardware, sistema e ferramentas instaladas.
- Workspace: diretórios e ambientes autorizados.
- Project: projetos e suas características.
- Repository: código, dependências e histórico.
- File: conteúdo e metadados.
- Session: conversa atual.
- Historical: sessões anteriores.
- Agent: especialidade e instruções.
- Task: objetivo, restrições e informações relevantes.
- Execution: comandos, alterações e resultados.
- External: informações provenientes de MCP, APIs e pesquisas.

### 7.2. Construção de conhecimento

O sistema deverá combinar técnicas determinísticas e modelos locais.

- Tree-sitter para análise sintática.
- LSP para símbolos, tipos e referências.
- Ripgrep para pesquisa textual.
- Embeddings para pesquisa semântica.
- Git para alterações e histórico.
- Hashes para identificação de mudanças.
- Grafos de dependências.
- Resumos hierárquicos.
- Metadados estruturados.
- Indexação incremental.
- Monitoramento de arquivos.
- Recuperação híbrida.

Os agentes de contexto deverão trabalhar predominantemente de forma local.

O Opus não deverá ser responsável pelo escaneamento integral dos projetos.

### 7.3. Context Pipeline

O contexto deverá ser processado em etapas:

1. Discovery.
2. Extraction.
3. Classification.
4. Indexing.
5. Relationship mapping.
6. Summarization.
7. Storage.
8. Retrieval.
9. Ranking.
10. Context assembly.
11. Validation.

Toda informação recuperada deverá manter referências à fonte original, incluindo caminhos, versões e posições quando aplicável.

### 7.4. Context Budget

Cada execução deverá possuir um orçamento de contexto baseado na capacidade do modelo.

O Context Engine deverá:

- Priorizar informações relevantes.
- Remover duplicidades.
- Recuperar arquivos sob demanda.
- Compactar conversas extensas.
- Manter referências aos dados originais.
- Evitar perda de decisões importantes.
- Detectar informações desatualizadas.
- Permitir expansão progressiva do contexto.

O conhecimento disponível poderá ser muito maior que a janela de contexto individual de qualquer modelo.

O contexto recuperado para cada mensagem do usuário fica junto dela no histórico enviado ao modelo, também nos turnos seguintes (ADR 0009): assim o prompt de um turno começa exatamente com o texto do anterior e o servidor local não relê a conversa. Quando o histórico passa do orçamento, os contextos das mensagens antigas saem de uma vez, da mais antiga para a mais nova, até o histórico ocupar metade do orçamento, e o corte fica guardado no histórico (o prompt muda uma vez, não a cada turno); se ainda não couber, encolhem as saídas antigas de ferramenta e por último saem os turnos mais antigos. O contexto da mensagem atual nunca sai.

## 8. Memória persistente

A memória deverá sobreviver ao encerramento do chat.

O sime deverá armazenar:

- Preferências.
- Conversas.
- Decisões.
- Conhecimento de projetos.
- Arquiteturas.
- Padrões de desenvolvimento.
- Histórico de tarefas.
- Resultados de execução.
- Erros e soluções.
- Aprendizados de agentes.
- Métricas de desempenho.

As memórias deverão ser separadas por escopo e workspace.

O sistema deverá distinguir fatos confirmados, inferências, informações temporárias e informações desatualizadas.

O usuário deverá conseguir consultar, editar e excluir memórias.

## 9. Agent Harness e ciclo de execução

O harness deverá implementar um ciclo de execução baseado em eventos e tarefas verificáveis.

Fluxo:

1. Receber mensagem.
2. Recuperar contexto.
3. Identificar intenção.
4. Selecionar estratégia.
5. Criar plano.
6. Dividir em tarefas.
7. Selecionar agentes.
8. Preparar contextos individuais.
9. Executar ferramentas.
10. Validar resultados.
11. Corrigir ou escalonar falhas.
12. Consolidar resposta.
13. Atualizar conhecimento.
14. Retornar resultado ao chat.

Deverá suportar:

- Delegação entre agentes.
- Grafos de tarefas (DAG).
- Dependências.
- Mensagens estruturadas.
- Checkpoints.
- Retries.
- Cancelamento.
- Retomada.
- Limites de recursão.
- Limites de recursos.
- Execução sequencial e paralela.

**Implementado (ADR 0004 e ADR 0011):** no modo `orchestrator`, a mensagem do usuário vai ao orquestrador sem contexto recuperado e sem a visão do projeto no prompt. `gather_context` roda o `contextualizer` (só leitura, até 8 passos, com a recuperação automática de ~1,5 mil tokens como material inicial), que devolve um dossiê em seções fixas (resposta direta, fatos com `caminho:linha`, trechos essenciais, relações, lacunas; teto ~2 mil tokens). O último dossiê do turno vai sozinho junto de cada `delegate_task` e de cada tarefa do `run_plan` desse turno. Especialistas recebem a tarefa, o dossiê e a própria recuperação (~1,5 mil tokens) e usam as ferramentas do allowlist; profundidade: orquestrador 0, `contextualizer` e especialistas 1, sem delegar. Cada agente tem prefixo estável (prompt e ferramentas), aquecido e salvo pelo cache do prompt (ADR 0009): trocar de agente salva a conversa e restaura o prefixo do agente. Validação, retries e escalonamento seguem no `run_plan` e no `delegate_task` (ADR 0004 e 0005).

## 10. Escalonamento

O sime deverá operar em diferentes níveis de inteligência.

- Nível 0: ferramentas determinísticas.
- Nível 1: pequenos modelos locais.
- Nível 2: modelos locais superiores.
- Nível 3: modelos remotos econômicos (fora do escopo por ora).
- Nível 4: modelos de alta capacidade, como Claude Opus.

Escada implementada (Fase 4): o agente tenta no modelo local principal; se a validação reprovar, tenta de novo com o motivo; depois sobe para o modelo local forte (quando configurado) e, por fim, para o Opus, que exige consentimento de envio à nuvem uma vez por sessão (ou permissão "sempre" no workspace).

Por decisão do dono, o único modelo remoto disponível é o Claude Opus, usado para programação. A chave de API da Anthropic é pedida na primeira inicialização. O Provider Engine continua plugável (§12), mas nenhum outro provedor remoto entra sem decisão nova.

O Opus deverá atuar principalmente como estrategista, arquiteto ou resolvedor de problemas complexos.

Sua utilização não deverá ser obrigatória para todas as mensagens.

Tarefas operacionais deverão ser delegadas aos agentes locais sempre que viável.

O escalonamento deverá considerar complexidade, resultados de validação, tentativas anteriores, latência, custo e políticas de privacidade.

## 11. Ferramentas

O harness deverá oferecer capacidades extensíveis para:

- Leitura e escrita de arquivos.
- Pesquisa em diretórios.
- Edição por patches.
- Terminal.
- Git.
- Navegação web.
- Pesquisa na internet.
- Banco de dados.
- Processamento de documentos.
- Planilhas.
- APIs externas.
- MCP.
- Recuperação de contexto.
- Memória.
- Delegação.
- Validação.

As ferramentas deverão possuir schemas estruturados, tratamento de erros, logs e permissões independentes.

## 12. Arquitetura de plugins

O sime deverá pesquisar e avaliar uma arquitetura inspirada no princípio Everything is a Plugin.

Componentes potencialmente extensíveis:

- Agentes.
- Modelos.
- Provedores.
- Ferramentas.
- Indexadores.
- Memórias.
- Validadores.
- Políticas.
- Interfaces.
- Estratégias de orquestração.

Plugins deverão possuir contratos definidos, versionamento, ciclo de vida e permissões.

A arquitetura deverá permitir substituição de componentes sem reconstrução integral do sistema.

## 13. Sessões e eventos

O Session Engine deverá utilizar um registro persistente de eventos.

Eventos relevantes:

- session.created
- user.message
- context.retrieved
- plan.created
- task.created
- agent.started
- model.loaded
- model.unloaded
- tool.called
- tool.completed
- approval.requested
- validation.completed
- task.completed
- task.failed
- model.escalated
- assistant.message
- memory.updated

Também existem `context.retrieved` (referências e texto do contexto entregue ao modelo, com segredos mascarados; o texto permite ao `/resume` reconstruir o mesmo prompt), `index.progress` (só na tela, não persistido), `approval.resolved`, `turn.cancelled` e `turn.failed`. Só para a tela, sem persistir: `model.loading` (o modelo local está subindo), `assistant.reasoning.delta` (raciocínio em streaming; o local roda sem raciocínio e, se mandar, só vai para a tela) e `turn.activity` (fase do turno: na fila, buscando contexto, aguardando o modelo, lendo o pedido (prefill do servidor local, com porcentagem), raciocinando, escrevendo, executando ferramenta, aguardando aprovação e pronto). `model.loading`, `model.loaded` e `model.unloaded` trazem o motivo legível e também chegam quando outra tela do sime muda o servidor compartilhado.

O registro deverá permitir reconstruir execuções, investigar falhas e retomar sessões.

Informações sensíveis deverão ser protegidas ou omitidas dos logs.

## 14. Segurança e permissões

O sime poderá acessar arquivos Linux e Windows pelo WSL, dentro dos limites autorizados.

Requisitos:

- Permissões por workspace.
- Permissões por agente.
- Permissões por ferramenta.
- Sandbox de execução.
- Aprovação de operações sensíveis.
- Proteção de credenciais.
- Controle de acesso à rede.
- Controle de envio de dados à nuvem.
- Proteção contra prompt injection.
- Registro de alterações.
- Prevenção de operações destrutivas não autorizadas.
- Possibilidade de isolamento de ambientes.

Agentes não deverão executar comandos arbitrários fora das políticas estabelecidas pelo harness.

## 15. Pesquisa e referências obrigatórias

Antes de implementar componentes complexos, pesquisar soluções existentes, identificar possibilidades de reutilização e evitar reinventar funcionalidades maduras.

### DeepSeek Harness

Referência prioritária:

https://github.com/deepseek-ai/deepseek-harness

O projeto utiliza TypeScript, Cordis, arquitetura orientada a plugins e licença MIT.

Componentes a estudar:

- Agent Loop.
- Subagents.
- Tool Registry.
- System Prompt Assembly.
- Session Store.
- Event System.
- Model Adapters.
- Plugin Manager.
- Profiles e Bundles.
- Sandbox.
- Approval Policies.
- Context Compaction.
- Streaming.
- SDK.
- Agent Communication.
- Cancellation and Recovery.

Documentação:

- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/development.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md

Avaliar três possibilidades:

1. Utilizar o DeepSeek Harness como base.
2. Reutilizar componentes específicos.
3. Implementar uma arquitetura própria inspirada em suas soluções.

O projeto está em developer preview e não passou por auditoria de segurança, conforme sua documentação. A reutilização deverá considerar estabilidade, dependências, licenças e compatibilidade com a proposta local-first.

### Outras referências para pesquisa

| Projeto | Objetivo do estudo |
|---|---|
| OpenAI Codex CLI | Experiência CLI, ferramentas e permissões |
| Claude Code | Experiência conversacional e gestão de contexto |
| OpenCode | CLI e independência de provedores |
| llama.cpp | Inferência local e gerenciamento de modelos |
| Ollama | Instalação e distribuição de modelos |
| Aider | Edição de código e contexto de repositórios |
| LangGraph | Grafos de execução |
| MCP | Padronização de ferramentas |
| Tree-sitter | Análise estrutural |
| Cordis | Arquitetura extensível por plugins |

A pesquisa deverá resultar em documentos técnicos e decisões arquiteturais registradas no repositório.

## 16. Definição da stack

Stack definida na Fase 0 (detalhes e motivos em `docs/decisions/0001-arquitetura-e-stack.md`):

| Camada | Tecnologia |
|---|---|
| Harness | TypeScript + Bun (Node 24 como plano B) |
| CLI | Ink, desacoplado do harness por eventos |
| Runtime local | llama.cpp (`llama-server`, router de modelos); vLLM fora do MVP |
| Persistência | SQLite |
| Busca | FTS5 + sqlite-vec, fusão RRF; LanceDB como saída |
| Análise de código | Grafo de código interno com Tree-sitter, no estilo do codebase-memory-mcp |
| Eventos | Event bus próprio |
| Configuração | YAML / JSON |
| Plugins | Registry tipado próprio com manifesto, sem Cordis |
| Integrações | MCP |
| Modelos | GGUF / LoRA; base Qwen3.5-4B (4 GB) e Qwen3.5-9B (6 GB) |
| Nuvem | Somente Claude Opus (Anthropic) |

Priorizar reutilização, desempenho, facilidade de instalação e manutenção.

## 17. Estrutura inicial do repositório

```text
sime/
├── src/
│   ├── cli/
│   ├── harness/
│   ├── agents/
│   ├── orchestrator/
│   ├── models/
│   ├── providers/
│   ├── context/
│   ├── memory/
│   ├── tools/
│   ├── plugins/
│   ├── tasks/
│   ├── permissions/
│   ├── validation/
│   ├── sessions/
│   ├── events/
│   └── setup/
├── agents/
├── prompts/
├── plugins/
├── scripts/
├── benchmarks/
├── tests/
├── docs/
│   ├── research/
│   ├── architecture/
│   └── decisions/
├── SPEC.md
├── AGENTS.md
└── README.md
```

Estrutura de dados locais:

```text
~/.sime/
├── config/
├── models/
├── adapters/
├── agents/
├── plugins/
├── workspaces/
├── knowledge/
├── memory/
├── sessions/
├── cache/          # downloads/ e prompt/ (estado salvo do slot do llama-server, ADR 0009)
├── logs/
└── run/
```

## 18. Roadmap

### Fase 0 — Research

- Estudar DeepSeek Harness.
- Estudar Codex CLI e outros harnesses.
- Analisar runtimes locais.
- Avaliar componentes reutilizáveis.
- Realizar benchmarks iniciais.
- Definir arquitetura e stack.

### Fase 1 — Foundation

Concluída em 10/12/2026 (ver `docs/decisions/0002-fundacao-fase-1.md`).

- Instalador.
- Setup automático.
- Detecção de hardware.
- Runtime local.
- Chat interativo.
- Sessões persistentes.
- Ferramentas básicas.

### Fase 2 — Context Engine

Concluída em 10/12/2026 (ver `docs/decisions/0003-context-engine-fase-2.md`).

- Discovery.
- Scanner.
- Indexação (escopo inicial: código, Markdown e PDF; DOCX desde o ADR 0007).
- Grafo de código interno (Tree-sitter), no estilo do codebase-memory-mcp.
- Recuperação híbrida.
- Contexto hierárquico.
- Memória de projetos.

### Fase 3 — Multiagent

Concluída em 10/12/2026 (ver `docs/decisions/0004-multiagente-fase-3.md`).

- Agent Engine.
- Catálogo de agentes.
- Delegação.
- Ferramentas.
- Permissões.
- Validação.
- Task Engine.

### Fase 4 — Hybrid Intelligence

Concluída em 10/12/2026 (ver `docs/decisions/0005-inteligencia-hibrida-fase-4.md`). "Outros provedores" ficou só como porta plugável: por decisão do dono, nenhum remoto além do Opus.

- Integração com Opus.
- Outros provedores.
- Escalonamento.
- Seleção dinâmica de modelos.
- Gerenciamento de VRAM.

### Fase 5 — General Purpose

Concluída em 10/12/2026 (ver `docs/decisions/0006-uso-geral-fase-5.md`): web com guarda SSRF e busca via SearXNG, planilhas CSV/TSV, agentes researcher, analyst e automator, e cliente MCP stdio próprio. Depois, com os pacotes decididos pelo dono (ver `docs/decisions/0007-documentos-e-navegador.md`): leitura e escrita de XLSX e DOCX, navegador sem janela (`web_browse`, Chromium instalado pelo setup e atrás de um proxy com a guarda SSRF) e janela longa de 256k com 32 GB de RAM.

- Desenvolvimento de software.
- Documentos.
- Planilhas.
- Pesquisa.
- Navegação.
- Automação.
- MCP.

### Fase 6 — Optimization

- LoRA.
- Paralelismo controlado.
- Otimização de contexto.
- Benchmarks contínuos.
- Seleção inteligente de agentes.
- Redução de custos.

## 19. Benchmarks

Comparar diferentes estratégias:

- Modelo local individual.
- Modelo compartilhado por vários agentes.
- Modelos independentes especializados.
- Modelos com LoRA.
- Cadeias multiagente.
- Modelo remoto individual.
- Arquitetura híbrida.

Métricas:

- Taxa de sucesso.
- Qualidade.
- Latência.
- Tokens locais e remotos.
- Custo financeiro.
- Consumo de VRAM.
- Consumo de RAM.
- Taxa de escalonamento.
- Retries.
- Erros de ferramentas.
- Qualidade do contexto recuperado.

Os benchmarks deverão determinar se a arquitetura multiagente entrega benefícios reais em comparação com um modelo individual.

**Implementado (ADR 0010):** `sime bench [--strategy <nome>] [--tasks <filtro>] [--repeat N]` roda tarefas declarativas (`bench/tasks/*.yaml`) em cópias descartáveis de fixtures TypeScript e Python (`bench/fixtures`), pela interface `Harness` e pelos eventos, com aprovação automática só dentro da cópia e sem nuvem (chamada remota é recusada e reprova a rodada). Mede, por tarefa e no total: sucesso pelas verificações automáticas, tempo de parede, tempo até a primeira resposta, passos de modelo, chamadas e erros de ferramenta, delegações, escalonamentos, falhas de validação e os tokens do llama-server (`prompt_n`, `cache_n`, `predicted_n`). Grava `bench/results/<data>-<estratégia>.json`. Estratégias: `single` (conversa com todas as ferramentas) e `orchestrator` (ADR 0011); novas estratégias entram pelo registro em `src/bench/strategies.ts`. Ainda não medidos: qualidade além de passa ou não passa, VRAM e RAM, custo remoto e o Opus sozinho (§19.1).

### 19.1. Meta de qualidade

A meta do projeto é chegar perto da qualidade do Claude Opus usando vários modelos menores especializados que rodem em 4 GB de VRAM, escalonando para o Opus só quando necessário. A meta é expressa como "X% da taxa de sucesso do Opus a Y% do custo remoto" e medida num conjunto de tarefas próprio, comparando o sime com o Opus sozinho nas mesmas tarefas. A curva de sucesso contra fração escalonada orienta o escalonamento (§10) e a especialização (§6). A pesquisa da Fase 0 (`docs/research/local-inference.md` §4) não encontrou evidência pública de paridade com o Opus usando só modelos de 4 GB em tarefas abertas.

## 20. Critérios de aceitação do MVP

- Configuração inicial através de sime setup.
- Abertura do chat através de sime.
- Inicialização automática do runtime.
- Carregamento automático de modelos.
- Execução em hardware de referência com 4 GB de VRAM.
- Acesso autorizado ao filesystem.
- Execução de ferramentas.
- Recuperação de contexto persistente.
- Delegação automática de tarefas.
- Agentes especializados configuráveis.
- Validação de resultados.
- Retomada de sessões.
- Escalonamento opcional para a nuvem.
- Nenhuma necessidade de gerenciamento manual de agentes durante o uso normal.

## 21. Visão final

O sime deverá funcionar como uma infraestrutura pessoal de inteligência artificial.

O usuário conversa com uma única entidade, enquanto internamente uma equipe de agentes especializados compreende o ambiente, recupera conhecimento, planeja, executa, valida e aprende.

A complexidade deverá permanecer dentro do harness, não na experiência do usuário.
