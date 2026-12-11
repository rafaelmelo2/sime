/**
 * Rolagem da conversa. `follow` = a pessoa está no fim e a tela desce sozinha com conteúdo novo;
 * rolou para cima, `top` fica parado (o que chega embaixo não mexe no que ela está lendo).
 */
export type ScrollState = Readonly<{ top: number; follow: boolean }>;

export const FOLLOW_END: ScrollState = { top: 0, follow: true };

function maxTop(total: number, height: number): number {
  return Math.max(0, total - height);
}

/** Primeira linha visível para `total` linhas numa janela de `height`. */
export function resolveTop(state: ScrollState, total: number, height: number): number {
  if (state.follow) return maxTop(total, height);
  return Math.min(Math.max(0, state.top), maxTop(total, height));
}

export function scrollBy(
  state: ScrollState,
  delta: number,
  total: number,
  height: number,
): ScrollState {
  const top = Math.min(
    Math.max(0, resolveTop(state, total, height) + delta),
    maxTop(total, height),
  );
  return { top, follow: top >= maxTop(total, height) };
}

export function scrollToStart(total: number, height: number): ScrollState {
  return { top: 0, follow: maxTop(total, height) === 0 };
}

/** Linhas abaixo da janela (para o aviso "mais abaixo" no rodapé). */
export function rowsBelow(state: ScrollState, total: number, height: number): number {
  return Math.max(0, total - height - resolveTop(state, total, height));
}
