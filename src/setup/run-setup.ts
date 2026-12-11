import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import {
  DEFAULT_IDLE_UNLOAD_SECONDS,
  DEFAULT_PARALLEL_SLOTS,
  type LocalModelConfig,
  type RuntimeVariant,
  type SimeConfig,
} from "../config/schema.ts";
import { loadCredentials, saveConfig, saveCredentials } from "../config/store.ts";
import { ensureVectorExtension } from "../context/vector-extension.ts";
import { type BrowserStatus, ensureBrowser } from "./browser-step.ts";
import {
  findCatalogModel,
  modelUrl,
  REMOTE_MODEL_ID,
  RUNTIME_BUILD,
  selectEmbeddingDevice,
  selectLocalModel,
  selectRuntimeVariant,
  selectStrongModel,
} from "./catalog.ts";
import { promptSecret, validateAnthropicKey } from "./credentials.ts";
import { type DownloadRequest, downloadVerified } from "./download.ts";
import { detectHardware, type HardwareInfo } from "./hardware.ts";
import { describeInstallPlan } from "./install-plan.ts";
import { downloadEmbeddingModel, prepareKnowledgeBase } from "./knowledge-steps.ts";
import { createProgressReporter } from "./progress-reporter.ts";
import { ensureRuntime } from "./runtime-install.ts";
import {
  loadSetupState,
  SETUP_RULES_VERSION,
  type SetupState,
  type SetupStep,
  saveSetupState,
} from "./setup-state.ts";
import { prepareStrongModel } from "./strong-model-step.ts";

export type SetupReporter = (line: string) => void;
export type SmokeTest = (config: SimeConfig) => Promise<void>;

export type SetupDeps = Readonly<{
  detectHardware: (paths: SimePaths) => Promise<HardwareInfo>;
  ensureRuntime: (paths: SimePaths, variant: RuntimeVariant) => Promise<string>;
  downloadVerified: (request: DownloadRequest) => Promise<void>;
  validateAnthropicKey: (key: string) => Promise<boolean>;
  promptSecret: (question: string) => Promise<string>;
  ensureVectorExtension: (runtimeDir: string) => Promise<string>;
  ensureBrowser: (paths: SimePaths, report: SetupReporter) => Promise<BrowserStatus>;
}>;

export type SetupRequest = Readonly<{
  paths: SimePaths;
  env: Record<string, string | undefined>;
  options: Readonly<{ model?: string; strongModel?: string; noBrowser?: boolean }>;
  report: SetupReporter;
  smokeTest: SmokeTest;
  deps?: Partial<SetupDeps>;
}>;

type SetupContext = {
  readonly request: SetupRequest;
  readonly deps: SetupDeps;
  readonly hardware: HardwareInfo;
  state: SetupState;
};

const DEFAULT_DEPS: SetupDeps = {
  detectHardware,
  ensureRuntime: (paths, variant) => ensureRuntime(paths, variant),
  downloadVerified,
  validateAnthropicKey: (key) => validateAnthropicKey(key),
  promptSecret,
  ensureVectorExtension,
  ensureBrowser: (paths, report) => ensureBrowser(paths, report),
};
const MAX_KEY_ATTEMPTS = 3;
const BYTES_PER_GIB = 1024 ** 3;

function describeHardware(hardware: HardwareInfo): string[] {
  const ramGiB = (hardware.ramBytes / BYTES_PER_GIB).toFixed(1);
  const diskGiB = (hardware.freeDiskBytes / BYTES_PER_GIB).toFixed(1);
  const lines = [
    `Sistema: ${hardware.os}${hardware.isWsl ? " (WSL)" : ""}`,
    `CPU: ${hardware.cpuModel} (${hardware.cpuCores} núcleos), RAM ${ramGiB} GiB, disco livre ${diskGiB} GiB`,
  ];
  if (hardware.gpus.length === 0) {
    lines.push("Nenhuma GPU NVIDIA detectada: o modelo local roda na CPU, mais devagar.");
  }
  for (const gpu of hardware.gpus) {
    lines.push(`GPU: ${gpu.name}, ${gpu.vramMiB} MiB, driver ${gpu.driverVersion}`);
  }
  return lines;
}

async function persist(context: SetupContext, patch: Partial<SetupState>): Promise<void> {
  context.state = { ...context.state, ...patch };
  await saveSetupState(context.request.paths, context.state);
}

async function runStep(
  context: SetupContext,
  step: SetupStep,
  action: () => Promise<void>,
): Promise<void> {
  const { report } = context.request;
  if (context.state.completed.includes(step)) return report(`Etapa "${step}" já concluída.`);
  try {
    await action();
  } catch (error) {
    report(`Falhou na etapa "${step}". Corrija e rode de novo: sime setup`);
    throw error;
  }
  await persist(context, { completed: [...context.state.completed, step] });
}

