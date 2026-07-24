import { listLocalModels, resolveLmStudioRestBaseUrl } from "../local-api/client.js";
import { downloadLmStudioRestModel, getLmStudioRestModelDownloadStatus, listLmStudioRestModels, loadLmStudioRestModel, unloadLmStudioRestModel } from "../local-api/lmstudio-rest.js";
import { DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS, DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS, defaultProviderBaseUrl, LOCOPI_CONFIGURATION_SECTION, LOCOPI_PROVIDERS, locopiProviderBaseUrl, readLocopiConfiguration } from "./configuration.js";
import { noopLocopiLogger } from "./diagnostics.js";
import { LOCOPI_INLINE_COMPLETION_MODEL_AUTO } from "./inline-completions.js";
import { onLocopiInstructionReplacementSnapshot, readLocopiInstructionReplacementSnapshots } from "./instruction-replacements.js";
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
const LOCOPI_VSCODE_API_BASELINE = "1.129.0";
const LOCOPI_STATUS_PROBE_TIMEOUT_MS = 5000;

/**
 * @typedef {object} StatusPanelConfigurationInspectResult
 * @property {string | number | boolean | undefined} [defaultValue]
 * @property {string | number | boolean | undefined} [globalValue]
 * @property {string | number | boolean | undefined} [workspaceValue]
 * @property {string | number | boolean | undefined} [workspaceFolderValue]
 * @property {string | number | boolean | undefined} [globalLanguageValue]
 * @property {string | number | boolean | undefined} [workspaceLanguageValue]
 * @property {string | number | boolean | undefined} [workspaceFolderLanguageValue]
 */

/**
 * @typedef {object} StatusPanelSetting
 * @property {string} key
 * @property {string | number | boolean} value
 * @property {string} source
 * @property {string | number | boolean | undefined} [recommended]
 */

/**
 * @typedef {object} StatusPanelFeatureAuditItem
 * @property {string} title
 * @property {'enabled' | 'limited' | 'disabled' | 'info'} state
 * @property {string} summary
 * @property {string} detail
 * @property {StatusPanelSetting[]} settings
 */

/**
 * @typedef {object} StatusPanelUtilityRouting
 * @property {boolean} available
 * @property {'none' | 'mainAgent' | 'copilot' | 'specific' | 'external'} mode
 * @property {'custom' | 'required'} state
 * @property {string} utilityModel
 * @property {string} utilitySmallModel
 * @property {string} selectedUtilityModel
 * @property {string} selectedUtilitySmallModel
 * @property {string} summary
 */

/**
 * @typedef {object} LocopiStatusSurfaceController
 * @property {() => Promise<void>} refresh
 * @property {boolean} chatStatusItemAvailable
 */

/**
 * @typedef {object} VscodeCommandApi
 * @property {{ registerCommand(command: string, callback: (...args: unknown[]) => unknown): { dispose(): void }, executeCommand(command: string, ...args: unknown[]): Thenable<unknown> }} commands
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"] & { getConfiguration(section?: string): { get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void>, inspect?(key: string): StatusPanelConfigurationInspectResult | undefined } }} workspace
 * @property {typeof import("vscode").MarkdownString} [MarkdownString]
 * @property {typeof import("vscode").StatusBarAlignment} [StatusBarAlignment]
 * @property {typeof import("vscode").ViewColumn} [ViewColumn]
 * @property {unknown} [ChatResponseThinkingProgressPart]
 * @property {unknown} [LanguageModelThinkingPart]
 * @property {string} [version]
 * @property {{ showInformationMessage(message: string, ...items: string[]): Thenable<string | undefined>, showWarningMessage(message: string, ...items: string[]): Thenable<string | undefined>, showErrorMessage(message: string, ...items: string[]): Thenable<string | undefined>, showInputBox(options?: import("vscode").InputBoxOptions): Thenable<string | undefined>, showQuickPick(items: readonly object[], options?: import("vscode").QuickPickOptions): Thenable<* | undefined>, createStatusBarItem?: typeof import("vscode").window.createStatusBarItem, createChatStatusItem?: typeof import("vscode").window.createChatStatusItem, createWebviewPanel?: typeof import("vscode").window.createWebviewPanel }} window
 * @property {{ Global: unknown }} ConfigurationTarget
 */

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiCommands(context, vscode, options = {}) {
  /** @type {LocopiStatusSurfaceController | undefined} */
  let statusSurfaces;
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
  statusSurfaces = registerLocopiStatusSurfaces(context, vscode, options.logger ?? noopLocopiLogger);
}

/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @param {import("./diagnostics.js").LocopiLogger} logger
 * @returns {LocopiStatusSurfaceController | undefined}
 */
