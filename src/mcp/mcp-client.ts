import { z } from "zod";
import {
  encodeMessage,
  type IncomingMessage,
  JSON_RPC_METHOD_NOT_FOUND,
  RpcError,
  type RpcId,
} from "./json-rpc.ts";
import { openStdioTransport, type StdioTransport } from "./stdio-transport.ts";

export const KNOWN_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const REQUESTED_PROTOCOL_VERSION = KNOWN_PROTOCOL_VERSIONS[0];
export const REQUEST_TIMEOUT_MS = 30_000;

const initializeSchema = z.object({ protocolVersion: z.string() });

const toolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: "object" }),
  annotations: z.object({ readOnlyHint: z.boolean().optional() }).passthrough().optional(),
});
const listSchema = z.object({
  tools: z.array(toolSchema),
  nextCursor: z.string().optional(),
});

export type McpToolInfo = z.infer<typeof toolSchema>;

export type McpClientOptions = Readonly<{
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  cwd?: string;
  stderrFile: string;
  clientVersion: string;
  requestTimeoutMs?: number;
}>;

type Pending = Readonly<{
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}>;

export type McpClient = Readonly<{
  initialize: () => Promise<void>;
  listTools: () => Promise<McpToolInfo[]>;
  /** Devolve o `result` cru do servidor; a conversão para texto fica em `call-result.ts`. */
  callTool: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  isAlive: () => boolean;
  /** Motivo da queda, se o processo morreu. */
  deathReason: () => string | undefined;
  close: () => Promise<void>;
}>;

/** Cliente MCP sobre stdio: correlaciona respostas por id e nunca religa sozinho. */
export function createMcpClient(options: McpClientOptions): McpClient {
  const pending = new Map<RpcId, Pending>();
  let nextId = 1;
  let death: string | undefined;
  const timeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  const failAll = (reason: string) => {
    death = reason;
    for (const entry of pending.values())
      entry.reject(new RpcError(`Servidor MCP caiu: ${reason}.`));
    pending.clear();
  };
  const handleMessage = (message: IncomingMessage) => {
    if (message.kind === "request") {
      // Sampling, roots e afins: este cliente declara capabilities vazias.
      transport.send(
        encodeMessage({
          id: message.id,
          error: {
            code: JSON_RPC_METHOD_NOT_FOUND,
            message: `Método não suportado: ${message.method}`,
          },
        }),
      );
      return;
    }
    if (message.kind === "notification") return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.kind === "error") entry.reject(new RpcError(message.message, message.code));
    else entry.resolve(message.result);
  };
  const transport: StdioTransport = openStdioTransport({
    command: options.command,
    args: options.args,
    env: options.env,
    cwd: options.cwd,
    stderrFile: options.stderrFile,
    onMessage: handleMessage,
    onExit: failAll,
  });

  const notify = (method: string, params?: Record<string, unknown>) => {
    if (!death) transport.send(encodeMessage({ method, params }));
  };
  const request = (
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    if (death) return Promise.reject(new RpcError(`Servidor MCP caiu: ${death}.`));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const finish = (action: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        pending.delete(id);
        action();
      };
      const timer = setTimeout(
        () => finish(() => reject(new RpcError(`${method} excedeu ${timeoutMs} ms.`))),
        timeoutMs,
      );
      const onAbort = () =>
        finish(() => {
          notify("notifications/cancelled", { requestId: id, reason: "cancelado pelo usuário" });
          reject(new RpcError(`${method} cancelado.`));
        });
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      pending.set(id, {
        resolve: (value) => finish(() => resolve(value)),
        reject: (error) => finish(() => reject(error)),
      });
      transport.send(encodeMessage({ id, method: method, params: params }));
    });
  };

  return {
    initialize: async () => {
      const raw = await request("initialize", {
        protocolVersion: REQUESTED_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "sime", version: options.clientVersion },
      });
      assertKnownVersion(initializeSchema.parse(raw).protocolVersion);
      notify("notifications/initialized");
    },
    listTools: () => listAllTools(request),
    callTool: (name, args, signal) => request("tools/call", { name, arguments: args }, signal),
    isAlive: () => death === undefined,
    deathReason: () => death,
    close: () => transport.close(),
  };
}

function assertKnownVersion(version: string): void {
  if ((KNOWN_PROTOCOL_VERSIONS as readonly string[]).includes(version)) return;
  throw new RpcError(
    `Versão de protocolo MCP não suportada: "${version}". Esperado: ${KNOWN_PROTOCOL_VERSIONS.join(", ")}.`,
  );
}

type RequestFn = (method: string, params: Record<string, unknown>) => Promise<unknown>;

const MAX_LIST_PAGES = 50;

async function listAllTools(request: RequestFn): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const parsed = listSchema.parse(await request("tools/list", cursor ? { cursor } : {}));
    tools.push(...parsed.tools);
    cursor = parsed.nextCursor;
    if (!cursor) return tools;
  }
  throw new RpcError(`tools/list passou de ${MAX_LIST_PAGES} páginas.`);
}
