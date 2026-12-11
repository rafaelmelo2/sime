import { describe, expect, test } from "bun:test";
import {
  type ActivityState,
  activityLine,
  createActivityState,
  finishedTurnSummary,
  modelStatus,
  reasoningTail,
  reduceActivity,
} from "../../src/cli/activity-state.ts";
import type { SimeEvent } from "../../src/events/types.ts";

function run(events: Array<[SimeEvent, number]>): ActivityState {
  return events.reduce(
    (state, [event, at]) => reduceActivity(state, event, at),
    createActivityState(),
  );
}

const line = (state: ActivityState, now: number, pending = 0) =>
  activityLine(
    state,
    Array.from({ length: pending }, (_, index) => ({
      callId: String(index),
      tool: "read_file",
      summary: `Ler a${index}.ts`,
      isNested: false,
    })),
    false,
    now,
  )?.text;

describe("linha de atividade", () => {
  test("fases viram palavras com os segundos da fase atual", () => {
    const start = run([[{ type: "user.message", text: "oi" }, 1000]]);
    expect(line(start, 4000)).toBe("Pensando · 3s");
    const phase = (p: "responding" | "running-tool" | "retrieving-context", message = "") =>
      reduceActivity(start, { type: "turn.activity", phase: p, message }, 2000);
    expect(line(phase("responding"), 9000)).toBe("Escrevendo · 7s");
    expect(line(phase("retrieving-context"), 1000)).toBe("Buscando contexto do projeto · 0s");
    expect(line(phase("running-tool"), 3000, 1)).toBe("Executando: Ler a0.ts · 1s");
    expect(line(phase("running-tool"), 3000, 3)).toBe("Executando 3 ferramentas · 1s");
    const reading = reduceActivity(
      start,
      { type: "turn.activity", phase: "reading-prompt", message: "Lendo o pedido · 40%" },
      5000,
    );
    const later = reduceActivity(
      reading,
      { type: "turn.activity", phase: "reading-prompt", message: "Lendo o pedido · 80%" },
      9000,
    );
    // Atualização da mesma fase não zera o relógio dela.
    expect(line(later, 12_000)).toBe("Lendo o pedido · 80% · 7s");
  });

  test("fila do modelo mostra a mensagem do núcleo; carregando o modelo diz isso", () => {
    const queued = run([
      [{ type: "user.message", text: "oi" }, 0],
      [{ type: "turn.activity", phase: "queued", message: "Na fila, 1 na frente: outra tela" }, 0],
    ]);
    expect(line(queued, 2000)).toBe("Na fila, 1 na frente: outra tela · 2s");
    const loading = run([
      [{ type: "user.message", text: "oi" }, 0],
      [{ type: "model.loading", modelId: "m", contextTokens: 1, mode: "normal", reason: "" }, 0],
    ]);
    expect(line(loading, 6000)).toBe("Carregando modelo · 6s");
    // Turno longo (aprovação, fila) e a carga começou agora: linha e rodapé contam a carga.
    const lateLoad = run([
      [{ type: "user.message", text: "oi" }, 0],
      [
        { type: "model.loading", modelId: "m", contextTokens: 1, mode: "normal", reason: "" },
        216_000,
      ],
    ]);
    expect(line(lateLoad, 221_000)).toBe("Carregando modelo · 5s");
    expect(modelStatus(lateLoad, "local", "m", 221_000)).toBe("Carregando modelo · 5s");
  });

  test("aprovação espera a pessoa; subagente aparece pelo nome; idle encerra", () => {
    const state = run([
      [{ type: "user.message", text: "oi" }, 0],
      [
        {
          type: "agent.started",
          runId: "r",
          agentId: "revisor",
          task: "t",
          depth: 1,
          providerId: "p",
        },
        0,
      ],
      [{ type: "turn.activity", phase: "responding", message: "", agentRunId: "r" }, 0],
    ]);
    expect(line(state, 1000)).toBe("revisor: Escrevendo · 1s");
    expect(activityLine(state, [], true, 41_000)).toEqual({
      text: "Aguardando sua aprovação · 41s",
      isWaitingForPerson: true,
    });
    const idle = reduceActivity(state, { type: "turn.activity", phase: "idle", message: "" }, 0);
    expect(line(idle, 0)).toBeUndefined();
  });

  test("raciocínio: só as 2 últimas linhas e só enquanto pensa", () => {
    const state = run([
      [{ type: "user.message", text: "oi" }, 0],
      [{ type: "turn.activity", phase: "reasoning", message: "" }, 0],
      [{ type: "assistant.reasoning.delta", text: "um\ndois\n\ntrês" }, 0],
    ]);
    expect(reasoningTail(state)).toEqual(["dois", "três"]);
    const writing = reduceActivity(
      state,
      { type: "turn.activity", phase: "responding", message: "" },
      0,
    );
    expect(reasoningTail(writing)).toEqual([]);
  });

  test("turno longo que deu certo ganha 'Pronto em'; falho ou curto, não", () => {
    const idle: SimeEvent = { type: "turn.activity", phase: "idle", message: "" };
    const started = run([[{ type: "user.message", text: "oi" }, 0]]);
    expect(finishedTurnSummary(started, idle, 38_000)).toBe("✓ Pronto em 38s");
    expect(finishedTurnSummary(started, idle, 3000)).toBeNull();
    const failed = reduceActivity(started, { type: "turn.failed", message: "x" }, 0);
    expect(finishedTurnSummary(failed, idle, 38_000)).toBeNull();
  });

  test("primeira leitura depois de carregar o modelo explica a demora; a seguinte não", () => {
    const read = (state: ActivityState) =>
      reduceActivity(
        reduceActivity(
          state,
          { type: "turn.activity", phase: "reading-prompt", message: "Lendo o pedido · 37%" },
          0,
        ),
        { type: "turn.activity", phase: "responding", message: "" },
        0,
      );
    const loaded = run([
      [{ type: "model.loaded", modelId: "m", contextTokens: 1 }, 0],
      [{ type: "user.message", text: "oi" }, 0],
      [{ type: "turn.activity", phase: "reading-prompt", message: "Lendo o pedido · 37%" }, 0],
    ]);
    expect(line(loaded, 9000)).toBe(
      "Lendo o pedido · 37% (a primeira leitura demora; as próximas são rápidas) · 9s",
    );
    const nextTurn = run([[{ type: "user.message", text: "de novo" }, 0]]);
    const again = reduceActivity(
      { ...read(loaded), turn: nextTurn.turn },
      { type: "turn.activity", phase: "reading-prompt", message: "Lendo o pedido · 90%" },
      0,
    );
    expect(line(again, 1000)).toBe("Lendo o pedido · 90% · 1s");
  });

  test("rodapé conta o estado do modelo local", () => {
    const base = createActivityState();
    expect(modelStatus(base, "local", "qwen", 0)).toBe("local · qwen");
    expect(modelStatus(base, "local", "local:Qwen3.5-4B", 0)).toBe("local · Qwen3.5-4B");
    const loading = reduceActivity(
      base,
      { type: "model.loading", modelId: "qwen", contextTokens: 1, mode: "normal", reason: "" },
      0,
    );
    expect(modelStatus(loading, "local", "qwen", 4000)).toBe("Carregando modelo · 4s");
    const ready = reduceActivity(
      loading,
      { type: "model.loaded", modelId: "qwen", contextTokens: 1 },
      0,
    );
    expect(modelStatus(ready, "local", "qwen", 0)).toBe("local · qwen · pronto");
    const asleep = reduceActivity(ready, { type: "model.unloaded", modelId: "qwen" }, 0);
    expect(modelStatus(asleep, "local", "qwen", 0)).toBe(
      "Modelo em repouso, acorda quando você digitar",
    );
    expect(modelStatus(asleep, "remote", "claude-opus", 0)).toBe("opus · claude-opus");
  });
});
