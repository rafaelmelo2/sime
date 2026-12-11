import { join } from "node:path";
import { createInstanceLease } from "../../src/models/instance-lease.ts";
import type { LlamaServer, LlamaServerOptions } from "../../src/models/llama-server.ts";
import type { ProcessOps } from "../../src/models/process-identity.ts";
import { createRunRegistry } from "../../src/models/run-registry.ts";
import { makeWorkspace } from "../helpers.ts";

/**
 * Várias "telas do sime" no mesmo processo de teste: cada uma tem um pid falso, e os
 * processos vivos (instâncias e servidores) ficam num conjunto que o teste controla.
 */
export function createRunWorld() {
  const dir = join(makeWorkspace(), "run");
  const alive = new Set<number>();
  const clock = { now: 1_000_000 };
  const started: LlamaServerOptions[] = [];
  /** Roda no meio do `terminate`, para o teste abrir uma janela de corrida. */
  const hooks: { onTerminate?: () => Promise<void> } = {};
  let nextServerPid = 90_000;

  function processesFor(pid: number): ProcessOps {
    alive.add(pid);
    return {
      self: { pid, startTicks: null },
      identify: (target) => ({ pid: target, startTicks: null }),
      isAlive: (identity) => alive.has(identity.pid),
      terminate: async (identity) => {
        const hook = hooks.onTerminate;
        hooks.onTerminate = undefined;
        await hook?.();
        alive.delete(identity.pid);
      },
    };
  }

  function instance(pid: number) {
    const registry = createRunRegistry({ dir, processes: processesFor(pid) });
    const lease = createInstanceLease(registry, () => clock.now);
    return { pid, registry, lease };
  }

  async function startServer(options: LlamaServerOptions): Promise<LlamaServer> {
    const pid = nextServerPid++;
    alive.add(pid);
    started.push(options);
    options.onSpawn?.(pid);
    await Bun.sleep(2);
    const modelId = options.modelPath.split("/").pop()?.replace(".gguf", "") ?? "";
    return {
      baseUrl: `http://127.0.0.1:${pid}`,
      modelId,
      pid,
      stop: async () => {
        alive.delete(pid);
      },
    };
  }

  /** Servidores vivos entre os que os testes subiram. */
  function runningServers(): number {
    return [...alive].filter((pid) => pid >= 90_000).length;
  }

  return { dir, alive, clock, started, hooks, instance, startServer, runningServers };
}
