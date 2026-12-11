import type { SimePaths } from "../config/paths.ts";
import { createInstanceLease, type InstanceLease } from "../models/instance-lease.ts";
import { systemProcessOps } from "../models/process-identity.ts";
import { createRunRegistry, type RunRegistry } from "../models/run-registry.ts";

/** Esta tela do sime no estado compartilhado de `~/.sime/run` (ADR 0008). */
export type RunInstance = Readonly<{
  registry: RunRegistry;
  lease: InstanceLease;
  /** Apaga a lease: depois disso a tela não conta mais como "em uso". */
  close: () => void;
}>;

export function openRunInstance(paths: SimePaths): RunInstance {
  const registry = createRunRegistry({ dir: paths.run, processes: systemProcessOps() });
  const lease = createInstanceLease(registry, Date.now);
  return { registry, lease, close: lease.close };
}
