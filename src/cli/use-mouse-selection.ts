import { useCallback, useEffect, useRef, useState } from "react";
import type { Row } from "./layout/rows.ts";
import { isEmptySelection, type Selection, selectedText } from "./layout/selection.ts";
import type { MouseSource } from "./terminal/mouse-input.ts";

const WHEEL_STEP = 3;

export type ViewportGeometry = Readonly<{
  rows: readonly Row[];
  /** Índice da primeira linha visível. */
  top: number;
  /** Linhas da conversa na tela (começa na linha 0 do terminal). */
  height: number;
}>;

type Options = Readonly<{
  mouse: MouseSource | undefined;
  geometry: ViewportGeometry;
  onScroll: (delta: number) => void;
  onCopy: (text: string) => void;
}>;

export type MouseSelection = Readonly<{ selection: Selection | null; clear: () => void }>;

/**
 * Roda do mouse rola a conversa; arrastar seleciona (pintada pelo app) e soltar copia o texto
 * lógico. Arrastar além da borda de cima ou de baixo rola uma linha por movimento.
 */
export function useMouseSelection(options: Options): MouseSelection {
  const [selection, setSelection] = useState<Selection | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const current = useRef<Selection | null>(null);
  const dragging = useRef(false);

  const update = useCallback((next: Selection | null) => {
    current.current = next;
    setSelection(next);
  }, []);

  useEffect(() => {
    if (!options.mouse) return;
    return options.mouse.onMouse((event) => {
      const { geometry, onScroll, onCopy } = latest.current;
      if (event.action === "wheel-up" || event.action === "wheel-down") {
        onScroll(event.action === "wheel-up" ? -WHEEL_STEP : WHEEL_STEP);
        return;
      }
      if (event.button !== "left" && event.action !== "release") return;
      const inside = Math.min(Math.max(event.y, 0), geometry.height - 1);
      const point = { row: geometry.top + inside, col: event.x };
      if (event.action === "press") {
        dragging.current = event.y < geometry.height;
        update(dragging.current ? { anchor: point, focus: point } : null);
        return;
      }
      const active = current.current;
      if (!dragging.current || !active) return;
      if (event.action === "drag") {
        if (event.y <= 0) onScroll(-1);
        if (event.y >= geometry.height) onScroll(1);
        update({ anchor: active.anchor, focus: point });
        return;
      }
      dragging.current = false;
      const finished = { anchor: active.anchor, focus: point };
      if (isEmptySelection(finished)) return update(null);
      update(finished);
      const text = selectedText(geometry.rows, finished);
      if (text !== "") onCopy(text);
    });
  }, [options.mouse, update]);

  return { selection, clear: () => update(null) };
}
