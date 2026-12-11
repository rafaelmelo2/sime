import type { SessionCatalog } from "../sessions/session-catalog.ts";

/**
 * Como a tela deve abrir, decidido pelo `main` antes do `startChat`: retomar uma conversa
 * (`sime --resume <id>`), abrir direto a escolha (`sime --resume`) e o catálogo de conversas
 * de todas as pastas para o /resume. Fica aqui para o `startChat` não precisar saber disso.
 */
export type LaunchOptions = Readonly<{
  resumeId?: string;
  openResumePicker?: boolean;
  catalog?: SessionCatalog;
}>;

let current: LaunchOptions = {};

export function configureLaunch(options: LaunchOptions): void {
  current = options;
}

export function launchOptions(): LaunchOptions {
  return current;
}
