import { listLocalModels, resolveLmStudioRestBaseUrl } from "../local-api/client.js";
import { downloadLmStudioRestModel, getLmStudioRestModelDownloadStatus, listLmStudioRestModels, loadLmStudioRestModel, unloadLmStudioRestModel } from "../local-api/lmstudio-rest.js";
import { defaultProviderBaseUrl, LOCOPI_PROVIDERS, locopiProviderBaseUrl, readLocopiConfiguration } from "./configuration.js";
import { LOCOPI_INLINE_COMPLETION_MODEL_AUTO } from "./inline-completions.js";
import { refreshLocopiLanguageModels } from "./language-model-provider.js";
import { readLocopiRuntime } from "./runtime.js";
import { deleteLocopiApiKey, storeLocopiApiKey } from "./secret-storage.js";

export const LOCOPI_COMMANDS = /** @type {const} */ ({
  manage: "locopi.manage",
  status: "locopi.status",
  showDiagnostics: "locopi.showDiagnostics",
  selectProvider: "locopi.selectProvider",
  selectModel: "locopi.selectModel",
  manageLmStudioModels: "locopi.manageLmStudioModels",
  showInlineCompletionOptions: "locopi.showInlineCompletionOptions",
  selectInlineCompletionModel: "locopi.selectInlineCompletionModel",
  toggleInlineCompletions: "locopi.toggleInlineCompletions",
  setApiKey: "locopi.setApiKey",
  clearApiKey: "locopi.clearApiKey",
  refreshModels: "locopi.refreshModels"
});

const LOCOPI_STATUS_BAR_TEXT = "$(locopi-logo)";
const LOCOPI_STATUS_BAR_PRIORITY = 0;
const LOCOPI_VSCODE_API_BASELINE = "1.128.0";
const LOCOPI_STATUS_PROBE_TIMEOUT_MS = 5000;

/**
 * @typedef {object} LocopiStatusSurfaceController
 * @property {() => Promise<void>} refresh
 * @property {boolean} chatStatusItemAvailable
 */

