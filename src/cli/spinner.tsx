import { Text } from "ink";
import { type ReactNode, useEffect, useState } from "react";
import { ACCENT_COLOR } from "./theme.ts";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const FRAME_INTERVAL_MS = 100;

function useSpinnerFrame(): string {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((current) => current + 1), FRAME_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
  return FRAMES[frame % FRAMES.length] ?? "";
}

export function Spinner({ label }: { label: string }): ReactNode {
  const glyph = useSpinnerFrame();
  return (
    <Text color={ACCENT_COLOR}>
      {glyph} {label}
    </Text>
  );
}

/** Marcador girando de uma chamada em andamento; o estado também vem em texto na linha. */
export function SpinnerGlyph({ color }: { color: string }): ReactNode {
  return <Text color={color}>{useSpinnerFrame()}</Text>;
}
