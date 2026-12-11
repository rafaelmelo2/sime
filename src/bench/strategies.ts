import { assembleHarness } from "../app/assemble-harness.ts";
import { startContextRuntime } from "../app/context-runtime.ts";
import { createManagedProviders } from "../app/model-manager-runtime.ts";
import type { RunInstance } from "../app/run-instance.ts";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, HarnessMode, SimeConfig } from "../config/schema.ts";
import type { Harness } from "../harness/types.ts";
import type { ModelManager } from "../models/model-manager.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";

/**
 * O que toda estratégia recebe: caminhos com sessões, memória, índice, permissões e agentes
 * isolados numa pasta do benchmark; config com a nuvem negada; credencial falsa; e o Model
 * Manager já com o modelo carregado, compartilhado entre as tarefas.
 */
export type BenchEnvironment = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  credentials: Credentials;
  manager: ModelManager;
  instance: RunInstance;
}>;

export type StrategyHarness = Readonly<{
  harness: Harness;
  /** Fecha o que a estratégia abriu para a tarefa (índice, sessões); o modelo fica. */
  close: () => Promise<void>;
}>;

/**
 * Ponto de extensão do benchmark. Uma estratégia monta, para cada tarefa, um `Harness` sobre
 * a cópia do fixture; o executor só manda a mensagem pela interface `Harness` e mede pelos
 * eventos. Para comparar uma arquitetura nova (ex.: `orchestrator`, orquestrador enxuto mais
 * especialistas), crie a função que a monta, registre-a em `STRATEGIES` e garanta que ela
 * emita os mesmos eventos: `usage.recorded` por passo de modelo (inclusive dos especialistas),
 * `tool.called`/`tool.completed`, `agent.started` por delegação e `assistant.message` com a
 * resposta final da conversa principal.
 */
export type BenchStrategy = Readonly<{
  name: string;
  description: string;
  createHarness: (env: BenchEnvironment, workspace: string) => Promise<StrategyHarness>;
}>;

/** Monta o harness da tela com `harness.mode` fixado pela estratégia. */
function harnessWithMode(mode: HarnessMode): BenchStrategy["createHarness"] {
  return async (env, workspace) => {
    const config: SimeConfig = { ...env.config, harness: { mode } };
    const context = await startContextRuntime({
      paths: env.paths,
      config,
      workspace,
      instance: env.instance,
      watch: "off",
    });
    const sessionStore = createSqliteSessionStore(env.paths.sessionsDb);
    const harness = await assembleHarness({
      paths: env.paths,
      config,
      credentials: env.credentials,
      workspace,
      localProviders: createManagedProviders(env.manager),
      context,
      sessionStore,
      modelLifecycle: {
        beginTurn: env.manager.beginTurn,
        pauseTurn: env.manager.pauseTurn,
        notifyActivity: env.manager.notifyActivity,
        setConversation: env.manager.setConversation,
      },
    });
    return {
      harness,
      close: async () => {
        await harness.shutdown();
        await context.stop();
        sessionStore.close();
      },
    };
  };
}

/** A conversa principal com todas as ferramentas e a equipe no prompt (ADR 0004). */
const singleStrategy: BenchStrategy = {
  name: "single",
  description: "conversa principal com todas as ferramentas (ADR 0004)",
  createHarness: harnessWithMode("single"),
};

/** Orquestrador enxuto, `contextualizer` e especialistas (ADR 0011). */
const orchestratorStrategy: BenchStrategy = {
  name: "orchestrator",
  description: "orquestrador enxuto, dossiê do contextualizer e especialistas (ADR 0011)",
  createHarness: harnessWithMode("orchestrator"),
};

export const STRATEGIES: ReadonlyMap<string, BenchStrategy> = new Map(
  [singleStrategy, orchestratorStrategy].map((strategy) => [strategy.name, strategy]),
);

export function findStrategy(name: string): BenchStrategy {
  const strategy = STRATEGIES.get(name);
  if (strategy) return strategy;
  const known = [...STRATEGIES.keys()].join(", ");
  throw new Error(`Estratégia desconhecida: "${name}"; disponíveis: ${known}.`);
}
