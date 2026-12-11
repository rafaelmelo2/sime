import { Box, type Key, useApp, useInput, useStdout } from "ink";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import packageJson from "../../package.json" with { type: "json" };
import type { SimeEvent } from "../events/types.ts";
import type { ApprovalDecision } from "../harness/approvals.ts";
import type { Harness } from "../harness/types.ts";
import { type SessionCatalog, shortSessionId } from "../sessions/session-catalog.ts";
import {
  activityLine,
  isAnimating,
  modelLabel,
  modelStatus,
  reasoningTail,
} from "./activity-state.ts";
import { agentRows } from "./agent-panel.ts";
import { createChatState, reduceChat } from "./chat-state.ts";
import { executeCommand, isCommand } from "./commands.ts";
import { totalCostUsd } from "./cost-format.ts";
import { footerLeft, footerRight } from "./footer-format.ts";
import { splitKeyChunk } from "./key-chunks.ts";
import { bottomRows } from "./layout/bottom-rows.ts";
import { conversationRows } from "./layout/conversation-rows.ts";
import { menuRows } from "./layout/menu-rows.ts";
import { EMPTY_ROW } from "./layout/rows.ts";
import { selectedOffsets, selectedText } from "./layout/selection.ts";
import { FOLLOW_END, resolveTop, rowsBelow, scrollBy, scrollToStart } from "./layout/viewport.ts";
import { shortenHome } from "./layout/welcome-rows.ts";
import { RowLine } from "./row-line.tsx";
import { formatIndexProgress } from "./screen-state.ts";
import { copyToClipboard } from "./terminal/clipboard.ts";
import type { MouseSource } from "./terminal/mouse-input.ts";
import { spinnerFrame, useClock, useFlash } from "./use-clock.ts";
import { useInputEditor } from "./use-input-editor.ts";
import { useMessageQueue } from "./use-message-queue.ts";
import { useMouseSelection } from "./use-mouse-selection.ts";
import { usePalette } from "./use-palette.ts";
import { useResumePicker } from "./use-resume-picker.ts";
import { useTerminalSize } from "./use-terminal-size.ts";

const APPROVAL_KEYS: Readonly<Record<string, ApprovalDecision>> = {
  s: "once",
  y: "once",
  a: "always",
  n: "deny",
};
const FLASH_MS = 2500;
const EXIT_WINDOW_MS = 2000;
const PLACEHOLDER = "Pergunte ou peça algo…";
const BUSY_PLACEHOLDER = "Enter põe na fila · Ctrl+Enter envia agora";
/** Só de sessão: trocar de conversa no meio do turno é recusado pelo Harness. */
const SESSION_COMMANDS = new Set(["/new", "/resume"]);

export type AppProps = Readonly<{
  harness: Harness;
  /** Sem mouse (testes, terminal sem suporte) a tela funciona só pelo teclado. */
  mouse?: MouseSource;
  copy?: (text: string) => void;
  /** Estado do núcleo de antes de a tela assinar o barramento (ex.: o modelo já carregado). */
  initialEvents?: readonly SimeEvent[];
  /** O que a pessoa digitou enquanto o sime abria. */
  initialInput?: string;
  /** Mensagens enviadas enquanto o sime abria: saem pela fila assim que a tela abre. */
  initialQueue?: readonly string[];
  /** `sime --resume <id>`: retoma essa conversa ao abrir. */
  resumeId?: string;
  /** `sime --resume` sem id: abre direto a escolha de conversas. */
  openResumePicker?: boolean;
  /** Conversas de todas as pastas, para a escolha do /resume (Ctrl+A). */
  catalog?: SessionCatalog;
}>;

function indexLabel(harness: Harness): string {
  const stats = harness.getContextStats();
  if (!stats) return "desligado";
  if (stats.isIndexing) return "indexando…";
  const files = Object.values(stats.files).reduce((total, count) => total + count, 0);
  return `${files} arquivos · ${stats.chunks} trechos`;
}