async function installRuntime(context: SetupContext): Promise<void> {
  const variant = selectRuntimeVariant(context.hardware);
  context.request.report(`Instalando llama.cpp ${RUNTIME_BUILD} (${variant}).`);
  const serverBinary = await context.deps.ensureRuntime(context.request.paths, variant);
  await persist(context, { variant, serverBinary });
}

async function chooseModel(context: SetupContext): Promise<void> {
  const localModel = selectLocalModel(context.hardware, context.request.options.model);
  context.request.report(`Modelo local escolhido: ${localModel.id}.`);
  await persist(context, { localModel });
}

function requireModel(state: SetupState): LocalModelConfig {
  if (!state.localModel) throw new Error("Estado do setup sem modelo local; rode: sime setup");
  return state.localModel;
}

async function downloadModel(context: SetupContext): Promise<void> {
  const { paths, report } = context.request;
  const local = requireModel(context.state);
  const model = findCatalogModel(local.id);
  await context.deps.downloadVerified({
    url: modelUrl(model),
    destination: join(paths.models, model.file),
    sha256: model.sha256,
    expectedBytes: model.bytes,
    onProgress: createProgressReporter(report, model.file),
  });
  report("Modelo verificado.");
}

async function downloadEmbedding(context: SetupContext): Promise<void> {
  const { paths, report } = context.request;
  const embedding = await downloadEmbeddingModel({
    paths,
    report,
    downloadVerified: context.deps.downloadVerified,
    device: selectEmbeddingDevice(context.hardware),
  });
  await persist(context, { embedding });
}

async function downloadStrong(context: SetupContext): Promise<void> {
  const { paths, report, options } = context.request;
  const strongLocalModel = await prepareStrongModel({
    paths,
    report,
    hardware: context.hardware,
    primary: requireModel(context.state),
    downloadVerified: context.deps.downloadVerified,
    ...(options.strongModel ? { forcedId: options.strongModel } : {}),
  });
  await persist(context, { strongLocalModel });
}

async function createKnowledgeBase(context: SetupContext): Promise<void> {
  const { paths, report } = context.request;
  await prepareKnowledgeBase({
    paths,
    report,
    ensureVectorExtension: context.deps.ensureVectorExtension,
  });
}

