import { render } from "ink";
import type { Harness } from "../harness/types.ts";
import { App } from "./App.tsx";

/** O Ctrl+C é tratado pelo App (duas vezes para sair), por isso o Ink não sai sozinho. */
export async function renderChat(harness: Harness): Promise<void> {
  const instance = render(<App harness={harness} />, { exitOnCtrlC: false });
  await instance.waitUntilExit();
}
