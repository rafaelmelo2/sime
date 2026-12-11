import { z } from "zod";
import { assertResponseOk, type FetchFunction } from "../providers/http.ts";
import { toOpenAITool } from "../providers/openai-compatible.ts";
import type { PromptPrefix } from "../providers/types.ts";

/** Salvar ou restaurar ~250 MB do disco leva décimos de segundo; o teto só evita travar o turno. */
const SLOT_FILE_TIMEOUT_MS = 60_000;
/** Ler o prefixo inteiro leva ~40 s numa GPU modesta; o teto cobre CPU lenta. */
const WARM_TIMEOUT_MS = 600_000;
/** Duas mensagens diferentes: o texto comum às duas renderizações é o prefixo fixo. */
const SENTINELS = ["\u0001a", "\u0001b"] as const;

const RestoreSchema = z.object({ n_restored: z.number().int() });
const TemplateSchema = z.object({ prompt: z.string() });

/** O servidor subiu sem `--slot-save-path` (ex.: carregado por uma versão antiga do sime). */
export class SlotUnsupportedError extends Error {
  constructor(baseUrl: string) {
    super(`Servidor ${baseUrl} sem salvamento de slot; esperado --slot-save-path`);
    this.name = "SlotUnsupportedError";
  }
}

const NOT_IMPLEMENTED = 501;

/** Operações de slot do llama-server (`--slot-save-path`), sempre no slot 0 (ADR 0009). */
export type SlotClient = Readonly<{
  save: (baseUrl: string, filename: string, signal?: AbortSignal) => Promise<void>;
  /** Lança se o servidor recusa (arquivo ausente, inválido ou de outro modelo). */
  restore: (baseUrl: string, filename: string, signal?: AbortSignal) => Promise<void>;
  /** Lê só o prefixo (ferramentas e sistema) no slot, sem gerar nada. */
  warm: (baseUrl: string, prefix: PromptPrefix, signal?: AbortSignal) => Promise<void>;
}>;

function withTimeout(ms: number, signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function commonPrefix(a: string, b: string): string {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  return a.slice(0, index);
}

export function createSlotClient(fetchFn: FetchFunction = fetch): SlotClient {
  async function post(url: string, body: unknown, label: string, signal: AbortSignal) {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (response.status === NOT_IMPLEMENTED) throw new SlotUnsupportedError(new URL(url).origin);
    await assertResponseOk(response, label);
    return response.json() as Promise<unknown>;
  }

  async function slotAction(
    baseUrl: string,
    action: string,
    filename: string,
    signal?: AbortSignal,
  ) {
    return post(
      `${baseUrl}/slots/0?action=${action}`,
      { filename },
      `Slot ${action} de "${filename}" (${baseUrl})`,
      withTimeout(SLOT_FILE_TIMEOUT_MS, signal),
    );
  }

  /** O mesmo corpo do provedor local (ferramentas no formato OpenAI, raciocínio desligado). */
  async function render(baseUrl: string, prefix: PromptPrefix, user: string, signal: AbortSignal) {
    const body = {
      messages: [
        { role: "system", content: prefix.system },
        { role: "user", content: user },
      ],
      tools: prefix.tools.length > 0 ? prefix.tools.map(toOpenAITool) : undefined,
      chat_template_kwargs: { enable_thinking: false },
    };
    const raw = await post(`${baseUrl}/apply-template`, body, "Renderizar o prefixo", signal);
    return TemplateSchema.parse(raw).prompt;
  }

  return {
    save: async (baseUrl, filename, signal) => {
      await slotAction(baseUrl, "save", filename, signal);
    },
    restore: async (baseUrl, filename, signal) => {
      const parsed = RestoreSchema.safeParse(
        await slotAction(baseUrl, "restore", filename, signal),
      );
      if (!parsed.success || parsed.data.n_restored <= 0) {
        throw new Error(
          `Restaurar "${filename}": o servidor não devolveu tokens restaurados; esperado n_restored > 0`,
        );
      }
    },
    warm: async (baseUrl, prefix, signal) => {
      const limit = withTimeout(WARM_TIMEOUT_MS, signal);
      const [first, second] = await Promise.all(
        SENTINELS.map((sentinel) => render(baseUrl, prefix, sentinel, limit)),
      );
      const prompt = commonPrefix(first ?? "", second ?? "");
      if (prompt === "") throw new Error("Aquecer o prefixo: o template renderizou vazio");
      const body = { prompt, n_predict: 0, cache_prompt: true, id_slot: 0 };
      await post(`${baseUrl}/completion`, body, "Aquecer o prefixo", limit);
    },
  };
}