async function isKeyValid(context: SetupContext, key: string): Promise<boolean> {
  try {
    return await context.deps.validateAnthropicKey(key);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Não consegui validar a chave da Anthropic (${reason}). Verifique a conexão e rode: sime setup`,
    );
  }
}

async function askAndSaveKey(context: SetupContext): Promise<void> {
  const { paths, report } = context.request;
  for (let attempt = 1; attempt <= MAX_KEY_ATTEMPTS; attempt++) {
    const key = (await context.deps.promptSecret("Chave da API da Anthropic: ")).trim();
    if (key && (await isKeyValid(context, key))) {
      await saveCredentials(paths, { anthropicApiKey: key });
      return report("Chave validada e salva.");
    }
    report("Chave inválida ou vazia.");
  }
  throw new Error(`Chave da Anthropic rejeitada ${MAX_KEY_ATTEMPTS} vezes; rode: sime setup`);
}

async function ensureCredentials(context: SetupContext): Promise<void> {
  const { paths, env, report } = context.request;
  const existing = await loadCredentials(paths, env);
  if (existing && (await isKeyValid(context, existing.anthropicApiKey))) {
    return report("Chave da Anthropic já configurada e válida.");
  }
  if (env.ANTHROPIC_API_KEY) {
    throw new Error("A ANTHROPIC_API_KEY do ambiente foi rejeitada; corrija ou remova a variável");
  }
  await askAndSaveKey(context);
}

async function createDataDirectories(context: SetupContext): Promise<void> {
  const { paths } = context.request;
  const folders = [paths.models, paths.runtime, paths.sessions, paths.downloads, paths.logs];
  for (const folder of folders) await mkdir(folder, { recursive: true });
}

function buildConfig(state: SetupState): SimeConfig {
  if (!state.variant || !state.serverBinary) {
    throw new Error("Estado do setup sem runtime; rode: sime setup");
  }
  return {
    version: 1,
    runtime: { build: RUNTIME_BUILD, variant: state.variant, serverBinary: state.serverBinary },
    localModel: {
      ...requireModel(state),
      idleUnloadSeconds: DEFAULT_IDLE_UNLOAD_SECONDS,
      parallelSlots: DEFAULT_PARALLEL_SLOTS,
    },
    ...(state.strongLocalModel ? { strongLocalModel: state.strongLocalModel } : {}),
    ...(state.embedding ? { embedding: state.embedding } : {}),
    remote: { provider: "anthropic", model: REMOTE_MODEL_ID, effort: "high", consent: "ask" },
    permissions: { extraReadRoots: [] },
  };
}

async function writeConfig(context: SetupContext): Promise<void> {
  await saveConfig(context.request.paths, buildConfig(context.state));
  context.request.report("Configuração salva.");
}

async function runSmokeTest(context: SetupContext): Promise<void> {
  context.request.report("Testando o modelo local.");
  await context.request.smokeTest(buildConfig(context.state));
  context.request.report("Teste de funcionamento passou.");
}

/**
 * Navegador do `web_browse` (opcional): por último, para nunca atrasar o resto.
 * Só fica "concluída" quando o Chromium abriu; senão o próximo `sime setup` tenta de novo.
 */
async function setupBrowser(context: SetupContext): Promise<void> {
  const { report, options, paths } = context.request;
  if (context.state.completed.includes("browser")) return report('Etapa "browser" já concluída.');
  if (options.noBrowser) {
    return report(
      "Navegador pulado (--no-browser): web_browse fica indisponível até rodar sime setup.",
    );
  }
  const status = await context.deps.ensureBrowser(paths, report);
  if (status === "ready")
    await persist(context, { completed: [...context.state.completed, "browser"] });
}

/** Mudar o modelo por --model invalida a escolha e o download já registrados. */
function dropStaleModelSteps(state: SetupState, requestedModel?: string): SetupState {
  if (!requestedModel || state.localModel?.id === requestedModel) return state;
  const completed = state.completed.filter((step) => step !== "model" && step !== "download");
  return { ...state, completed, localModel: undefined };
}

/** `--strong-model` diferente do já registrado refaz a etapa "strong" e a config. */
function dropStaleStrongStep(state: SetupState, requestedStrong?: string): SetupState {
  if (!requestedStrong || state.strongLocalModel?.id === requestedStrong) return state;
  const completed = state.completed.filter((step) => step !== "strong");
  return { ...state, completed, strongLocalModel: undefined };
}

/** Passos que dependem das regras de janela e embeddings; os downloads pulam o que já foi verificado. */
const RULE_DEPENDENT_STEPS: ReadonlySet<SetupStep> = new Set([
  "model",
  "download",
  "embedding",
  "config",
]);

/** Setup feito com regras antigas refaz as escolhas de janela e embeddings sem perguntar. */
function dropOutdatedRuleSteps(state: SetupState, report: (line: string) => void): SetupState {
  const isOutdated = state.completed.length > 0 && (state.rulesVersion ?? 1) < SETUP_RULES_VERSION;
  if (!isOutdated) return state;
  report(
    "As regras de janela de contexto e embeddings mudaram: recalculando modelo e config (sem baixar de novo o que já foi verificado).",
  );
  return { ...state, completed: state.completed.filter((step) => !RULE_DEPENDENT_STEPS.has(step)) };
}

/** Setup anterior à Fase 2 (embedding) ou à Fase 4 (modelo forte) não gravou isso na config: refaz "config". */
function dropStaleConfigStep(state: SetupState): SetupState {
  if (state.completed.includes("embedding") && state.completed.includes("strong")) return state;
  return { ...state, completed: state.completed.filter((step) => step !== "config") };
}

async function createContext(request: SetupRequest): Promise<SetupContext> {
  const deps = { ...DEFAULT_DEPS, ...request.deps };
  const hardware = await deps.detectHardware(request.paths);
  const saved = await loadSetupState(request.paths);
  const state = dropStaleConfigStep(
    dropStaleStrongStep(
      dropStaleModelSteps(dropOutdatedRuleSteps(saved, request.report), request.options.model),
      request.options.strongModel,
    ),
  );
  return { request, deps, hardware, state };
}

/** Lista de pastas e tamanhos antes de baixar qualquer coisa (ADR 0008). */
function installPlan(context: SetupContext): string[] {
  const { request, hardware, state } = context;
  const local = state.localModel ?? selectLocalModel(hardware, request.options.model);
  const strong =
    state.strongLocalModel ?? selectStrongModel(hardware, local, request.options.strongModel);
  return describeInstallPlan({
    paths: request.paths,
    env: request.env,
    variant: state.variant ?? selectRuntimeVariant(hardware),
    chatModel: findCatalogModel(local.id),
    ...(strong ? { strongModel: findCatalogModel(strong.id) } : {}),
    noBrowser: request.options.noBrowser ?? false,
  });
}

/** Executa as etapas da SPEC §3.1 da Fase 1, retomando da que falhou. */
export async function runSetup(request: SetupRequest): Promise<SimeConfig> {
  const context = await createContext(request);
  for (const line of describeHardware(context.hardware)) request.report(line);
  for (const line of installPlan(context)) request.report(line);
  await runStep(context, "runtime", () => installRuntime(context));
  await runStep(context, "model", () => chooseModel(context));
  await runStep(context, "download", () => downloadModel(context));
  await runStep(context, "embedding", () => downloadEmbedding(context));
  await runStep(context, "strong", () => downloadStrong(context));
  await runStep(context, "credentials", () => ensureCredentials(context));
  await runStep(context, "directories", () => createDataDirectories(context));
  await runStep(context, "knowledge", () => createKnowledgeBase(context));
  await runStep(context, "config", () => writeConfig(context));
  await persist(context, { rulesVersion: SETUP_RULES_VERSION });
  await runStep(context, "smoke", () => runSmokeTest(context));
  await setupBrowser(context);
  return buildConfig(context.state);
}