export function App(props: AppProps): ReactNode {
  const { harness, mouse, copy, initialEvents, initialInput, initialQueue } = props;
  const { resumeId, openResumePicker, catalog } = props;
  const { exit } = useApp();
  const { stdout } = useStdout();
  const { columns, rows: terminalRows } = useTerminalSize();
  const [chat, dispatch] = useReducer(reduceChat, harness.getStatus(), createChatState);
  const { screen, activity, status } = chat;
  const refreshStatus = () => dispatch({ kind: "status", status: harness.getStatus() });
  const [scroll, setScroll] = useState(FOLLOW_END);
  const flash = useFlash();
  const showFlash = useRef(flash.show);
  showFlash.current = flash.show;
  const exitArmedUntil = useRef(0);
  const shownWelcome = useRef(false);

  const queue = useMessageQueue(async (text) => {
    try {
      await harness.sendUserMessage(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dispatch({ kind: "event", event: { type: "turn.failed", message } });
    }
    refreshStatus();
  });
  const isBusy = activity.turn !== null || queue.isSending || status.isBusy;
  const now = useClock(
    isAnimating(activity) || screen.pendingTools.length > 0 || chat.agents.length > 0,
  );

  useEffect(() => {
    const addHeader = (resumed = false) => {
      const fresh = harness.getStatus();
      const later = resumed ? "resumed" : "compact";
      const variant = shownWelcome.current ? later : "welcome";
      shownWelcome.current = true;
      dispatch({ kind: "header", workspace: fresh.workspace, modelId: fresh.modelId, variant });
    };
    addHeader();
    const stop = harness.bus.onAny((event) => {
      // No rodapé vai só o começo do aviso ("Indexação concluída em 0.2s"); o detalhe sobra.
      if (event.type === "status" && event.transient) {
        showFlash.current(event.message.split(":")[0] ?? event.message, FLASH_MS);
      }
      dispatch({ kind: "bus", event, at: Date.now(), status: harness.getStatus() });
      if (event.type.startsWith("session.")) {
        setScroll(FOLLOW_END);
        addHeader(event.type === "session.resumed");
      }
    });
    // Só para a tela, sem passar pelo barramento (não grava na sessão de novo).
    for (const event of initialEvents ?? []) {
      dispatch({ kind: "bus", event, at: Date.now(), status: harness.getStatus() });
    }
    // Depois de assinar: o replay da conversa retomada chega pelo barramento.
    if (resumeId) harness.resumeSession(resumeId);
    return stop;
  }, [harness, initialEvents, resumeId]);

  const queuedAtBoot = useRef(initialQueue ?? []);
  useEffect(() => {
    const waiting = queuedAtBoot.current;
    queuedAtBoot.current = [];
    for (const text of waiting) queue.submit(text, false);
  });

  // Turno terminou por um caminho que não passou pela fila: ela manda a próxima.
  useEffect(() => {
    if (activity.turn === null) queue.drain();
  });

  const glyph = spinnerFrame(now);
  // Esperando a pessoa aprovar, nada está rodando: a ferramenta fica parada, sem spinner.
  const toolGlyph = screen.approval ? "◆" : glyph;
  const welcome = {
    version: packageJson.version,
    description: packageJson.description,
    model: modelLabel(status.provider, status.modelId),
    workspace: status.workspace,
    index: screen.indexProgress ? formatIndexProgress(screen.indexProgress) : indexLabel(harness),
  };
  const conversation = conversationRows({
    screen,
    columns,
    terminalRows,
    welcome,
    spinnerGlyph: toolGlyph,
  });
  // O FrameWriter desenha em posição absoluta: o quadro pode ocupar todas as linhas.
  const frameHeight = Math.max(4, terminalRows);

  function scrollLines(delta: number): void {
    setScroll((state) => scrollBy(state, delta, conversation.length, viewportHeight));
  }

  const editor = useInputEditor({ onSubmit: submit, initial: initialInput ?? "" });
  const palette = usePalette({
    text: editor.buffer.text,
    complete: editor.replace,
    run: (name) => {
      editor.clear();
      submit(name);
    },
  });
  const picker = useResumePicker({
    harness,
    catalog,
    workspace: status.workspace,
    onPick: (entry) => {
      if (entry.workspace !== harness.getStatus().workspace) {
        const where = shortenHome(entry.workspace);
        const text = `Essa conversa é de ${where}. Para abrir: cd ${where} && sime --resume ${shortSessionId(entry.id)}`;
        dispatch({ kind: "notice", text });
        return;
      }
      if (isBusy) flash.show("Aguarde o turno terminar ou aperte Esc", FLASH_MS);
      else harness.resumeSession(entry.id);
    },
  });
  const pickerAtOpen = useRef(openResumePicker === true);
  useEffect(() => {
    if (!pickerAtOpen.current) return;
    pickerAtOpen.current = false;
    picker.open();
  });

  // Texto colado chega inteiro, com as quebras; fora dos marcadores, Enter envia.
  const onPaste = useRef((_text: string) => {});
  onPaste.current = (text) => {
    if (screen.approval) return;
    editor.paste(text);
    harness.notifyUserActivity();
    setScroll(FOLLOW_END);
  };
  useEffect(() => mouse?.onPaste?.((text) => onPaste.current(text)), [mouse]);
  const footerInput = {
    model: modelStatus(activity, status.provider, status.modelId, now),
    costUsd: totalCostUsd(harness.getUsageTotals()),
    indexProgress: screen.indexProgress,
    expandOutput: screen.expandOutput,
    hasApproval: screen.approval !== null,
    isBusy,
    rowsBelow: 0,
    flash: flash.text,
  };
  const bottomBase = {
    columns,
    activity: activityLine(activity, screen.pendingTools, screen.approval !== null, now),
    spinnerGlyph: glyph,
    reasoning: reasoningTail(activity),
    queued: queue.waiting,
    input: editor.buffer,
    placeholder: isBusy ? BUSY_PLACEHOLDER : PLACEHOLDER,
    approval: screen.approval,
    menu: palette.items.length > 0 ? menuRows(palette.items, palette.selected, 8, columns) : [],
    inputOverride: picker.isOpen
      ? picker.rows(columns, Math.max(4, Math.floor(terminalRows / 2)))
      : null,
    below: agentRows(chat.agents, now, columns, Math.min(5, Math.floor(terminalRows / 5))),
    inputMaxRows: Math.max(3, Math.floor(terminalRows / 3)),
  };
  // A altura de baixo não depende do rodapé, então dá para medir antes de saber o "mais abaixo".
  const probe = bottomRows({ ...bottomBase, footer: { left: "", right: "", isFlash: false } });
  const viewportHeight = Math.max(1, frameHeight - probe.length);
  const top = resolveTop(scroll, conversation.length, viewportHeight);
  const below = rowsBelow(scroll, conversation.length, viewportHeight);
  const footer = { ...footerInput, rowsBelow: below };
  const bottom = bottomRows({
    ...bottomBase,
    footer: { left: footerLeft(footer), right: footerRight(footer), isFlash: flash.text !== null },
  });

  const copyText =
    copy ?? ((text: string) => copyToClipboard(text, { writeTerminal: (s) => stdout.write(s) }));
  const { selection, clear: clearSelection } = useMouseSelection({
    mouse,
    geometry: { rows: conversation, top, height: viewportHeight },
    onScroll: scrollLines,
    onCopy: (text) => {
      copyText(text);
      // Com a saída armada, o aviso do Ctrl+C continua na tela.
      if (Date.now() >= exitArmedUntil.current) flash.show("Copiado!", FLASH_MS);
    },
  });

  async function quit(): Promise<void> {
    await harness.shutdown();
    exit();
  }

  function submit(line: string, now = false): void {
    setScroll(FOLLOW_END);
    if (now && isBusy) {
      sendNow(line);
      return;
    }
    if (line === "") return;
    if (!isCommand(line)) {
      queue.submit(line, harness.getStatus().isBusy);
      return;
    }
    const name = line.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    // /resume sem número abre a escolha (como no Claude Code); com número, vai direto.
    if (line.trim().toLowerCase() === "/resume") {
      picker.open();
      return;
    }
    const changesSession = name === "/new" || (name === "/resume" && line.trim() !== "/resume");
    if (isBusy && SESSION_COMMANDS.has(name) && changesSession) {
      flash.show("Aguarde o turno terminar ou aperte Esc", FLASH_MS);
      return;
    }
    const result = executeCommand(line, harness);
    if (result.kind === "exit") return void quit();
    if (result.kind === "reply") dispatch({ kind: "notice", text: result.text });
    refreshStatus();
  }

  function handleCtrlC(): void {
    if (Date.now() < exitArmedUntil.current) return void quit();
    exitArmedUntil.current = Date.now() + EXIT_WINDOW_MS;
    flash.show("Ctrl+C de novo para sair", EXIT_WINDOW_MS);
  }

  /** Ctrl+C com seleção ativa copia, como no terminal; não arma a saída. */
  function copySelection(): void {
    const text = selection ? selectedText(conversation, selection) : "";
    clearSelection();
    if (text === "") return;
    copyText(text);
    flash.show("Copiado!", FLASH_MS);
  }

  /**
   * Ctrl+Enter com o agente trabalhando: a mensagem (se houver) vai para a frente da fila e o
   * turno atual é interrompido; quando ele fecha, a fila manda a próxima, que é esta.
   */
  function sendNow(line: string): void {
    if (line !== "" && !isCommand(line)) queue.submit(line, true, true);
    if (line === "" && queue.waiting.length === 0) return;
    harness.cancelTurn();
  }

  function cancelTurn(): void {
    harness.cancelTurn();
    const recalled = queue.recall();
    if (recalled) editor.prepend(recalled);
  }

  // A tecla sempre vê o estado do último desenho (a ref é trocada a cada render).
  const onKey = useRef<(input: string, key: Key) => void>(() => {});
  useInput((input, key) => {
    for (const event of splitKeyChunk(input, key)) onKey.current(event.input, event.key);
  });
  onKey.current = (input, key) => {
    if (key.ctrl && input === "c") return selection ? copySelection() : handleCtrlC();
    exitArmedUntil.current = 0;
    if (selection) clearSelection();
    if (key.ctrl && input === "o") return dispatch({ kind: "toggle-output" });
    if (key.pageUp) return scrollLines(-(viewportHeight - 2));
    if (key.pageDown) return scrollLines(viewportHeight - 2);
    if (picker.handleKey(input, key)) return;
    if (!screen.approval && palette.handleKey(input, key)) return;
    if (key.escape) return isBusy ? cancelTurn() : undefined;
    if (screen.approval) {
      const decision = APPROVAL_KEYS[input.toLowerCase()];
      if (decision) harness.resolveApproval(screen.approval.approvalId, decision);
      return;
    }
    // Só digitação acorda o modelo; Esc, Ctrl+C, rolagem e atalhos não sobem a VRAM à toa.
    const outcome = editor.handleKey(input, key);
    if (outcome === "typed") harness.notifyUserActivity();
    if (outcome !== "ignored" && outcome !== "moved") setScroll(FOLLOW_END);
    // Home e End já no limite da linha (ou com a entrada vazia) rolam a conversa.
    if (outcome === "ignored" && key.home)
      setScroll(scrollToStart(conversation.length, viewportHeight));
    if (outcome === "ignored" && key.end) setScroll(FOLLOW_END);
  };

  const visible = conversation.slice(top, top + viewportHeight);
  while (visible.length < viewportHeight) visible.push(EMPTY_ROW);
  return (
    <Box flexDirection="column" height={frameHeight} overflow="hidden">
      {visible.map((row, index) => (
        <RowLine
          // biome-ignore lint/suspicious/noArrayIndexKey: cada posição da tela é um espaço fixo
          key={`v${index}`}
          row={row}
          columns={columns}
          highlight={selection ? selectedOffsets(row, top + index, selection) : null}
        />
      ))}
      {bottom.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: idem
        <RowLine key={`b${index}`} row={row} columns={columns} highlight={null} />
      ))}
    </Box>
  );
}