/**
 * @typedef {object} VscodeCommandApi
 * @property {{ registerCommand(command: string, callback: (...args: unknown[]) => unknown): { dispose(): void }, executeCommand(command: string, ...args: unknown[]): Thenable<unknown> }} commands
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"] & { getConfiguration(section?: string): { get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void> } }} workspace
 * @property {typeof import("vscode").MarkdownString} [MarkdownString]
 * @property {typeof import("vscode").StatusBarAlignment} [StatusBarAlignment]
 * @property {typeof import("vscode").ViewColumn} [ViewColumn]
 * @property {unknown} [ChatResponseThinkingProgressPart]
 * @property {unknown} [LanguageModelThinkingPart]
 * @property {string} [version]
 * @property {{ showInformationMessage(message: string, ...items: string[]): Thenable<string | undefined>, showWarningMessage(message: string, ...items: string[]): Thenable<string | undefined>, showErrorMessage(message: string, ...items: string[]): Thenable<string | undefined>, showInputBox(options?: import("vscode").InputBoxOptions): Thenable<string | undefined>, showQuickPick(items: readonly object[], options?: import("vscode").QuickPickOptions): Thenable<* | undefined>, createStatusBarItem?: unknown, createChatStatusItem?: unknown, createWebviewPanel?: unknown }} window
 * @property {{ Global: unknown }} ConfigurationTarget
 */

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiCommands(context, vscode, options = {}) {
  const statusSurfaces = registerLocopiStatusSurfaces(context, vscode);
  context.subscriptions.push(
    vscode.commands.registerCommand(LOCOPI_COMMANDS.manage, () => showLocopiManageMenu(context, vscode)),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.status, async () => {
      await showLocopiStatus(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.showDiagnostics, () => options.logger?.show()),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.selectProvider, async () => {
      await selectLocopiProvider(vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.selectModel, async () => {
      await selectLocopiModel(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.manageLmStudioModels, async () => {
      await manageLmStudioModels(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.showInlineCompletionOptions, async () => {
      await showLocopiInlineCompletionOptions(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.selectInlineCompletionModel, async () => {
      await selectLocopiInlineCompletionModel(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.toggleInlineCompletions, async () => {
      await toggleLocopiInlineCompletions(vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.setApiKey, async () => {
      await setLocopiApiKey(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.clearApiKey, async () => {
      await clearLocopiApiKey(context, vscode);
      await statusSurfaces?.refresh();
    }),
    vscode.commands.registerCommand(LOCOPI_COMMANDS.refreshModels, async () => {
      refreshLocopiLanguageModels();
      await statusSurfaces?.refresh();
    })
  );
}

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @returns {LocopiStatusSurfaceController | undefined}
 */
function registerLocopiStatusSurfaces(context, vscode) {
  const controllers = [
    registerLocopiStatusBar(context, vscode),
    registerLocopiChatStatusItem(context, vscode)
  ].filter((controller) => controller !== undefined);
  if (controllers.length === 0) {
    return;
  }

  const refresh = async () => {
    await Promise.all(controllers.map((controller) => controller.refresh()));
  };
  const onDidChangeConfiguration = /** @type {{ onDidChangeConfiguration?: (listener: (event: { affectsConfiguration?(section: string): boolean }) => void) => { dispose(): void } }} */ (vscode.workspace).onDidChangeConfiguration;
  const configurationChangeSubscription = onDidChangeConfiguration?.((event) => {
    if (event.affectsConfiguration?.("locopi")) {
      void refresh();
    }
  });
  if (configurationChangeSubscription) {
    context.subscriptions.push(configurationChangeSubscription);
  }

  return {
    chatStatusItemAvailable: controllers.some((controller) => controller.chatStatusItemAvailable),
    refresh
  };
}

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @returns {LocopiStatusSurfaceController | undefined}
 */
function registerLocopiStatusBar(context, vscode) {
  if (typeof vscode.window.createStatusBarItem !== "function") {
    return;
  }

  const createStatusBarItem = /** @type {(alignment?: unknown, priority?: number) => { name?: string, text: string, tooltip?: string | object, command?: unknown, show(): void, dispose(): void }} */ (vscode.window.createStatusBarItem);
  const item = createStatusBarItem(vscode.StatusBarAlignment?.Right, LOCOPI_STATUS_BAR_PRIORITY);
  item.name = "Locopi";
  item.text = LOCOPI_STATUS_BAR_TEXT;
  item.tooltip = locopiStatusTooltip(vscode);
  item.command = LOCOPI_COMMANDS.status;
  item.show();

  const refresh = () => refreshLocopiStatusBar(context, vscode, item);
  context.subscriptions.push(item);
  void refresh();
  return { refresh, chatStatusItemAvailable: false };
}

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @returns {LocopiStatusSurfaceController | undefined}
 */
function registerLocopiChatStatusItem(context, vscode) {
  if (typeof vscode.window.createChatStatusItem !== "function") {
    return;
  }

  const createChatStatusItem = /** @type {(id: string) => { title?: string, description?: string, detail?: string, tooltip?: string | object, command?: unknown, show(): void, dispose(): void }} */ (vscode.window.createChatStatusItem);
  const item = createChatStatusItem("locopi.status");
  item.title = "Locopi";
  item.description = "$(sync~spin) Reading status";
  item.detail = "Local endpoint VS Code Chat provider";
  item.command = LOCOPI_COMMANDS.status;
  item.tooltip = "Locopi status";
  item.show();

  const refresh = () => refreshLocopiChatStatusItem(context, vscode, item);
  context.subscriptions.push(item);
  void refresh();
  return { refresh, chatStatusItemAvailable: true };
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 * @param {{ tooltip?: string | object }} item
 */
async function refreshLocopiStatusBar(context, vscode, item) {
  try {
    const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
    item.tooltip = locopiStatusTooltip(vscode, runtime);
  } catch {
    item.tooltip = locopiStatusTooltip(vscode);
  }
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 * @param {{ title?: string, description?: string, detail?: string, tooltip?: string | object, show(): void }} item
 */
async function refreshLocopiChatStatusItem(context, vscode, item) {
  try {
    const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
    writeLocopiChatStatusItem(item, runtime);
  } catch {
    item.title = "Locopi";
    item.description = "$(warning) Status unavailable";
    item.detail = locopiChatStatusCommandLinks([
      [LOCOPI_COMMANDS.status, "Open Status"],
      [LOCOPI_COMMANDS.showDiagnostics, "Diagnostics"]
    ]);
    item.tooltip = "Locopi status could not be read.";
    item.show();
  }
}

/**
 * @param {{ title?: string, description?: string, detail?: string, tooltip?: string | object, show(): void }} item
 * @param {import("./runtime.js").LocopiRuntime} runtime
 */
function writeLocopiChatStatusItem(item, runtime) {
  const configuration = runtime.configuration;
  const authDescription = configuration.authMode === "apiKey"
    ? (runtime.apiKey ? "$(key) API key stored" : "$(warning) API key missing")
    : "$(check) Local endpoint";
  item.title = "Locopi";
  item.description = `${authDescription} · ${configuration.provider}`;
  item.detail = [
    `$(server) Base URL: ${escapeMarkdownText(locopiProviderBaseUrl(configuration))}`,
    `$(hubot) Model: ${escapeMarkdownText(configuration.model)}`,
    `$(sparkle) Inline completions: ${configuration.inlineCompletions.enabled ? "Enabled" : "Disabled"} · ${escapeMarkdownText(configuration.inlineCompletions.model)}`,
    locopiChatStatusCommandLinks([
      [LOCOPI_COMMANDS.status, "Open Status"],
      [LOCOPI_COMMANDS.showInlineCompletionOptions, "Inline Options"],
      [LOCOPI_COMMANDS.selectModel, "Select Model"],
      [LOCOPI_COMMANDS.showDiagnostics, "Diagnostics"]
    ])
  ].join("\n");
  item.tooltip = "Locopi contributes local endpoint status to VS Code's native Chat status dashboard when available.";
  item.show();
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function showLocopiManageMenu(context, vscode) {
  const selection = await vscode.window.showQuickPick([
    { label: "Show Status Dashboard", command: LOCOPI_COMMANDS.status },
    { label: "Show Diagnostics", command: LOCOPI_COMMANDS.showDiagnostics },
    { label: "Select Provider", command: LOCOPI_COMMANDS.selectProvider },
    { label: "Select Model", command: LOCOPI_COMMANDS.selectModel },
    { label: "Manage LM Studio Models", command: LOCOPI_COMMANDS.manageLmStudioModels },
    { label: "Inline Completion Options", command: LOCOPI_COMMANDS.showInlineCompletionOptions },
    { label: "Set API Key", command: LOCOPI_COMMANDS.setApiKey },
    { label: "Clear API Key", command: LOCOPI_COMMANDS.clearApiKey },
    { label: "Refresh Models", command: LOCOPI_COMMANDS.refreshModels }
  ], { title: "Manage Locopi" });

  if (selection) {
    await vscode.commands.executeCommand(selection.command);
  }
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function manageLmStudioModels(context, vscode) {
  const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
  const baseUrl = await resolveLmStudioRestBaseUrl(runtime);
  const action = await vscode.window.showQuickPick([
    { label: "Load configured model", value: "load", description: runtime.configuration.model },
    { label: "Unload a model instance", value: "unload" },
    { label: "Download a model", value: "download" },
    { label: "Check download status", value: "status" }
  ], { title: "Manage LM Studio Models" });
  if (!action) {
    return;
  }

  if (action.value === "load") {
    await loadLmStudioRestModel({ baseUrl, model: runtime.configuration.model, apiKey: runtime.apiKey });
    refreshLocopiLanguageModels();
    await vscode.window.showInformationMessage(`Loaded LM Studio model ${runtime.configuration.model}.`);
    return;
  }

  if (action.value === "unload") {
    const models = await listLmStudioRestModels({ baseUrl, apiKey: runtime.apiKey });
    const instances = models.filter((model) => model.instanceId).map((model) => ({ label: model.name, description: model.instanceId, instanceId: model.instanceId }));
    const selected = await vscode.window.showQuickPick(instances, { title: "Unload LM Studio Model Instance", placeHolder: instances.length > 0 ? undefined : "No loaded LLM instances found" });
    if (selected?.instanceId) {
      await unloadLmStudioRestModel({ baseUrl, instanceId: selected.instanceId, apiKey: runtime.apiKey });
      refreshLocopiLanguageModels();
      await vscode.window.showInformationMessage(`Unloaded LM Studio model ${selected.label}.`);
    }
    return;
  }

  if (action.value === "download") {
    const modelInput = await vscode.window.showInputBox({ title: "Download LM Studio Model", prompt: "Model repository or identifier", ignoreFocusOut: true });
    const model = modelInput?.trim();
    if (!model) {
      return;
    }
    const quantizationInput = await vscode.window.showInputBox({ title: "LM Studio Quantization", prompt: "Optional quantization, such as Q4_K_M", ignoreFocusOut: true });
    const quantization = quantizationInput?.trim();
    const result = await downloadLmStudioRestModel({ baseUrl, model, ...(quantization ? { quantization } : {}), apiKey: runtime.apiKey });
    await vscode.window.showInformationMessage(`LM Studio download started${lmStudioDownloadJobSuffix(result)}.`);
    return;
  }

  const jobIdInput = await vscode.window.showInputBox({ title: "LM Studio Download Status", prompt: "Download job ID", ignoreFocusOut: true });
  const jobId = jobIdInput?.trim();
  if (jobId) {
    const result = await getLmStudioRestModelDownloadStatus({ baseUrl, jobId, apiKey: runtime.apiKey });
    await vscode.window.showInformationMessage(`LM Studio download status: ${lmStudioDownloadStatusText(result)}`);
  }
}

/** @param {unknown} value */
function lmStudioDownloadJobSuffix(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "";
  }
  const jobId = /** @type {Record<string, unknown>} */ (value).job_id;
  return typeof jobId === "string" ? ` (job ${jobId})` : "";
}

/** @param {unknown} value */
function lmStudioDownloadStatusText(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return String(value);
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const status = typeof record.status === "string" ? record.status : JSON.stringify(record);
  const progress = typeof record.progress === "number" ? ` (${Math.round(record.progress * 100)}%)` : "";
  return `${status}${progress}`;
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function showLocopiStatus(context, vscode) {
  const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
  if (typeof vscode.window.createWebviewPanel !== "function") {
    const diagnostics = await readLocopiFeatureDiagnostics(runtime, vscode);
    await vscode.window.showInformationMessage(locopiPlainStatus(runtime, diagnostics));
    return;
  }

  const createWebviewPanel = /** @type {(viewType: string, title: string, showOptions: unknown, options?: object) => { webview: { html: string }, reveal?: () => void, dispose(): void }} */ (vscode.window.createWebviewPanel);
  const panel = createWebviewPanel("locopi.status", "Locopi Status", vscode.ViewColumn?.One ?? 1, { enableCommandUris: true });
  panel.webview.html = locopiStatusDashboardHtml(runtime, createLocopiFeatureDiagnostics(runtime, vscode));
  panel.webview.html = locopiStatusDashboardHtml(runtime, await readLocopiFeatureDiagnostics(runtime, vscode));
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {LocopiFeatureDiagnostics} diagnostics
 */
function locopiPlainStatus(runtime, diagnostics) {
  const configuration = runtime.configuration;
  const authState = configuration.authMode === "apiKey" ? (runtime.apiKey ? "API key stored" : "API key missing") : "No auth";
  return [
    `Locopi provider: ${configuration.provider}`,
    `Base URL: ${locopiProviderBaseUrl(configuration)}`,
    `Model: ${configuration.model}`,
    `Inline completions: ${configuration.inlineCompletions.enabled ? "enabled" : "disabled"} (${configuration.inlineCompletions.model})`,
    `Auth: ${authState}`,
    `VS Code API baseline: ${diagnostics.apiBaseline}`,
    `Model catalog: ${diagnostics.modelCatalog}`,
    `Generation route: ${diagnostics.generationRoute}`,
    `Tool calling: ${diagnostics.toolCalling.value}`,
    `Image input: ${diagnostics.imageInput.value}`,
    `Native thinking: ${diagnostics.nativeThinking.value}`,
    `Usage reporting: ${diagnostics.usage.value}`
  ].join("\n");
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {import("./runtime.js").LocopiRuntime} [runtime]
 */
function locopiStatusTooltip(vscode, runtime) {
  const markdown = [
    "**Locopi**",
    "",
    locopiStatusSummaryTable(runtime),
    "",
    ...locopiStatusMarkdownCommandLinks([
      [LOCOPI_COMMANDS.status, "Open Status"],
      [LOCOPI_COMMANDS.showInlineCompletionOptions, "Inline Options"],
      [LOCOPI_COMMANDS.selectModel, "Select Model"],
      [LOCOPI_COMMANDS.showDiagnostics, "Diagnostics"]
    ]),
    "",
    "Click for the full Locopi dashboard."
  ].join("\n");

  if (typeof vscode.MarkdownString !== "function") {
    return markdown;
  }

  const tooltip = new vscode.MarkdownString(markdown, true);
  tooltip.supportHtml = true;
  tooltip.isTrusted = {
    enabledCommands: [
      LOCOPI_COMMANDS.status,
      LOCOPI_COMMANDS.showInlineCompletionOptions,
      LOCOPI_COMMANDS.selectModel,
      LOCOPI_COMMANDS.showDiagnostics
    ]
  };
  return tooltip;
}

/** @param {import("./runtime.js").LocopiRuntime | undefined} runtime */
function locopiStatusSummaryTable(runtime) {
  if (!runtime) {
    return [
      "<table><tbody>",
      locopiStatusTableRow("$(sync~spin) Status", "Loading"),
      "</tbody></table>"
    ].join("");
  }

  const configuration = runtime.configuration;
  const authState = configuration.authMode === "apiKey" ? (runtime.apiKey ? "API key stored" : "API key missing") : "No auth";
  return [
    "<table><tbody>",
    locopiStatusTableRow("$(server) Provider", configuration.provider),
    locopiStatusTableRow("$(link) Base URL", locopiProviderBaseUrl(configuration)),
    locopiStatusTableRow("$(hubot) Model", configuration.model),
    locopiStatusTableRow("$(sparkle) Inline", `${configuration.inlineCompletions.enabled ? "On" : "Off"} · ${configuration.inlineCompletions.model}`),
    locopiStatusTableRow(configuration.authMode === "apiKey" && !runtime.apiKey ? "$(warning) Auth" : "$(key) Auth", authState),
    "</tbody></table>"
  ].join("");
}

/**
 * @param {string} label
 * @param {string} detail
 */
function locopiStatusTableRow(label, detail) {
  return `<tr><th scope="row" style="text-align: left; padding-right: 1em; white-space: nowrap">${htmlText(label)}</th><td>${htmlText(detail)}</td></tr>`;
}

/**
 * @typedef {object} LocopiFeatureState
 * @property {string} value
 * @property {string} detail
 * @property {"good" | "warning" | "muted"} tone
 */

/**
 * @typedef {object} LocopiFeatureDiagnostics
 * @property {string} apiBaseline
 * @property {string} apiDetail
 * @property {string} modelCatalog
 * @property {string} generationRoute
 * @property {string} metadataRoute
 * @property {LocopiFeatureState} agentMode
 * @property {LocopiFeatureState} modelCustomization
 * @property {LocopiFeatureState} toolCalling
 * @property {LocopiFeatureState} imageInput
 * @property {LocopiFeatureState} nativeThinking
 * @property {LocopiFeatureState} usage
 */

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {VscodeCommandApi} vscode
 * @returns {Promise<LocopiFeatureDiagnostics>}
 */
async function readLocopiFeatureDiagnostics(runtime, vscode) {
  /** @type {import("../local-api/openai-compatible.js").LocalModelSummary[]} */
  let models = [];
  let modelCatalog;
  try {
    models = await listLocalModels(runtime, AbortSignal.timeout(LOCOPI_STATUS_PROBE_TIMEOUT_MS));
    modelCatalog = models.length === 0 ? "No models discovered" : `${models.length} model${models.length === 1 ? "" : "s"} discovered`;
  } catch (error) {
    modelCatalog = `Probe failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  return createLocopiFeatureDiagnostics(runtime, vscode, models, modelCatalog);
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {Pick<VscodeCommandApi, "ChatResponseThinkingProgressPart" | "LanguageModelThinkingPart" | "version">} [vscode]
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} [models]
 * @param {string} [modelCatalog]
 * @returns {LocopiFeatureDiagnostics}
 */
function createLocopiFeatureDiagnostics(runtime, vscode = {}, models = [], modelCatalog = "Checking model catalog…") {
  const configuration = runtime.configuration;
  const selectedModel = models.find((model) => model.id === configuration.model || model.name === configuration.model);
  const toolCalling = locopiCapabilityFeatureState(configuration.toolCalling, selectedModel?.toolCalling);
  const imageInput = locopiCapabilityFeatureState(configuration.imageInput, selectedModel?.vision);
  const nativeThinkingParts = [vscode.LanguageModelThinkingPart, vscode.ChatResponseThinkingProgressPart].filter(Boolean).length;
  /** @type {LocopiFeatureState} */
  let nativeThinking = { value: "Unavailable", detail: "This host does not expose Locopi's proposed native thinking part APIs.", tone: "muted" };
  if (nativeThinkingParts === 2) {
    nativeThinking = { value: "Available", detail: "Native thinking parts are available for both model-provider and @locopi responses.", tone: "good" };
  } else if (nativeThinkingParts === 1) {
    nativeThinking = { value: "Partially available", detail: "This host exposes one of the two native thinking progress APIs.", tone: "warning" };
  }
  const generationRoute = locopiGenerationRoute(configuration);
  const metadataRoute = locopiLmStudioMetadataAvailable(configuration)
    ? "LM Studio native /api/v1 metadata and model loading enabled"
    : "LM Studio native metadata discovery disabled";
  /** @type {LocopiFeatureState} */
  let agentMode = { value: "Pending metadata", detail: "Agent mode is advertised after tool capability metadata is available.", tone: "warning" };
  if (toolCalling.value === "Enabled") {
    agentMode = { value: "Enabled", detail: "Tool-capable models advertise agent mode and the apply-patch edit tool.", tone: "good" };
  } else if (toolCalling.value === "Disabled") {
    agentMode = { value: "Disabled", detail: "Agent mode requires tool-calling support.", tone: "muted" };
  }
  const usage = configuration.provider === LOCOPI_PROVIDERS.ollama
    ? { value: "Not on native route", detail: "Usage parts are emitted by Locopi's OpenAI-compatible generation pipeline when reported by the server.", tone: /** @type {const} */ ("muted") }
    : { value: "Supported", detail: "Token, cache, and reasoning usage is forwarded when the endpoint reports it.", tone: /** @type {const} */ ("good") };

  return {
    apiBaseline: `VS Code ${LOCOPI_VSCODE_API_BASELINE}`,
    apiDetail: `Host: ${vscode.version || "unknown"} · chatProvider, chatStatusItem, languageModelThinkingPart`,
    modelCatalog,
    generationRoute,
    metadataRoute,
    agentMode,
    modelCustomization: {
      value: "Available",
      detail: "Per-model context size, output-token cap, and temperature controls are advertised to VS Code.",
      tone: "good"
    },
    toolCalling,
    imageInput,
    nativeThinking,
    usage
  };
}

/** @param {import("./configuration.js").LocopiConfiguration} configuration */
function locopiLmStudioMetadataAvailable(configuration) {
  if (!configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.lmstudioRest)) {
    return false;
  }
  if (configuration.provider === LOCOPI_PROVIDERS.lmstudioRest) {
    return true;
  }
  try {
    return !/(?:^|\/)v1\/?$/u.test(new URL(configuration.baseUrl).pathname);
  } catch {
    return !/(?:^|\/)v1\/?$/u.test(configuration.baseUrl);
  }
}

/**
 * @param {import("./configuration.js").LocopiCapabilityMode} mode
 * @param {boolean | undefined} advertised
 * @returns {LocopiFeatureState}
 */
function locopiCapabilityFeatureState(mode, advertised) {
  if (mode === "on") {
    return { value: "Enabled", detail: "Forced on by Locopi configuration.", tone: "good" };
  }
  if (mode === "off") {
    return { value: "Disabled", detail: "Forced off by Locopi configuration.", tone: "muted" };
  }
  if (advertised === true) {
    return { value: "Enabled", detail: "Advertised by selected model metadata.", tone: "good" };
  }
  if (advertised === false) {
    return { value: "Disabled", detail: "Selected model metadata reports no support.", tone: "muted" };
  }
  return { value: "Unknown", detail: "The selected model has not advertised this capability.", tone: "warning" };
}

/** @param {import("./configuration.js").LocopiConfiguration} configuration */
function locopiGenerationRoute(configuration) {
  if (configuration.inferenceProtocol !== "auto") {
    return configuration.inferenceProtocol === "lmstudio-rest"
      ? "LM Studio native /api/v1/chat"
      : `OpenAI-compatible ${configuration.inferenceProtocol}`;
  }
  if (configuration.provider === LOCOPI_PROVIDERS.lmstudioRest) {
    return "Auto: Responses → Chat Completions → native /api/v1/chat when no VS Code custom tools are offered";
  }
  if (configuration.provider === LOCOPI_PROVIDERS.unslothStudio) {
    const serverTools = configuration.unslothServerTools.length > 0 ? `; server tools: ${configuration.unslothServerTools.join(", ")}` : "; server tools disabled";
    return `Auto: Responses → Chat Completions${serverTools}`;
  }
  if (configuration.provider === LOCOPI_PROVIDERS.openaiCompatible) {
    return `OpenAI-compatible ${configuration.openaiEndpoint}`;
  }
  return "Native Ollama /api generation";
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {LocopiFeatureDiagnostics} [diagnostics]
 */
export function locopiStatusDashboardHtml(runtime, diagnostics = createLocopiFeatureDiagnostics(runtime)) {
  const configuration = runtime.configuration;
  const cards = [
    locopiDashboardCardHtml("Provider", configuration.provider, "Local endpoint family used for requests."),
    locopiDashboardCardHtml("Base URL", locopiProviderBaseUrl(configuration), "Target local server endpoint."),
    locopiDashboardCardHtml("Model", configuration.model, "Fallback model advertised to VS Code Chat."),
    locopiDashboardCardHtml("Inline completions", configuration.inlineCompletions.enabled ? "Enabled" : "Disabled", `Model: ${configuration.inlineCompletions.model}`),
    locopiDashboardCardHtml("Authentication", configuration.authMode === "apiKey" ? (runtime.apiKey ? "API key stored" : "API key missing") : "No auth", "Secrets are stored in VS Code SecretStorage.")
  ];
  const features = [
    ["API baseline", diagnostics.apiBaseline, diagnostics.apiDetail, "good"],
    ["Agent mode", diagnostics.agentMode.value, diagnostics.agentMode.detail, diagnostics.agentMode.tone],
    ["Model customization", diagnostics.modelCustomization.value, diagnostics.modelCustomization.detail, diagnostics.modelCustomization.tone],
    ["Tool calling", diagnostics.toolCalling.value, diagnostics.toolCalling.detail, diagnostics.toolCalling.tone],
    ["Image input", diagnostics.imageInput.value, diagnostics.imageInput.detail, diagnostics.imageInput.tone],
    ["Native thinking", diagnostics.nativeThinking.value, diagnostics.nativeThinking.detail, diagnostics.nativeThinking.tone],
    ["Usage reporting", diagnostics.usage.value, diagnostics.usage.detail, diagnostics.usage.tone]
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Locopi Status</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; padding: 28px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
.hero { border: 1px solid var(--vscode-panel-border); border-radius: 16px; padding: 24px; background: linear-gradient(135deg, rgba(46, 160, 67, .16), rgba(56, 139, 253, .12)); }
h1 { margin: 0 0 8px; font-size: 28px; }
.subtitle { margin: 0; color: var(--vscode-descriptionForeground); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 18px; }
.card { border: 1px solid var(--vscode-panel-border); border-radius: 12px; padding: 16px; background: var(--vscode-editorWidget-background); }
.label { color: var(--vscode-descriptionForeground); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
.value { margin-top: 8px; font-size: 18px; overflow-wrap: anywhere; }
.detail { margin-top: 8px; color: var(--vscode-descriptionForeground); }
.section { margin-top: 24px; }
.section h2 { margin: 0 0 6px; font-size: 20px; }
.feature { display: grid; grid-template-columns: minmax(140px, .7fr) minmax(150px, .6fr) minmax(240px, 1.7fr); gap: 14px; align-items: baseline; border-top: 1px solid var(--vscode-panel-border); padding: 12px 0; }
.feature:first-child { border-top: 0; }
.feature-name { font-weight: 600; }
.badge { justify-self: start; border-radius: 999px; padding: 3px 9px; font-size: 12px; }
.badge.good { color: var(--vscode-testing-iconPassed); background: color-mix(in srgb, var(--vscode-testing-iconPassed) 14%, transparent); }
.badge.warning { color: var(--vscode-list-warningForeground); background: color-mix(in srgb, var(--vscode-list-warningForeground) 14%, transparent); }
.badge.muted { color: var(--vscode-descriptionForeground); background: var(--vscode-badge-background); }
.routes { display: grid; gap: 8px; margin-top: 12px; color: var(--vscode-descriptionForeground); }
.routes strong { color: var(--vscode-foreground); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
a.button { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-radius: 8px; padding: 8px 12px; text-decoration: none; }
a.button.secondary { color: var(--vscode-textLink-foreground); background: var(--vscode-button-secondaryBackground); }
</style>
</head>
<body>
<section class="hero">
  <h1>Locopi Status</h1>
  <p class="subtitle">Local model provider for VS Code Chat and inline completions.</p>
  <div class="grid">${cards.join("")}</div>
  <section class="section">
    <h2>Provider diagnostics</h2>
    <p class="subtitle">Feature availability for the configured endpoint and selected model.</p>
    <div class="routes">
      <div><strong>Model catalog:</strong> ${htmlText(diagnostics.modelCatalog)}</div>
      <div><strong>Generation:</strong> ${htmlText(diagnostics.generationRoute)}</div>
      <div><strong>Metadata:</strong> ${htmlText(diagnostics.metadataRoute)}</div>
    </div>
    <div class="feature-list">${features.map(([label, value, detail, tone]) => locopiDashboardFeatureHtml(label, value, detail, /** @type {LocopiFeatureState["tone"]} */ (tone))).join("")}</div>
  </section>
  <div class="actions">
    <a class="button" href="command:${LOCOPI_COMMANDS.selectModel}">Select Model</a>
    <a class="button" href="command:${LOCOPI_COMMANDS.showInlineCompletionOptions}">Inline Options</a>
    <a class="button secondary" href="command:${LOCOPI_COMMANDS.selectProvider}">Select Provider</a>
    <a class="button secondary" href="command:${LOCOPI_COMMANDS.showDiagnostics}">Diagnostics</a>
  </div>
</section>
</body>
</html>`;
}

/**
 * @param {string} label
 * @param {string} value
 * @param {string} detail
 * @param {LocopiFeatureState["tone"]} tone
 */
function locopiDashboardFeatureHtml(label, value, detail, tone) {
  return `<div class="feature"><div class="feature-name">${htmlText(label)}</div><div class="badge ${tone}">${htmlText(value)}</div><div class="detail">${htmlText(detail)}</div></div>`;
}

/**
 * @param {string} label
 * @param {string} value
 * @param {string} detail
 */
function locopiDashboardCardHtml(label, value, detail) {
  return `<article class="card"><div class="label">${htmlText(label)}</div><div class="value">${htmlText(value)}</div><div class="detail">${htmlText(detail)}</div></article>`;
}

/** @param {Array<[string, string]>} links */
function locopiStatusMarkdownCommandLinks(links) {
  return links.map(([command, label]) => `[$(chevron-right) ${escapeMarkdownText(label)}](command:${command})`);
}

/** @param {Array<[string, string]>} links */
function locopiChatStatusCommandLinks(links) {
  return links.map(([command, label]) => `[${escapeMarkdownText(label)}](command:${command})`).join(" · ");
}

/** @param {string} value */
function escapeMarkdownText(value) {
  const escape = String.fromCodePoint(92);
  return value.replaceAll(escape, escape.repeat(2)).replaceAll("[", `${escape}[`).replaceAll("]", `${escape}]`);
}

/** @param {string} value */
function htmlText(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** @param {VscodeCommandApi} vscode */
async function selectLocopiProvider(vscode) {
  const selection = await vscode.window.showQuickPick([
    { label: "OpenAI-compatible", description: "LM Studio /v1, Ollama OpenAI compatibility, and similar servers", value: LOCOPI_PROVIDERS.openaiCompatible },
    { label: "LM Studio", description: "Native management plus Responses, Chat Completions, and native v1 inference", value: LOCOPI_PROVIDERS.lmstudioRest },
    { label: "Unsloth Studio", description: "Authenticated local API, usually http://localhost:8888/v1", value: LOCOPI_PROVIDERS.unslothStudio },
    { label: "Ollama", description: "Ollama native /api endpoints", value: LOCOPI_PROVIDERS.ollama }
  ], { title: "Select Locopi Provider" });

  if (!selection) {
    return;
  }

  await vscode.workspace.getConfiguration("locopi").update("provider", selection.value, vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration("locopi").update("baseUrl", defaultProviderBaseUrl(selection.value), vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration("locopi").update("authMode", selection.value === LOCOPI_PROVIDERS.unslothStudio ? "apiKey" : "none", vscode.ConfigurationTarget.Global);
  refreshLocopiLanguageModels();
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function selectLocopiModel(context, vscode) {
  const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
  let models;
  try {
    models = await listLocalModels(runtime);
  } catch (error) {
    await vscode.window.showErrorMessage(`Locopi could not list models: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  const items = models.map((model) => ({
    label: model.id,
    description: model.name === model.id ? model.family : model.name,
    detail: model.contextWindow ? `Context: ${model.contextWindow} tokens` : undefined,
    modelId: model.id
  }));

  if (items.length === 0) {
    await vscode.window.showWarningMessage("Locopi did not receive any chat models from the local endpoint.");
    return;
  }

  const selection = await vscode.window.showQuickPick(items, { title: "Select Locopi Fallback Model" });
  if (!selection) {
    return;
  }

  await vscode.workspace.getConfiguration("locopi").update("model", selection.modelId, vscode.ConfigurationTarget.Global);
  refreshLocopiLanguageModels();
}

/**
 * @param {unknown} _context
 * @param {VscodeCommandApi} vscode
 */
async function showLocopiInlineCompletionOptions(_context, vscode) {
  const configuration = readLocopiConfiguration(vscode);
  const selection = await vscode.window.showQuickPick([
    {
      label: configuration.inlineCompletions.enabled ? "Disable Inline Completions" : "Enable Inline Completions",
      description: configuration.inlineCompletions.enabled ? "Turn off Locopi inline completions" : "Use the local endpoint for editor ghost text",
      command: LOCOPI_COMMANDS.toggleInlineCompletions
    },
    {
      label: "Select Inline Completion Model",
      description: configuration.inlineCompletions.model,
      command: LOCOPI_COMMANDS.selectInlineCompletionModel
    },
    {
      label: "Open Inline Completion Settings",
      description: "Edit locopi.inlineCompletions.* settings",
      command: "workbench.action.openSettings",
      args: ["@ext:shortfuse.locopi inlineCompletions"]
    }
  ], { title: "Locopi Inline Completion Options" });

  if (selection) {
    await vscode.commands.executeCommand(selection.command, ...(Array.isArray(selection.args) ? selection.args : []));
  }
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function selectLocopiInlineCompletionModel(context, vscode) {
  const runtime = await readLocopiRuntime(/** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context), vscode);
  /** @type {{ label: string, description?: string, detail?: string, modelId: string }[]} */
  const items = [{
    label: "Auto",
    description: "Prefer advertised code/autocomplete models, then fall back to locopi.model",
    modelId: LOCOPI_INLINE_COMPLETION_MODEL_AUTO
  }];

  try {
    const models = await listLocalModels(runtime);
    items.push(...models.map((model) => ({
      label: model.id,
      description: model.name === model.id ? model.family : model.name,
      detail: model.contextWindow ? `Context: ${model.contextWindow} tokens` : undefined,
      modelId: model.id
    })));
  } catch (error) {
    await vscode.window.showWarningMessage(`Locopi could not list inline completion models: ${error instanceof Error ? error.message : String(error)}`);
  }

  const selection = await vscode.window.showQuickPick(items, { title: "Select Locopi Inline Completion Model" });
  if (!selection) {
    return;
  }

  await vscode.workspace.getConfiguration("locopi").update("inlineCompletions.model", selection.modelId, vscode.ConfigurationTarget.Global);
}

/** @param {VscodeCommandApi} vscode */
async function toggleLocopiInlineCompletions(vscode) {
  const configuration = readLocopiConfiguration(vscode);
  await vscode.workspace.getConfiguration("locopi").update("inlineCompletions.enabled", !configuration.inlineCompletions.enabled, vscode.ConfigurationTarget.Global);
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function setLocopiApiKey(context, vscode) {
  const apiKey = await vscode.window.showInputBox({
    title: "Set Locopi API Key",
    prompt: "Stores the key in VS Code SecretStorage and sends it as a bearer token when locopi.authMode is apiKey.",
    password: true,
    ignoreFocusOut: true
  });
  if (!apiKey) {
    return;
  }

  await storeLocopiApiKey(/** @type {{ secrets: { store(key: string, value: string): Thenable<void> | Promise<void> } }} */ (context), apiKey);
  await vscode.workspace.getConfiguration("locopi").update("authMode", "apiKey", vscode.ConfigurationTarget.Global);
  refreshLocopiLanguageModels();
  await vscode.window.showInformationMessage("Locopi API key stored.");
}

/**
 * @param {unknown} context
 * @param {VscodeCommandApi} vscode
 */
async function clearLocopiApiKey(context, vscode) {
  await deleteLocopiApiKey(/** @type {{ secrets: { delete(key: string): Thenable<void> | Promise<void> } }} */ (context));
  refreshLocopiLanguageModels();
  await vscode.window.showInformationMessage("Locopi API key cleared.");
}

/** @param {VscodeCommandApi} vscode */
export function locopiStatusText(vscode) {
  const configuration = readLocopiConfiguration(vscode);
  return `${configuration.provider} ${locopiProviderBaseUrl(configuration)} ${configuration.model}`;
}
