import { useCallback, useRef, useState } from "react";
import { EMPTY_QUEUE, type QueueAction, queueStep } from "./message-queue.ts";

export type MessageQueue = Readonly<{
  waiting: readonly string[];
  isSending: boolean;
  submit: (text: string, isBusy: boolean, front?: boolean) => void;
  /** Esvazia a fila e devolve o texto dela (nulo se estava vazia). */
  recall: () => string | null;
  /** Turno acabou sem ter saído daqui (ex.: outro caminho): tenta mandar a próxima. */
  drain: () => void;
}>;

/** Liga a fila pura ao `send`; a próxima mensagem sai quando o envio anterior termina. */
export function useMessageQueue(send: (text: string) => Promise<void>): MessageQueue {
  const state = useRef(EMPTY_QUEUE);
  const sendRef = useRef(send);
  sendRef.current = send;
  const [, rerender] = useState(0);

  const apply = useCallback((action: QueueAction): string | null => {
    const result = queueStep(state.current, action);
    state.current = result.state;
    rerender((count) => count + 1);
    if (result.send !== null) {
      void sendRef.current(result.send).finally(() => apply({ kind: "finished" }));
    }
    return result.recalled;
  }, []);

  return {
    waiting: state.current.waiting,
    isSending: state.current.sending,
    submit: (text, isBusy, front = false) => void apply({ kind: "submit", text, isBusy, front }),
    recall: () => apply({ kind: "recall" }),
    drain: () => {
      if (!state.current.sending && state.current.waiting.length > 0) apply({ kind: "finished" });
    },
  };
}
