/** Folga para o contexto CUDA e para o que outros programas usam na GPU. */
export const SAFETY_MARGIN_MIB = 512;
/** Abaixo desta fração das camadas na GPU, a troca de dados não compensa: tudo na CPU. */
export const MIN_PARTIAL_FRACTION = 0.25;
/** Valor de `gpuLayers` para "todas as camadas" (o llama-server recebe 99). */
export const ALL_GPU_LAYERS = -1;
const NO_GPU_LAYERS = 0;

export type GpuLayersInput = Readonly<{
  /** VRAM medida com o modelo inteiro na GPU, no contexto configurado. */
  requiredMiB: number;
  freeMiB: number;
  totalLayers: number;
}>;

export type GpuLayersPlan = Readonly<{ gpuLayers: number; reason: string }>;

/**
 * Decide quantas camadas vão para a GPU. O offload parcial é proporcional ao que
 * cabe: aproxima o KV cache como proporcional às camadas, o que basta para evitar falta de memória.
 */
export function planGpuLayers(input: GpuLayersInput): GpuLayersPlan {
  const { requiredMiB, freeMiB, totalLayers } = input;
  if (freeMiB >= requiredMiB + SAFETY_MARGIN_MIB) {
    return {
      gpuLayers: ALL_GPU_LAYERS,
      reason: `cabe inteiro na GPU (${requiredMiB} MiB de ${freeMiB} MiB livres)`,
    };
  }
  const fraction = Math.max(0, freeMiB - SAFETY_MARGIN_MIB) / requiredMiB;
  if (fraction < MIN_PARTIAL_FRACTION) {
    return {
      gpuLayers: NO_GPU_LAYERS,
      reason: `só ${freeMiB} MiB livres para ${requiredMiB} MiB: menos de ${MIN_PARTIAL_FRACTION * 100}% das camadas caberiam, rodando na CPU`,
    };
  }
  const gpuLayers = Math.floor(totalLayers * fraction);
  return {
    gpuLayers,
    reason: `offload parcial: ${gpuLayers} de ${totalLayers} camadas na GPU (${freeMiB} MiB livres para ${requiredMiB} MiB)`,
  };
}
