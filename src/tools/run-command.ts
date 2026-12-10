import { z } from "zod";
import {
  DEFAULT_COMMAND_TIMEOUT_SECONDS,
  MAX_COMMAND_OUTPUT_BYTES,
  MAX_COMMAND_TIMEOUT_SECONDS,
  STREAM_DRAIN_GRACE_MS,
} from "./limits.ts";
import { defineTool } from "./registry.ts";

const InputSchema = z.object({
  command: z.string().min(1).describe("Comando de shell (bash)"),
  timeout_seconds: z.number().int().min(1).max(MAX_COMMAND_TIMEOUT_SECONDS).optional(),
});

type OutputBuffer = { text: string; isTruncated: boolean };

async function drain(stream: ReadableStream<Uint8Array>, buffer: OutputBuffer): Promise<void> {
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    if (buffer.text.length >= MAX_COMMAND_OUTPUT_BYTES) {
      buffer.isTruncated = true;
      continue;
    }
    buffer.text += decoder.decode(chunk, { stream: true });
  }
}

/** Um neto pode segurar o pipe aberto; esperamos só um instante depois da saída do bash. */
async function drainWithGrace(readers: Promise<void>[]): Promise<void> {
  const grace = new Promise<void>((done) => setTimeout(done, STREAM_DRAIN_GRACE_MS));
  await Promise.race([Promise.all(readers), grace]);
}

function formatCommandOutput(buffer: OutputBuffer, header: string): string {
  const body = buffer.text.slice(0, MAX_COMMAND_OUTPUT_BYTES);
  const notice = buffer.isTruncated ? `\n[saída cortada em ${MAX_COMMAND_OUTPUT_BYTES} bytes]` : "";
  return `${header}\n${body}${notice}`;
}

export const runCommandTool = defineTool({
  name: "run_command",
  description:
    "Executa um comando no shell (bash -lc) dentro do workspace e devolve código de saída e saída combinada. Sempre pede aprovação ao usuário.",
  risk: "execute",
  inputSchema: InputSchema,
  describeCall: (input) => `Executar: ${input.command}`,
  run: async (input, context) => {
    const timeoutMs = (input.timeout_seconds ?? DEFAULT_COMMAND_TIMEOUT_SECONDS) * 1000;
    const process = Bun.spawn(["bash", "-lc", input.command], {
      cwd: context.workspaceRoot,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const kill = () => process.kill("SIGKILL");
    const timer = setTimeout(kill, timeoutMs);
    context.signal.addEventListener("abort", kill, { once: true });
    const buffer: OutputBuffer = { text: "", isTruncated: false };
    const readers = [drain(process.stdout, buffer), drain(process.stderr, buffer)];
    const code = await process.exited;
    clearTimeout(timer);
    context.signal.removeEventListener("abort", kill);
    await drainWithGrace(readers);
    if (context.signal.aborted)
      return { ok: false, output: formatCommandOutput(buffer, "Comando cancelado.") };
    if (process.signalCode === "SIGKILL") {
      return {
        ok: false,
        output: formatCommandOutput(
          buffer,
          `Tempo esgotado após ${timeoutMs / 1000}s; processo encerrado.`,
        ),
      };
    }
    return { ok: code === 0, output: formatCommandOutput(buffer, `Código de saída: ${code}`) };
  },
});