function registerLocopiStatusSurfaces(context, vscode, logger) {
  const controllers = [
    registerLocopiStatusBar(context, vscode),
    registerLocopiChatStatusItem(context, vscode, logger)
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

  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment?.Right, LOCOPI_STATUS_BAR_PRIORITY);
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
 * @param {import("./diagnostics.js").LocopiLogger} logger
 * @returns {LocopiStatusSurfaceController | undefined}
 */
function registerLocopiChatStatusItem(context, vscode, logger) {
  let item;
  try {
    const createChatStatusItem = vscode.window.createChatStatusItem;
    if (typeof createChatStatusItem !== "function") {
      return;
    }
    item = createChatStatusItem.call(vscode.window, "locopi.status");
  } catch (error) {
    logger.info(`Locopi native Chat status item is unavailable; using stable status surfaces. error=${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  item.title = "Locopi";
  item.description = "$(sync~spin) Reading status";
  item.detail = "Local endpoint VS Code Chat provider";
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
 * @param {import("vscode").StatusBarItem} item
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
 * @param {import("vscode").ChatStatusItem} item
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
 * @param {import("vscode").ChatStatusItem} item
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
  const secretContext = /** @type {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} */ (context);
  const runtime = await readLocopiRuntime(secretContext, vscode);
  if (typeof vscode.window.createWebviewPanel !== "function") {
    const diagnostics = await readLocopiFeatureDiagnostics(runtime, vscode);
    await vscode.window.showInformationMessage(locopiPlainStatus(runtime, diagnostics));
    return;
  }

  const panel = vscode.window.createWebviewPanel("locopi.status", "Locopi Status", vscode.ViewColumn?.One ?? 1, { enableScripts: true });
  const render = async () => {
    const snapshot = await readLocopiStatusSnapshot(secretContext, vscode);
    panel.webview.html = locopiStatusDashboardHtml(snapshot.runtime, snapshot.diagnostics, {
      models: snapshot.models,
      utilityRouting: snapshot.utilityRouting,
      featureAudit: snapshot.featureAudit,
      instructionReplacements: readLocopiInstructionReplacementSnapshots()
    });
  };
  await render();

  const unsubscribeInstructionReplacements = onLocopiInstructionReplacementSnapshot((scope, snapshot) => {
    void panel.webview.postMessage({
      type: "instructionReplacementSnapshot",
      scope,
      snapshot,
      textsHtml: locopiStatusInstructionReplacementTextsHtml(snapshot, scope === "instructions" ? "Chat instructions" : "Tool description")
    });
  });
  panel.onDidDispose(unsubscribeInstructionReplacements);

  panel.webview.onDidReceiveMessage(async (message) => {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return;
    }
    const record = /** @type {Record<string, unknown>} */ (message);
    if (record.command === "refresh" || record.command === LOCOPI_COMMANDS.status) {
      await render();
      return;
    }
    if (record.type === "updateSettings") {
      await updateLocopiStatusPanelSettings(vscode, record.settings);
      refreshLocopiLanguageModels();
      await render();
      return;
    }
    if (record.type === "updateInstructionReplacements") {
      await updateLocopiStatusPanelInstructionReplacements(vscode, record);
      return;
    }
    if (record.type === "updateUtilityRouting") {
      await updateLocopiStatusPanelUtilityRouting(vscode, record);
      await render();
      return;
    }
    if (record.type === "openSettings") {
      const query = typeof record.query === "string" && statusPanelKnownSettings().has(record.query) ? record.query : undefined;
      if (query) {
        await vscode.commands.executeCommand("workbench.action.openSettings", query);
      }
      return;
    }
    if (typeof record.command === "string" && /** @type {string[]} */ (allowedLocopiStatusPanelCommands()).includes(record.command)) {
      await vscode.commands.executeCommand(record.command);
      await render();
    }
  });
}

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 * @param {VscodeCommandApi} vscode
 */
async function readLocopiStatusSnapshot(context, vscode) {
  const runtime = await readLocopiRuntime(context, vscode);
  /** @type {import("../local-api/openai-compatible.js").LocalModelSummary[]} */
  let models = [];
  let modelCatalog;
  try {
    models = await listLocalModels(runtime, AbortSignal.timeout(LOCOPI_STATUS_PROBE_TIMEOUT_MS));
    modelCatalog = models.length === 0 ? "No models discovered" : `${models.length} model${models.length === 1 ? "" : "s"} discovered`;
  } catch (error) {
    modelCatalog = `Probe failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  return {
    runtime,
    models,
    diagnostics: createLocopiFeatureDiagnostics(runtime, vscode, models, modelCatalog),
    utilityRouting: readLocopiStatusUtilityRouting(vscode, runtime, models),
    featureAudit: readLocopiStatusFeatureAudit(vscode, runtime)
  };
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
  const nativeThinkingParts = locopiNativeThinkingPartCount(vscode);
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

/**
 * @param {Pick<VscodeCommandApi, "ChatResponseThinkingProgressPart" | "LanguageModelThinkingPart">} vscode
 */
function locopiNativeThinkingPartCount(vscode) {
  let count = 0;
  try {
    if (vscode.LanguageModelThinkingPart) {
      count += 1;
    }
  } catch {
    // A denied proposal must not prevent the stable status dashboard from opening.
  }
  try {
    if (vscode.ChatResponseThinkingProgressPart) {
      count += 1;
    }
  } catch {
    // A denied proposal must not prevent the stable status dashboard from opening.
  }
  return count;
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
 * @param {VscodeCommandApi} vscode
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @returns {StatusPanelUtilityRouting}
 */
function readLocopiStatusUtilityRouting(vscode, runtime, models) {
  const configuration = /** @type {{ get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void>, inspect?(key: string): StatusPanelConfigurationInspectResult | undefined }} */ (vscode.workspace.getConfiguration("chat"));
  const available = Boolean(configuration.inspect?.("byokUtilityModelDefault"));
  const defaultMode = configuration.get("byokUtilityModelDefault", "none");
  const utilityModel = String(configuration.get("utilityModel", "")).trim();
  const utilitySmallModel = String(configuration.get("utilitySmallModel", "")).trim();
  const utilityModelId = locopiQualifiedModelId(utilityModel);
  const utilitySmallModelId = locopiQualifiedModelId(utilitySmallModel);
  const hasOverride = Boolean(utilityModel || utilitySmallModel);
  const hasOnlyLocopiOverrides = (!utilityModel || Boolean(utilityModelId)) && (!utilitySmallModel || Boolean(utilitySmallModelId));
  /** @type {StatusPanelUtilityRouting["mode"]} */
  let mode = "none";
  if (hasOverride) {
    mode = hasOnlyLocopiOverrides ? "specific" : "external";
  } else if (defaultMode === "mainAgent" || defaultMode === "copilot") {
    mode = defaultMode;
  }
  const selectedUtilityModel = utilityModelId ?? preferredLocopiUtilityModel(models, runtime.configuration.model, false);
  const selectedUtilitySmallModel = utilitySmallModelId ?? preferredLocopiUtilityModel(models, runtime.configuration.model, true);
  const complete = mode !== "specific" || Boolean(utilityModelId && utilitySmallModelId);
  return {
    available,
    mode,
    state: complete ? "custom" : "required",
    utilityModel,
    utilitySmallModel,
    selectedUtilityModel,
    selectedUtilitySmallModel,
    summary: locopiUtilityRoutingSummary(mode, complete, utilityModel, utilitySmallModel)
  };
}

/** @param {string} qualifiedModel */
function locopiQualifiedModelId(qualifiedModel) {
  const prefix = "locopi/";
  return qualifiedModel.startsWith(prefix) && qualifiedModel.length > prefix.length ? qualifiedModel.slice(prefix.length) : undefined;
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {string} fallbackModel
 * @param {boolean} preferSmall
 */
function preferredLocopiUtilityModel(models, fallbackModel, preferSmall) {
  const candidates = models.toSorted((left, right) => {
    const leftContext = left.contextWindow ?? Number.MAX_SAFE_INTEGER;
    const rightContext = right.contextWindow ?? Number.MAX_SAFE_INTEGER;
    return preferSmall ? leftContext - rightContext : rightContext - leftContext;
  });
  return candidates[0]?.id ?? fallbackModel;
}

/**
 * @param {StatusPanelUtilityRouting["mode"]} mode
 * @param {boolean} complete
 * @param {string} utilityModel
 * @param {string} utilitySmallModel
 */
function locopiUtilityRoutingSummary(mode, complete, utilityModel, utilitySmallModel) {
  switch (mode) {
    case "copilot": {
      return "Background tasks use GitHub Copilot.";
    }
    case "mainAgent": {
      return "Background tasks use the main chat model.";
    }
    case "specific": {
      return complete ? "Background tasks use dedicated Locopi models." : "Choose Locopi models for both background-task sizes.";
    }
    case "external": {
      return `Background tasks use another provider: ${[utilityModel, utilitySmallModel].filter(Boolean).join(" · ")}.`;
    }
    default: {
      return "Background tasks are disabled.";
    }
  }
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @returns {StatusPanelFeatureAuditItem[]}
 */
function readLocopiStatusFeatureAudit(vscode, runtime) {
  const configuration = runtime.configuration;
  const inlineEnabled = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "inlineCompletions.enabled", configuration.inlineCompletions.enabled, true);
  const inlineHost = readStatusPanelSetting(vscode, "editor.inlineSuggest", "enabled", true, true);
  const toolStrict = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "toolStrict", configuration.toolStrict, true);
  const editProgress = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "editProgressIntervalMs", configuration.editProgressIntervalMs ?? 0, 30_000);
  const compaction = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "useModelDefaultCompactionLimit", configuration.useModelDefaultCompactionLimit, true);
  const compactionFallback = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "compactionFallbackStrategy", configuration.compactionFallbackStrategy, "ninety-percent");
  const statefulChat = readStatusPanelSetting(vscode, LOCOPI_CONFIGURATION_SECTION, "lmstudio.statefulChat", configuration.lmstudioStatefulChat, true);
  const lmStudioProvider = configuration.provider === LOCOPI_PROVIDERS.lmstudioRest;
  const continuationEnabled = statefulChat.value !== false;
  return [
    {
      title: "Inline autocomplete",
      state: inlineEnabled.value === false ? "disabled" : (inlineHost.value === false ? "limited" : "enabled"),
      summary: inlineEnabled.value === false ? "Locopi inline completions are off." : (inlineHost.value === false ? "VS Code inline suggestions are disabled." : "Locopi and VS Code inline suggestions are enabled."),
      detail: inlineHost.value === false ? "Enable editor.inlineSuggest.enabled so VS Code can show local ghost text." : "Editor context is sent only to the configured local endpoint.",
      settings: [inlineEnabled, inlineHost]
    },
    {
      title: "Tool schema strictness",
      state: toolStrict.value === false ? "limited" : "enabled",
      summary: toolStrict.value === false ? "Locopi sends non-strict tool schemas." : "Locopi requests strict tool schemas.",
      detail: "Some local endpoints ignore strict mode; Locopi still normalizes unsupported schema metadata.",
      settings: [toolStrict]
    },
    {
      title: "Edit progress updates",
      state: editProgress.value === 0 ? "disabled" : "enabled",
      summary: editProgress.value === 0 ? "Timed edit progress is disabled." : "Long streamed edits report elapsed progress.",
      detail: "This affects Locopi progress reporting, not VS Code's general progress UI.",
      settings: [editProgress]
    },
    {
      title: "Context budgeting",
      state: compaction.value === false ? "limited" : "enabled",
      summary: compaction.value === false ? "Model context metadata is ignored for compaction." : "Model context metadata controls compaction when available.",
      detail: "The fallback strategy applies when local metadata has no context limit.",
      settings: [compaction, compactionFallback]
    },
    {
      title: "LM Studio continuation",
      state: lmStudioProvider ? (continuationEnabled ? "enabled" : "disabled") : "info",
      summary: lmStudioProvider ? (continuationEnabled ? "Native LM Studio response state is reused." : "Native response continuation is disabled.") : "Only used by the LM Studio provider.",
      detail: "Continuation state is kept in VS Code chat turn metadata and matched to provider, endpoint, and model.",
      settings: [statefulChat]
    }
  ];
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {string} section
 * @param {string} key
 * @param {string | number | boolean} defaultValue
 * @param {string | number | boolean} recommended
 * @returns {StatusPanelSetting}
 */
function readStatusPanelSetting(vscode, section, key, defaultValue, recommended) {
  const configuration = /** @type {{ get(key: string, defaultValue?: unknown): unknown, inspect?(key: string): StatusPanelConfigurationInspectResult | undefined }} */ (vscode.workspace.getConfiguration(section));
  const value = /** @type {string | number | boolean} */ (configuration.get(key, defaultValue));
  return { key: section ? `${section}.${key}` : key, value, recommended, source: statusPanelSettingSource(configuration.inspect?.(key)) };
}

/** @param {StatusPanelConfigurationInspectResult | undefined} inspected */
function statusPanelSettingSource(inspected) {
  if (!inspected) return "current";
  if (inspected.workspaceFolderLanguageValue !== undefined) return "workspace folder language";
  if (inspected.workspaceLanguageValue !== undefined) return "workspace language";
  if (inspected.globalLanguageValue !== undefined) return "user language";
  if (inspected.workspaceFolderValue !== undefined) return "workspace folder";
  if (inspected.workspaceValue !== undefined) return "workspace";
  if (inspected.globalValue !== undefined) return "user";
  return "default";
}

function statusPanelKnownSettings() {
  return new Set([
    "locopi.inlineCompletions.enabled", "editor.inlineSuggest.enabled", "locopi.toolStrict", "locopi.editProgressIntervalMs",
    "locopi.useModelDefaultCompactionLimit", "locopi.compactionFallbackStrategy", "locopi.lmstudio.statefulChat",
    "chat.byokUtilityModelDefault", "chat.utilityModel", "chat.utilitySmallModel"
  ]);
}

function allowedLocopiStatusPanelCommands() {
  return [LOCOPI_COMMANDS.showDiagnostics, LOCOPI_COMMANDS.selectProvider, LOCOPI_COMMANDS.selectModel, LOCOPI_COMMANDS.manageLmStudioModels, LOCOPI_COMMANDS.setApiKey, LOCOPI_COMMANDS.clearApiKey];
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {unknown} settings
 */
async function updateLocopiStatusPanelSettings(vscode, settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return;
  const configuration = vscode.workspace.getConfiguration(LOCOPI_CONFIGURATION_SECTION);
  for (const [key, value] of Object.entries(settings)) {
    if (key === "provider" && typeof value === "string" && Object.values(LOCOPI_PROVIDERS).includes(/** @type {import("./configuration.js").LocopiProvider} */ (value))) {
      const provider = /** @type {import("./configuration.js").LocopiProvider} */ (value);
      await configuration.update("provider", provider, vscode.ConfigurationTarget.Global);
      await configuration.update("baseUrl", defaultProviderBaseUrl(provider), vscode.ConfigurationTarget.Global);
      await configuration.update("authMode", provider === LOCOPI_PROVIDERS.unslothStudio ? "apiKey" : "none", vscode.ConfigurationTarget.Global);
      continue;
    }
    if (key === "inlineCompletionChoice") {
      const text = typeof value === "string" ? value.trim() : "";
      if (text === "off") {
        await configuration.update("inlineCompletions.enabled", false, vscode.ConfigurationTarget.Global);
      } else if (text === LOCOPI_INLINE_COMPLETION_MODEL_AUTO) {
        await configuration.update("inlineCompletions.enabled", true, vscode.ConfigurationTarget.Global);
        await configuration.update("inlineCompletions.model", LOCOPI_INLINE_COMPLETION_MODEL_AUTO, vscode.ConfigurationTarget.Global);
      } else if (text.startsWith("model:") && text.slice(6).trim()) {
        await configuration.update("inlineCompletions.enabled", true, vscode.ConfigurationTarget.Global);
        await configuration.update("inlineCompletions.model", text.slice(6).trim(), vscode.ConfigurationTarget.Global);
      }
      continue;
    }
    const normalized = statusPanelConfigurationValue(key, value);
    if (normalized) await configuration.update(normalized.key, normalized.value, vscode.ConfigurationTarget.Global);
  }
}

/**
 * @param {string} key
 * @param {unknown} value
 */
function statusPanelConfigurationValue(key, value) {
  if (key === "baseUrl" || key === "model") {
    const text = typeof value === "string" ? value.trim() : "";
    return text ? { key, value: text } : undefined;
  }
  const allowedStringValues = {
    inferenceProtocol: ["auto", "responses", "chat-completions", "lmstudio-rest"],
    reasoningMode: ["auto", "on", "off"],
    debugLevel: ["off", "metadata", "events", "payloads"]
  };
  if (Object.hasOwn(allowedStringValues, key)) {
    const text = typeof value === "string" ? value : "";
    const allowed = allowedStringValues[/** @type {keyof typeof allowedStringValues} */ (key)];
    return allowed.includes(text) ? { key, value: text } : undefined;
  }
  if (["inlineCompletions.maxPrefixCharacters", "inlineCompletions.maxSuffixCharacters", "inlineCompletions.timeoutMs"].includes(key)) {
    const numberValue = typeof value === "number" ? value : Number(value);
    return Number.isFinite(numberValue) && numberValue >= 0 ? { key, value: Math.trunc(numberValue) } : undefined;
  }
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {Record<string, unknown>} message
 */
async function updateLocopiStatusPanelInstructionReplacements(vscode, message) {
  const setting = message.scope === "instructions" ? "chatInstructionsRegexReplacements" : (message.scope === "toolDescriptions" ? "chatToolDescriptionRegexReplacements" : undefined);
  if (!setting || !message.replacements || typeof message.replacements !== "object" || Array.isArray(message.replacements)) return;
  /** @type {Record<string, string>} */
  const replacements = {};
  for (const [pattern, replacement] of Object.entries(message.replacements).slice(0, 100)) {
    if (pattern.trim() && pattern.length <= 10_000 && typeof replacement === "string" && replacement.length <= 100_000) replacements[pattern] = replacement;
  }
  const configuration = vscode.workspace.getConfiguration(LOCOPI_CONFIGURATION_SECTION);
  if (typeof message.flags === "string" && validRegexFlags(message.flags)) await configuration.update("chatRegexFlags", message.flags, vscode.ConfigurationTarget.Global);
  await configuration.update(setting, replacements, vscode.ConfigurationTarget.Global);
}

/** @param {string} flags */
function validRegexFlags(flags) {
  try { void new RegExp("", flags); return true; } catch { return false; }
}

/**
 * @param {VscodeCommandApi} vscode
 * @param {Record<string, unknown>} message
 */
async function updateLocopiStatusPanelUtilityRouting(vscode, message) {
  const mode = typeof message.mode === "string" ? message.mode : "";
  const configuration = vscode.workspace.getConfiguration("chat");
  if (mode === "none" || mode === "mainAgent" || mode === "copilot") {
    await configuration.update("utilityModel", "", vscode.ConfigurationTarget.Global);
    await configuration.update("utilitySmallModel", "", vscode.ConfigurationTarget.Global);
    await configuration.update("byokUtilityModelDefault", mode, vscode.ConfigurationTarget.Global);
    return;
  }
  if (mode !== "specific") return;
  const utilityModel = normalizedLocopiQualifiedModel(message.utilityModel);
  const utilitySmallModel = normalizedLocopiQualifiedModel(message.utilitySmallModel);
  if (!utilityModel || !utilitySmallModel) return;
  await configuration.update("utilityModel", utilityModel, vscode.ConfigurationTarget.Global);
  await configuration.update("utilitySmallModel", utilitySmallModel, vscode.ConfigurationTarget.Global);
  await configuration.update("byokUtilityModelDefault", "none", vscode.ConfigurationTarget.Global);
}

/** @param {unknown} value */
function normalizedLocopiQualifiedModel(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return locopiQualifiedModelId(text) ? text : undefined;
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {LocopiFeatureDiagnostics} [diagnostics]
 * @param {{ models?: import("../local-api/openai-compatible.js").LocalModelSummary[], utilityRouting?: StatusPanelUtilityRouting, featureAudit?: StatusPanelFeatureAuditItem[], instructionReplacements?: ReturnType<typeof readLocopiInstructionReplacementSnapshots> }} [options]
 */
export function locopiStatusDashboardHtml(runtime, diagnostics = createLocopiFeatureDiagnostics(runtime), options = {}) {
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
  const models = options.models ?? [];
  const featureAudit = locopiStatusFeatureAuditHtml(options.featureAudit ?? []);
  const utilityRouting = options.utilityRouting ? locopiStatusUtilityRoutingHtml(options.utilityRouting, models) : "";
  const replacementWorkbench = locopiStatusInstructionReplacementsHtml(runtime, options.instructionReplacements ?? {});
  const settings = locopiStatusDashboardSettingsHtml(runtime, models);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Locopi Status</title>
<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px; font: 13px/1.4 var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
main { display: grid; gap: 16px; max-width: 980px; margin: 0 auto; }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.hero, .panel, .card, .feature-card { border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border)); border-radius: 14px; background: var(--vscode-editorWidget-background); box-shadow: 0 8px 24px rgb(0 0 0 / .14); }
.hero { padding: 20px; background: linear-gradient(135deg, color-mix(in srgb, var(--vscode-button-background) 20%, transparent), var(--vscode-editorWidget-background)); }
h1 { margin: 0; font-size: 24px; letter-spacing: -.03em; }
h2 { margin: 0 0 6px; font-size: 15px; }
h3 { margin: 0; font-size: 13px; }
.subtitle { margin: 0; color: var(--vscode-descriptionForeground); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 18px; }
.card { box-shadow: none; padding: 14px; }
.label { color: var(--vscode-descriptionForeground); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
.value { margin-top: 8px; font-size: 18px; overflow-wrap: anywhere; }
.detail { margin-top: 8px; color: var(--vscode-descriptionForeground); }
.section { margin-top: 20px; }
.feature { display: grid; grid-template-columns: minmax(140px, .7fr) minmax(150px, .6fr) minmax(240px, 1.7fr); gap: 14px; align-items: baseline; border-top: 1px solid var(--vscode-panel-border); padding: 12px 0; }
.feature:first-child { border-top: 0; }
.feature-name { font-weight: 600; }
.badge { justify-self: start; border-radius: 999px; padding: 3px 9px; font-size: 12px; }
.badge.good { color: var(--vscode-testing-iconPassed); background: color-mix(in srgb, var(--vscode-testing-iconPassed) 14%, transparent); }
.badge.warning { color: var(--vscode-list-warningForeground); background: color-mix(in srgb, var(--vscode-list-warningForeground) 14%, transparent); }
.badge.muted { color: var(--vscode-descriptionForeground); background: var(--vscode-badge-background); }
.routes { display: grid; gap: 8px; margin-top: 12px; color: var(--vscode-descriptionForeground); }
.routes strong { color: var(--vscode-foreground); }
.panel { display: grid; gap: 12px; padding: 14px; }
.control-grid, .feature-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.feature-card { display: grid; gap: 8px; padding: 12px; box-shadow: none; }
.feature-head, .replacement-text-head, .utility-head { display: flex; align-items: start; justify-content: space-between; gap: 8px; }
.feature-card p, .utility-head p { margin: 0; }
.state, .match { border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 650; white-space: nowrap; }
.feature-enabled .state { color: var(--vscode-testing-iconPassed, #73c991); background: color-mix(in srgb, var(--vscode-testing-iconPassed, #73c991) 22%, transparent); }
.feature-limited .state, .feature-info .state { color: var(--vscode-editorWarning-foreground, #cca700); background: color-mix(in srgb, var(--vscode-editorWarning-foreground, #cca700) 20%, transparent); }
.feature-disabled .state { color: var(--vscode-editorError-foreground, #f14c4c); background: color-mix(in srgb, var(--vscode-editorError-foreground, #f14c4c) 18%, transparent); }
.setting-list { display: grid; gap: 4px; list-style: none; margin: 0; padding: 0; }
.setting-list li { display: flex; flex-wrap: wrap; gap: 4px; }
.hint, .setting-meta, .result { color: var(--vscode-descriptionForeground); font-size: 12px; }
.utility-form, .advanced-models, .replacement-workbench, .replacement-rules, .replacement-texts, .replacement-text { display: grid; gap: 10px; }
.advanced-models[hidden], [hidden] { display: none !important; }
.preview { margin: 0; padding: 10px; overflow: auto; border-radius: 6px; background: var(--vscode-textCodeBlock-background); font: 11px var(--vscode-editor-font-family); white-space: pre-wrap; }
.replacement-scope { border: 1px solid var(--vscode-editorWidget-border); border-radius: 10px; padding: 10px; }
.replacement-scope summary { cursor: pointer; font-weight: 650; }
.replacement-columns { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
.replacement-rule { display: grid; gap: 7px; padding: 9px; border: 1px solid var(--vscode-editorWidget-border); border-radius: 8px; background: color-mix(in srgb, var(--vscode-editor-background) 65%, transparent); }
.replacement-rule-head, .replacement-actions, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.spacer { flex: 1 1 auto; }
.match { color: var(--vscode-testing-iconPassed, #73c991); background: color-mix(in srgb, var(--vscode-testing-iconPassed, #73c991) 22%, transparent); }
.result.error { color: var(--vscode-editorError-foreground, #f14c4c); }
label { display: grid; gap: 4px; }
.switch { display: flex; align-items: center; gap: 8px; }
input, select, textarea { width: 100%; min-height: 28px; padding: 5px 7px; border: 1px solid var(--vscode-input-border, var(--vscode-editorWidget-border)); border-radius: 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); font: inherit; }
input[type=checkbox] { width: auto; min-height: 0; }
textarea { min-height: 110px; resize: vertical; font: 12px/1.35 var(--vscode-editor-font-family); }
.replacement-rule textarea { min-height: 60px; }
textarea[readonly] { background: var(--vscode-textCodeBlock-background); }
button, .action-chip { width: max-content; min-height: 28px; padding: 4px 10px; border: 1px solid var(--vscode-editorWidget-border); border-radius: 6px; color: var(--vscode-textLink-foreground); background: var(--vscode-button-secondaryBackground, transparent); cursor: pointer; font: inherit; text-decoration: none; }
button.primary { color: var(--vscode-button-foreground); border-color: var(--vscode-button-background); background: var(--vscode-button-background); }
a { color: var(--vscode-textLink-foreground); text-decoration: none; }
a:hover { text-decoration: underline; }
</style>
</head>
<body>
<main aria-label="Locopi status">
  <header><h1>Locopi</h1><button class="primary" type="button" data-command="refresh">Refresh</button></header>
  <section class="hero">
    <h2>Local endpoint status</h2><p class="subtitle">VS Code Chat, agent tools, inline completions, and endpoint capabilities.</p>
    <div class="grid">${cards.join("")}</div>
    <section class="section"><h2>Provider diagnostics</h2><p class="subtitle">Feature availability for the configured endpoint and selected model.</p>
      <div class="routes"><div><strong>Model catalog:</strong> ${htmlText(diagnostics.modelCatalog)}</div><div><strong>Generation:</strong> ${htmlText(diagnostics.generationRoute)}</div><div><strong>Metadata:</strong> ${htmlText(diagnostics.metadataRoute)}</div></div>
      <div class="feature-list">${features.map(([label, value, detail, tone]) => locopiDashboardFeatureHtml(label, value, detail, /** @type {LocopiFeatureState["tone"]} */ (tone))).join("")}</div>
    </section>
  </section>
  ${featureAudit}
  ${utilityRouting}
  ${locopiStatusConversationContextHtml(runtime)}
  ${replacementWorkbench}
  ${settings}
  <nav class="panel actions" aria-label="Locopi actions">${locopiStatusDashboardActionsHtml(runtime)}</nav>
</main>
<script>
const vscode = acquireVsCodeApi();
document.addEventListener('click', (event) => {
  const add = event.target?.closest?.('[data-add-replacement]');
  if (add) { event.preventDefault(); addReplacementRule(add.closest('[data-replacement-scope]')); return; }
  const remove = event.target?.closest?.('[data-remove-replacement]');
  if (remove) { event.preventDefault(); const scope = remove.closest('[data-replacement-scope]'); remove.closest('.replacement-rule')?.remove(); updateReplacementPreview(scope); return; }
  const apply = event.target?.closest?.('[data-apply-replacements]');
  if (apply) { event.preventDefault(); applyReplacements(apply.closest('[data-replacement-scope]')); return; }
  const utility = event.target?.closest?.('#applyUtilitySetup');
  if (utility) { event.preventDefault(); const mode = document.querySelector('[name=utilitySetupChoice]')?.value; if (mode && mode !== 'external') vscode.postMessage({ type: 'updateUtilityRouting', mode, utilityModel: document.querySelector('[name=utilityModel]')?.value, utilitySmallModel: document.querySelector('[name=utilitySmallModel]')?.value }); return; }
  const setting = event.target?.closest?.('[data-setting]');
  if (setting) { event.preventDefault(); vscode.postMessage({ type: 'openSettings', query: setting.dataset.setting }); return; }
  const command = event.target?.closest?.('[data-command]');
  if (command) { event.preventDefault(); vscode.postMessage({ command: command.dataset.command }); }
});
document.addEventListener('change', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement) || !field.name) return;
  if (['utilitySetupChoice', 'utilityModel', 'utilitySmallModel'].includes(field.name)) { updateUtilityPreview(); return; }
  const value = field instanceof HTMLInputElement && field.type === 'number' ? Number(field.value) : field.value;
  vscode.postMessage({ type: 'updateSettings', settings: { [field.name]: value } });
});
document.addEventListener('input', (event) => {
  if (event.target?.id === 'instructionReplacementFlags') document.querySelectorAll('[data-replacement-scope]').forEach(updateReplacementPreview);
  else updateReplacementPreview(event.target?.closest?.('[data-replacement-scope]'));
});
window.addEventListener('message', (event) => {
  const message = event.data;
  if (message?.type !== 'instructionReplacementSnapshot' || !['instructions', 'toolDescriptions'].includes(message.scope) || typeof message.textsHtml !== 'string') return;
  const scope = document.querySelector('[data-replacement-scope="' + message.scope + '"]');
  const texts = scope?.querySelector('[data-replacement-texts]');
  if (!scope || !texts) return;
  texts.innerHTML = message.textsHtml;
  const capture = scope.querySelector('[data-replacement-capture]');
  if (capture) capture.textContent = 'Last captured ' + new Date(message.snapshot.capturedAt).toLocaleString() + (message.snapshot.truncated ? ' · preview truncated' : '');
  updateReplacementPreview(scope);
});
document.querySelectorAll('[data-replacement-scope]').forEach(updateReplacementPreview);
function rules(scope) { return [...scope.querySelectorAll('.replacement-rule')].map(rule => ({ enabled: rule.querySelector('[data-replacement-enabled]')?.checked ?? true, pattern: rule.querySelector('[data-replacement-pattern]')?.value ?? '', replacement: rule.querySelector('[data-replacement-value]')?.value ?? '', badge: rule.querySelector('[data-replacement-match]') })); }
function updateReplacementPreview(scope) {
  if (!scope) return true;
  const flags = document.getElementById('instructionReplacementFlags')?.value ?? 'g'; const errors = []; const seen = new Set(); const active = [];
  for (const rule of rules(scope)) { if (rule.badge) rule.badge.hidden = true; if (!rule.enabled || !rule.pattern.trim()) continue; if (seen.has(rule.pattern)) { errors.push('Duplicate pattern: ' + rule.pattern); continue; } seen.add(rule.pattern); try { void new RegExp(rule.pattern, flags); active.push(rule); } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); } }
  const matched = new Map();
  for (const pair of scope.querySelectorAll('[data-replacement-text]')) { const source = pair.querySelector('[data-replacement-source]')?.value ?? ''; let text = source; for (const rule of active) { if (new RegExp(rule.pattern, flags).test(source)) { const labels = matched.get(rule) ?? new Set(); labels.add(pair.dataset.replacementLabel || 'Text'); matched.set(rule, labels); } text = text.replace(new RegExp(rule.pattern, flags), rule.replacement); } const preview = pair.querySelector('[data-replacement-preview]'); if (preview) preview.value = text; }
  for (const rule of active) { const labels = [...(matched.get(rule) ?? [])].sort(); if (rule.badge) { rule.badge.hidden = labels.length === 0; rule.badge.textContent = labels.length ? 'Matched: ' + labels.join(', ') : 'Matched'; } }
  const result = scope.querySelector('[data-replacement-result]'); if (result) { result.textContent = errors.join(' · '); result.classList.toggle('error', errors.length > 0); } return errors.length === 0;
}
function addReplacementRule(scope) { const container = scope?.querySelector('.replacement-rules'); if (!scope || !container) return; const rule = document.createElement('article'); rule.className = 'replacement-rule'; rule.innerHTML = '<div class="replacement-rule-head"><span class="hint">Custom</span><span class="spacer"></span><span class="match" data-replacement-match hidden>Matched</span><button type="button" data-remove-replacement>Remove</button></div><label>Regex pattern<textarea data-replacement-pattern spellcheck="false"></textarea></label><label>Replacement text<textarea data-replacement-value spellcheck="false" placeholder="(Remove matched text)"></textarea></label>'; container.prepend(rule); rule.querySelector('[data-replacement-pattern]')?.focus(); }
function applyReplacements(scope) { if (!scope || !updateReplacementPreview(scope)) return; const replacements = {}; for (const rule of rules(scope)) if (rule.pattern.trim()) replacements[rule.pattern] = rule.enabled ? rule.replacement : ''; vscode.postMessage({ type: 'updateInstructionReplacements', scope: scope.dataset.replacementScope, flags: document.getElementById('instructionReplacementFlags')?.value ?? 'g', replacements }); const result = scope.querySelector('[data-replacement-result]'); if (result) result.textContent = 'Rules applied to Locopi user settings.'; }
function updateUtilityPreview() { const mode = document.querySelector('[name=utilitySetupChoice]')?.value; const advanced = document.getElementById('utilityAdvancedModels'); const preview = document.getElementById('utilitySettingsPreview'); const apply = document.getElementById('applyUtilitySetup'); if (!mode || !advanced || !preview || !apply) return; advanced.hidden = mode !== 'specific'; apply.disabled = mode === 'external'; preview.textContent = JSON.stringify({ 'chat.utilityModel': mode === 'specific' ? document.querySelector('[name=utilityModel]')?.value ?? '' : '', 'chat.utilitySmallModel': mode === 'specific' ? document.querySelector('[name=utilitySmallModel]')?.value ?? '' : '', 'chat.byokUtilityModelDefault': ['mainAgent', 'copilot'].includes(mode) ? mode : 'none' }, undefined, 2); }
</script>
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

/** @param {StatusPanelFeatureAuditItem[]} items */
function locopiStatusFeatureAuditHtml(items) {
  if (items.length === 0) return "";
  return `<section class="panel"><div><h2>Feature gates</h2><p class="hint">Settings that materially change Locopi or host model behavior. Credentials remain in SecretStorage.</p></div><div class="feature-grid">${items.map((item) => `<article class="feature-card feature-${item.state}"><div class="feature-head"><h3>${htmlText(item.title)}</h3><span class="state">${htmlText(statusFeatureStateLabel(item.state))}</span></div><p>${htmlText(item.summary)}</p><p class="hint">${htmlText(item.detail)}</p><ul class="setting-list">${item.settings.map((setting) => statusFeatureSettingHtml(setting)).join("")}</ul></article>`).join("")}</div></section>`;
}

/** @param {'enabled' | 'limited' | 'disabled' | 'info'} state */
function statusFeatureStateLabel(state) {
  switch (state) {
    case "enabled": {
      return "Enabled";
    }
    case "limited": {
      return "Limited";
    }
    case "disabled": {
      return "Disabled";
    }
    default: {
      return "Info";
    }
  }
}

/** @param {StatusPanelSetting} setting */
function statusFeatureSettingHtml(setting) {
  const recommended = setting.recommended === undefined || setting.recommended === setting.value ? "" : ` · recommended ${formatStatusSettingValue(setting.recommended)}`;
  return `<li><a href="#" data-setting="${htmlText(setting.key)}">${htmlText(setting.key)}</a><span class="setting-meta">= ${htmlText(formatStatusSettingValue(setting.value))} (${htmlText(setting.source + recommended)})</span></li>`;
}

/** @param {string | number | boolean} value */
function formatStatusSettingValue(value) { return typeof value === "string" ? JSON.stringify(value) : String(value); }

/** @param {import("./runtime.js").LocopiRuntime} runtime */
function locopiStatusConversationContextHtml(runtime) {
  const configuration = runtime.configuration;
  const input = configuration.maxInputTokens > 0 ? `${configuration.maxInputTokens.toLocaleString()} configured input tokens` : "model metadata with fallback budgeting";
  return `<section class="panel"><h2>Conversation context</h2><p>Compaction follows ${htmlText(input)}. Fallback strategy: <strong>${htmlText(configuration.compactionFallbackStrategy)}</strong>.</p></section>`;
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {ReturnType<typeof readLocopiInstructionReplacementSnapshots>} snapshots
 */
function locopiStatusInstructionReplacementsHtml(runtime, snapshots) {
  return `<section class="panel"><div><h2>Instruction replacements</h2><p>Inspect the last host text Locopi saw, edit regex rules, and preview replacements before applying them.</p><p class="hint">Captured text stays only in extension-host memory and clears when the host restarts.</p></div><label>Regex flags<input id="instructionReplacementFlags" value="${htmlText(runtime.configuration.chatRegexFlags)}" spellcheck="false"></label>${locopiStatusInstructionReplacementScopeHtml("instructions", "Chat instructions", snapshots.instructions, runtime.configuration.chatInstructionsRegexReplacements, DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS, true)}${locopiStatusInstructionReplacementScopeHtml("toolDescriptions", "Tool descriptions", snapshots.toolDescriptions, runtime.configuration.chatToolDescriptionRegexReplacements, DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS, false)}</section>`;
}

/**
 * @param {"instructions" | "toolDescriptions"} scope
 * @param {string} title
 * @param {import("./instruction-replacements.js").LocopiInstructionReplacementSnapshot | undefined} snapshot
 * @param {Readonly<Record<string, string>>} replacements
 * @param {Readonly<Record<string, string>>} defaults
 * @param {boolean} open
 */
function locopiStatusInstructionReplacementScopeHtml(scope, title, snapshot, replacements, defaults, open) {
  const capture = snapshot ? `Last captured ${new Date(snapshot.capturedAt).toLocaleString()}${snapshot.truncated ? " · preview truncated" : ""}` : "No host text captured yet — run a Locopi chat request or paste sample text below.";
  return `<details class="replacement-scope" data-replacement-scope="${scope}"${open ? " open" : ""}><summary>${htmlText(title)}</summary><div class="replacement-workbench"><p class="hint" data-replacement-capture>${htmlText(capture)}</p><div class="replacement-rules">${locopiStatusInstructionReplacementRulesHtml(replacements, defaults)}</div><div class="replacement-texts" data-replacement-texts>${locopiStatusInstructionReplacementTextsHtml(snapshot, title)}</div><div class="replacement-actions"><button type="button" data-add-replacement>Add rule</button><button class="primary" type="button" data-apply-replacements>Apply rules</button><span class="result" data-replacement-result></span></div></div></details>`;
}

/**
 * @param {Readonly<Record<string, string>>} replacements
 * @param {Readonly<Record<string, string>>} defaults
 */
function locopiStatusInstructionReplacementRulesHtml(replacements, defaults) {
  return Object.entries(replacements).toSorted(([left], [right]) => Number(Object.hasOwn(defaults, left)) - Number(Object.hasOwn(defaults, right)) || left.localeCompare(right)).map(([pattern, replacement]) => locopiStatusInstructionReplacementRuleHtml(pattern, replacement, defaults[pattern])).join("");
}

/**
 * @param {import("./instruction-replacements.js").LocopiInstructionReplacementSnapshot | undefined} snapshot
 * @param {string} defaultLabel
 */
function locopiStatusInstructionReplacementTextsHtml(snapshot, defaultLabel) {
  const entries = snapshot?.entries?.length ? snapshot.entries.toSorted((left, right) => Number(left.original === left.rewritten) - Number(right.original === right.rewritten) || left.label.localeCompare(right.label)) : [{ label: "", original: snapshot?.original ?? "", rewritten: snapshot?.rewritten ?? "" }];
  return entries.map((entry) => { const label = entry.label || defaultLabel; return `<article class="replacement-text" data-replacement-text data-replacement-label="${htmlText(label)}">${entry.label ? `<div class="replacement-text-head"><h3>${htmlText(entry.label)}</h3></div>` : ""}<div class="replacement-columns"><label>Source text<textarea data-replacement-source spellcheck="false" placeholder="Paste text to test these rules.">${htmlText(entry.original)}</textarea></label><label>Live replacement preview<textarea data-replacement-preview readonly spellcheck="false">${htmlText(entry.rewritten)}</textarea></label></div></article>`; }).join("");
}

/**
 * @param {string} pattern
 * @param {string} replacement
 * @param {string | undefined} defaultReplacement
 */
function locopiStatusInstructionReplacementRuleHtml(pattern, replacement, defaultReplacement) {
  const builtIn = defaultReplacement !== undefined; const enabled = !builtIn || replacement !== ""; const displayed = builtIn && !enabled ? defaultReplacement : replacement;
  return `<article class="replacement-rule"><div class="replacement-rule-head">${builtIn ? `<label class="switch"><input type="checkbox" data-replacement-enabled${enabled ? " checked" : ""}> Enabled</label><span class="hint">Built-in</span>` : '<span class="hint">Custom</span>'}<span class="spacer"></span><span class="match" data-replacement-match hidden>Matched</span>${builtIn ? "" : '<button type="button" data-remove-replacement>Remove</button>'}</div><label>Regex pattern<textarea data-replacement-pattern${builtIn ? " readonly" : ""} spellcheck="false">${htmlText(pattern)}</textarea></label><label>Replacement text<textarea data-replacement-value spellcheck="false">${htmlText(displayed)}</textarea></label></article>`;
}

/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 */
function locopiStatusDashboardSettingsHtml(runtime, models) {
  const configuration = runtime.configuration; const inline = configuration.inlineCompletions;
  return `<section class="control-grid" aria-label="Locopi controls"><article class="panel"><h2>Endpoint</h2><label>Provider<select name="provider">${["openai-compatible", "lmstudio-rest", "unsloth-studio", "ollama"].map((value) => statusPanelSelectOptionHtml(value, value, configuration.provider)).join("")}</select></label><label>Base URL<input name="baseUrl" value="${htmlText(configuration.baseUrl)}"></label><label>Inference protocol<select name="inferenceProtocol">${["auto", "responses", "chat-completions", "lmstudio-rest"].map((value) => statusPanelSelectOptionHtml(value, value, configuration.inferenceProtocol)).join("")}</select></label></article><article class="panel"><h2>Fallback model</h2><label>Model<select name="model">${statusPanelModelSelectOptionsHtml(models, configuration.model)}</select></label><label>Reasoning<select name="reasoningMode">${["auto", "on", "off"].map((value) => statusPanelSelectOptionHtml(value, value, configuration.reasoningMode)).join("")}</select></label></article><article class="panel"><h2>Inline autocomplete</h2><label>Mode<select name="inlineCompletionChoice">${statusPanelInlineCompletionOptionsHtml(models, inline.enabled, inline.model)}</select></label><label>Prefix chars<input type="number" min="0" name="inlineCompletions.maxPrefixCharacters" value="${inline.maxPrefixCharacters}"></label><label>Suffix chars<input type="number" min="0" name="inlineCompletions.maxSuffixCharacters" value="${inline.maxSuffixCharacters}"></label><label>Timeout ms<input type="number" min="0" name="inlineCompletions.timeoutMs" value="${inline.timeoutMs ?? 0}"></label></article><article class="panel"><h2>Diagnostics</h2><label>Debug logging<select name="debugLevel">${["off", "metadata", "events", "payloads"].map((value) => statusPanelSelectOptionHtml(value, value, configuration.debugLevel)).join("")}</select></label><p class="hint">Payload logs can include prompt and editor text.</p></article></section>`;
}

/**
 * @param {StatusPanelUtilityRouting} routing
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 */
function locopiStatusUtilityRoutingHtml(routing, models) {
  if (!routing.available) return ""; const mode = routing.mode; const hidden = mode === "specific" ? "" : " hidden";
  const settings = { "chat.utilityModel": mode === "specific" ? `locopi/${routing.selectedUtilityModel}` : "", "chat.utilitySmallModel": mode === "specific" ? `locopi/${routing.selectedUtilitySmallModel}` : "", "chat.byokUtilityModelDefault": mode === "mainAgent" || mode === "copilot" ? mode : "none" };
  return `<section class="panel"><div class="utility-head"><div><h2>Background tasks</h2><p>Choose how VS Code handles titles, summaries, and quick helpers.</p><p class="hint"><strong>Current:</strong> ${htmlText(routing.summary)}</p></div><span class="state">${routing.state === "required" ? "Setup required" : "Custom setup"}</span></div><div class="utility-form"><label>Setup<select name="utilitySetupChoice">${statusPanelSelectOptionHtml("mainAgent", "Use main chat model", mode)}${statusPanelSelectOptionHtml("copilot", "Use GitHub Copilot", mode)}${statusPanelSelectOptionHtml("none", "Disable background tasks", mode)}${statusPanelSelectOptionHtml("specific", "Dedicated Locopi models", mode)}${mode === "external" ? '<option value="external" selected>Existing external setup</option>' : ""}</select></label><div id="utilityAdvancedModels" class="advanced-models"${hidden}><label>Larger tasks<select name="utilityModel">${statusPanelUtilityModelOptionsHtml(models, routing.selectedUtilityModel)}</select></label><label>Quick tasks<select name="utilitySmallModel">${statusPanelUtilityModelOptionsHtml(models, routing.selectedUtilitySmallModel)}</select></label></div><label>VS Code user settings to write<pre id="utilitySettingsPreview" class="preview">${htmlText(JSON.stringify(settings, undefined, 2))}</pre></label><div class="replacement-actions"><button id="applyUtilitySetup" class="primary" type="button"${mode === "external" ? " disabled" : ""}>Apply setup</button><a href="#" data-setting="chat.byokUtilityModelDefault">Open settings</a></div></div></section>`;
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {string} currentModel
 */
function statusPanelModelSelectOptionsHtml(models, currentModel) { return statusPanelModelOptions(models, currentModel).map((model) => statusPanelSelectOptionHtml(model.id, model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id, currentModel)).join(""); }
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {string} currentModel
 */
function statusPanelUtilityModelOptionsHtml(models, currentModel) { return statusPanelModelOptions(models, currentModel).map((model) => statusPanelSelectOptionHtml(`locopi/${model.id}`, model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id, `locopi/${currentModel}`)).join(""); }
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {boolean} enabled
 * @param {string} currentModel
 */
function statusPanelInlineCompletionOptionsHtml(models, enabled, currentModel) { const current = enabled ? (currentModel === LOCOPI_INLINE_COMPLETION_MODEL_AUTO ? currentModel : `model:${currentModel}`) : "off"; return [statusPanelSelectOptionHtml("off", "Off", current), statusPanelSelectOptionHtml("auto", "Auto", current), ...statusPanelModelOptions(models, currentModel).map((model) => statusPanelSelectOptionHtml(`model:${model.id}`, model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id, current))].join(""); }
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {string} currentModel
 */
function statusPanelModelOptions(models, currentModel) { const options = []; const seen = new Set(); for (const model of models) { if (!seen.has(model.id)) { seen.add(model.id); options.push(model); } } if (currentModel && currentModel !== "auto" && !seen.has(currentModel)) options.unshift({ id: currentModel, name: currentModel }); return options; }
/**
 * @param {string} value
 * @param {string} label
 * @param {string} current
 */
function statusPanelSelectOptionHtml(value, label, current) { return `<option value="${htmlText(value)}"${value === current ? " selected" : ""}>${htmlText(label)}</option>`; }

/** @param {import("./runtime.js").LocopiRuntime} runtime */
function locopiStatusDashboardActionsHtml(runtime) {
  const authAction = runtime.configuration.authMode === "apiKey" ? `<a class="action-chip" href="#" data-command="${runtime.apiKey ? LOCOPI_COMMANDS.clearApiKey : LOCOPI_COMMANDS.setApiKey}">${runtime.apiKey ? "Clear API Key" : "Set API Key"}</a>` : "";
  return [`<a class="action-chip" href="#" data-command="${LOCOPI_COMMANDS.selectModel}">Select Model</a>`, `<a class="action-chip" href="#" data-command="${LOCOPI_COMMANDS.selectProvider}">Select Provider</a>`, `<a class="action-chip" href="#" data-command="${LOCOPI_COMMANDS.showDiagnostics}">Diagnostics</a>`, authAction].filter(Boolean).join("");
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
