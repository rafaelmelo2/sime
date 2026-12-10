// Servidor MCP falso para testes. FAKE_PROTOCOL sobrescreve a versão devolvida no handshake.
const PROTOCOL = process.env.FAKE_PROTOCOL ?? "2025-06-18";
const TOOLS = [
  {
    name: "echo",
    description: "Ecoa o texto",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
    annotations: { readOnlyHint: true },
  },
  { name: "fail", inputSchema: { type: "object" } },
  { name: "slow", inputSchema: { type: "object" } },
];
const PAGE_TWO = [{ name: "structured", inputSchema: { type: "object" } }];

type Message = { id?: number; method?: string; params?: Record<string, unknown> };

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function callTool(id: number, params: Record<string, unknown>): unknown {
  const name = params.name;
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  if (name === "echo")
    return send({
      id,
      result: {
        content: [
          { type: "text", text: String(args.text) },
          { type: "image", mimeType: "image/png", data: "AAAA" },
        ],
      },
    });
  if (name === "fail")
    return send({ id, result: { isError: true, content: [{ type: "text", text: "deu ruim" }] } });
  if (name === "structured")
    return send({ id, result: { content: [], structuredContent: { a: 1 } } });
  if (name === "big")
    return send({ id, result: { content: [{ type: "text", text: "x".repeat(30000) }] } });
  // "slow": nunca responde.
}

function handle(message: Message): unknown {
  const { id, method, params = {} } = message;
  if (method === "initialize" && id !== undefined) {
    process.stdout.write("lixo fora do protocolo\n{quebrado\n");
    send({ method: "notifications/message", params: {} });
    send({ id: 900, method: "roots/list" });
    return send({
      id,
      result: {
        protocolVersion: PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "fake", version: "1" },
      },
    });
  }
  if (method === "tools/list" && id !== undefined) {
    return params.cursor === "p2"
      ? send({ id, result: { tools: PAGE_TWO } })
      : send({ id, result: { tools: TOOLS, nextCursor: "p2" } });
  }
  if (method === "tools/call" && id !== undefined) return callTool(id, params);
  if (method === "notifications/cancelled") console.error(`cancelado ${JSON.stringify(params)}`);
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString();
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line) as Message);
    index = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => process.exit(0));
