/** Saída por passo do modelo local (janela de 16k tokens). */
export const LOCAL_MAX_OUTPUT_TOKENS = 4096;

/** Saída por passo do Opus: o raciocínio conta dentro do limite; com streaming não há timeout. */
export const REMOTE_MAX_OUTPUT_TOKENS = 64_000;
