import { useStdout } from "ink";

const DEFAULT_COLUMNS = 80;

export function useColumns(): number {
  const { stdout } = useStdout();
  return stdout.columns ?? DEFAULT_COLUMNS;
}
