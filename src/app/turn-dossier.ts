import type { EventBus } from "../events/bus.ts";

const DOSSIER_HEADER = "## Dossiê do projeto (juntado pelo gather_context neste turno)";

/**
 * Último dossiê do turno (ADR 0011, decisão 4): o `gather_context` guarda, o `delegate_task` e o
 * `run_plan` anexam à tarefa. Uma mensagem nova do usuário começa outro turno e o descarta.
 */
export type TurnDossier = Readonly<{
  set: (dossier: string) => void;
  /** O dossiê já com o título, pronto para ir como material do especialista. */
  get: () => string | undefined;
}>;

/** `getBus` é lido no primeiro `set`: as ferramentas nascem antes do harness. */
export function createTurnDossier(getBus: () => EventBus): TurnDossier {
  let current: string | undefined;
  let listening = false;
  return {
    set: (dossier) => {
      if (!listening) {
        getBus().on("user.message", () => {
          current = undefined;
        });
        listening = true;
      }
      current = dossier.trim() === "" ? undefined : dossier;
    },
    get: () => (current ? `${DOSSIER_HEADER}\n\n${current}` : undefined),
  };
}
