/**
 * Fila de mensagens da tela: a pessoa escreve e envia enquanto o agente trabalha; a mensagem
 * espera "na fila" e sai sozinha quando o turno termina. O Harness não sabe da fila: ele só
 * recebe uma mensagem por vez.
 */
export type QueueState = Readonly<{
  /** Há um `sendUserMessage` em andamento. */
  sending: boolean;
  waiting: readonly string[];
}>;

export type QueueAction =
  /** `front`: Ctrl+Enter, a mensagem fura a fila (o turno atual é interrompido à parte). */
  | Readonly<{ kind: "submit"; text: string; isBusy: boolean; front?: boolean }>
  /** O `sendUserMessage` em andamento terminou (turno concluído, cancelado ou com erro). */
  | Readonly<{ kind: "finished" }>
  /** Esc: as mensagens na fila voltam para a entrada, para a pessoa revisar. */
  | Readonly<{ kind: "recall" }>;

export type QueueStep = Readonly<{
  state: QueueState;
  /** Mensagem a enviar agora ao Harness; nula = nada a fazer. */
  send: string | null;
  /** Texto devolvido para a entrada (só no `recall`). */
  recalled: string | null;
}>;

export const EMPTY_QUEUE: QueueState = { sending: false, waiting: [] };

function step(state: QueueState, send: string | null = null, recalled: string | null = null) {
  return { state, send, recalled };
}

export function queueStep(state: QueueState, action: QueueAction): QueueStep {
  switch (action.kind) {
    case "submit":
      if (state.sending || action.isBusy || state.waiting.length > 0) {
        const waiting = action.front
          ? [action.text, ...state.waiting]
          : [...state.waiting, action.text];
        return step({ ...state, waiting });
      }
      return step({ ...state, sending: true }, action.text);
    case "finished": {
      const [next, ...rest] = state.waiting;
      if (next === undefined) return step({ ...state, sending: false });
      return step({ sending: true, waiting: rest }, next);
    }
    case "recall":
      if (state.waiting.length === 0) return step(state);
      return step({ ...state, waiting: [] }, null, state.waiting.join(" "));
  }
}
