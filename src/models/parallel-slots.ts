import { SAFETY_MARGIN_MIB } from "./gpu-layers.ts";

const KIB_PER_KILO_TOKEN = 1024;
/** RAM que nunca entregamos ao KV: o resto do PC precisa continuar usável. */
export const RAM_RESERVE_MIB = 2048;
/** Mesma folga do KV longo (model-manager): buffers de computação. */
const RAM_KV_MARGIN = 1.2;

export type ParallelInput = Readonly<{
  slots: number;
  contextTokens: number;
  /** VRAM do modelo inteiro na GPU com um slot da janela. */
  requiredMiB: number;
  kvMiBPerKiloToken: number;
  /** null = sem NVIDIA (ou leitura falhou): o KV extra vai para a RAM. */
  freeVramMiB: number | null;
  availableRamMiB: number | null;
  /** 0 = modelo na CPU, KV na RAM. */
  gpuLayers: number;
}>;

/** KV de uma janela inteira: com `-np N` e `-c janela*N` cada slot tem a janela toda (ADR 0008). */
export function kvMiBFor(contextTokens: number, kvMiBPerKiloToken: number): number {
  return Math.ceil((contextTokens / KIB_PER_KILO_TOKEN) * kvMiBPerKiloToken);
}

/** VRAM do servidor com `slots` pedidos ao mesmo tempo. */
export function requiredMiBWithSlots(input: ParallelInput): number {
  return (
    input.requiredMiB + (input.slots - 1) * kvMiBFor(input.contextTokens, input.kvMiBPerKiloToken)
  );
}

/**
 * Motivo para recusar o paralelismo pedido, ou null se a memória comporta. Na GPU exige o
 * modelo inteiro com os N KV mais a folga; na CPU exige o KV extra na RAM mais a reserva.
 */
export function parallelRefusal(input: ParallelInput): string | null {
  if (input.slots <= 1) return null;
  const extraMiB = (input.slots - 1) * kvMiBFor(input.contextTokens, input.kvMiBPerKiloToken);
  const onGpu = input.freeVramMiB !== null && input.gpuLayers !== 0;
  if (onGpu && input.freeVramMiB !== null) {
    const needed = requiredMiBWithSlots(input) + SAFETY_MARGIN_MIB;
    if (input.freeVramMiB >= needed) return null;
    return `${input.slots} pedidos ao mesmo tempo precisam de ${needed} MiB de VRAM (modelo, ${input.slots} janelas de ${input.contextTokens} tokens e folga de ${SAFETY_MARGIN_MIB} MiB); há ${input.freeVramMiB} MiB livres`;
  }
  if (input.availableRamMiB === null) return null;
  const neededRam = Math.ceil(extraMiB * RAM_KV_MARGIN) + RAM_RESERVE_MIB;
  if (input.availableRamMiB >= neededRam) return null;
  return `${input.slots} pedidos ao mesmo tempo precisam de ${neededRam} MiB de RAM livre (KV extra e reserva de ${RAM_RESERVE_MIB} MiB para o resto do PC); há ${input.availableRamMiB} MiB`;
}
