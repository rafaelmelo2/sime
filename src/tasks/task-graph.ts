import type { PlannedTask, TaskPlan } from "../agents/types.ts";

function assertUniqueIds(tasks: readonly PlannedTask[]): void {
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) throw new Error(`Plano inválido: id "${task.id}" repetido.`);
    seen.add(task.id);
  }
}

function assertDependenciesExist(tasks: readonly PlannedTask[]): void {
  const ids = new Set(tasks.map((task) => task.id));
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (dependency === task.id)
        throw new Error(`Plano inválido: tarefa "${task.id}" depende dela mesma.`);
      if (!ids.has(dependency))
        throw new Error(
          `Plano inválido: tarefa "${task.id}" depende de "${dependency}", que não existe. Ids: ${[...ids].join(", ")}.`,
        );
    }
  }
}

function assertAgentsKnown(tasks: readonly PlannedTask[], knownAgents: readonly string[]): void {
  for (const task of tasks) {
    if (!knownAgents.includes(task.agent))
      throw new Error(
        `Plano inválido: tarefa "${task.id}" usa o agente "${task.agent}". Conhecidos: ${knownAgents.join(", ")}.`,
      );
  }
}

/** Ordem de Kahn estável: entre tarefas prontas, vale a ordem do planner. Vazio se há ciclo. */
function sortTasks(tasks: readonly PlannedTask[]): PlannedTask[] {
  const done = new Set<string>();
  const ordered: PlannedTask[] = [];
  while (ordered.length < tasks.length) {
    const next = tasks.find(
      (task) => !done.has(task.id) && task.dependsOn.every((id) => done.has(id)),
    );
    if (!next) return ordered;
    done.add(next.id);
    ordered.push(next);
  }
  return ordered;
}

function assertNoCycle(tasks: readonly PlannedTask[]): void {
  const sorted = new Set(sortTasks(tasks).map((task) => task.id));
  const stuck = tasks.filter((task) => !sorted.has(task.id)).map((task) => task.id);
  if (stuck.length > 0)
    throw new Error(`Plano inválido: ciclo de dependências entre ${stuck.join(", ")}.`);
}

export function validatePlan(plan: TaskPlan, knownAgents: readonly string[]): void {
  assertUniqueIds(plan.tasks);
  assertDependenciesExist(plan.tasks);
  assertAgentsKnown(plan.tasks, knownAgents);
  assertNoCycle(plan.tasks);
}

export function topologicalOrder(plan: TaskPlan): readonly PlannedTask[] {
  const ordered = sortTasks(plan.tasks);
  if (ordered.length < plan.tasks.length)
    throw new Error("Plano inválido: ciclo de dependências; chame validatePlan antes.");
  return ordered;
}
