import { useEffect, useState } from "react";

/** ~4 quadros por segundo: o spinner anda e os segundos contam sem redesenhar à toa. */
const TICK_MS = 250;
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** Relógio da tela: anda a cada 100 ms só enquanto algo se mexe (spinner e segundos). */
export function useClock(isRunning: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [isRunning]);
  return now;
}

export function spinnerFrame(now: number): string {
  return FRAMES[Math.floor(now / TICK_MS) % FRAMES.length] ?? "";
}

export type Flash = Readonly<{ text: string | null; show: (text: string, ms: number) => void }>;

/** Aviso de poucos segundos no rodapé ("Copiado!", "Ctrl+C de novo para sair"). */
export function useFlash(): Flash {
  const [flash, setFlash] = useState<{ text: string; until: number } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), Math.max(0, flash.until - Date.now()));
    return () => clearTimeout(timer);
  }, [flash]);
  return {
    text: flash?.text ?? null,
    show: (text, ms) => setFlash({ text, until: Date.now() + ms }),
  };
}
