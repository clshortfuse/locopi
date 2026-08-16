import { listLocalModels, streamLocalChatParts } from "../local-api/client.js";
import { EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT, EMPTY_LOCAL_RESPONSE_TEXT, localMessagesFromVscodeLanguageModelMessages, sourceInstructionsFromVscodeLanguageModelMessages, terminalLocalTaskCompletion } from "../local-api/chat-messages.js";
import { locopiHiddenProgressMetadata } from "../local-api/visible-text.js";
import { abortIfCancellationRequested, abortSignalFromCancellationToken, VSCODE_CANCELLATION_MESSAGE } from "./cancellation.js";
import { LOCOPI_COMPACTION_FALLBACK_STRATEGIES, LOCOPI_REASONING_EFFORTS, locopiProviderBaseUrl, reasoningEffortFromValue, resolveChatInstructions, resolveVscodeLanguageModelTools } from "./configuration.js";
import { logLocopiCompactionDiagnostics, logLocopiFailureDiagnostics, logLocopiRawToolCallViolation, logLocopiRequestComplete, logLocopiRequestDiagnostics, logLocopiStreamDeltaDiagnostics, noopLocopiLogger } from "./diagnostics.js";
import { localErrorForLanguageModel } from "./errors.js";
import { LOCOPI_LANGUAGE_MODEL_VENDOR, registerFailClosedLocopiLanguageModelProvider } from "./fail-closed-language-model-provider.js";
import { readLocopiRuntime } from "./runtime.js";
import { languageModelQualifiedName, localToolsFromVscodeTools, stripUnsupportedLocalToolSchemaMetadata, withDefaultRunSubagentToolModel, withOptionalNullToolArgumentsRemoved } from "./tool-bridge.js";
import { createLocopiEditToolProgressReporter } from "./tool-progress.js";

export { LOCOPI_LANGUAGE_MODEL_VENDOR } from "./fail-closed-language-model-provider.js";
export const VSCODE_LANGUAGE_MODEL_USAGE_MIME = "usage";
const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;
const LANGUAGE_MODEL_CONFIGURATION_CONTEXT_SIZE_KEY = "contextSize";
const LANGUAGE_MODEL_CONFIGURATION_MAX_OUTPUT_TOKENS_KEY = "maxOutputTokens";
const LANGUAGE_MODEL_CONFIGURATION_TEMPERATURE_KEY = "temperature";
const LANGUAGE_MODEL_CONFIGURATION_REASONING_EFFORT_KEY = "reasoningEffort";
/**
 * Menu text per effort level, in the order the menu should present them.
 * @type {Record<string, { label: string, description: string }>}
 */
const REASONING_EFFORT_MENU = {
  auto: { label: "Auto", description: "Send no reasoning_effort; the endpoint's own default applies." },
  none: { label: "None", description: "Request no reasoning. On binary thinking templates this closes the think block." },
  minimal: { label: "Minimal", description: "Request near-zero reasoning; treated as none by endpoints without a distinct minimal tier." },
  low: { label: "Low", description: "Reasoning on at a low budget." },
  medium: { label: "Medium", description: "Reasoning on at a medium budget." },
  high: { label: "High", description: "Reasoning on at a high budget." },
  xhigh: { label: "Extra High", description: "Reasoning on at the highest budget." }
};
const MODEL_CATALOG_CACHE_TTL_MS = 60_000;
const TEXT_ENCODER = new TextEncoder();
/** @type {Set<import("vscode").EventEmitter<void>>} */
const modelInformationChangedEmitters = new Set();
/** @type {Map<string, { updatedAt: number, models: import("../local-api/openai-compatible.js").LocalModelSummary[] }>} */
const modelCatalogCache = new Map();
/** @type {Map<string, Promise<void>>} */
const modelCatalogRefreshes = new Map();

/**
 * @typedef {object} VscodeLanguageModelApi
 * @property {{ registerLanguageModelChatProvider(vendor: string, provider: import("vscode").LanguageModelChatProvider): { dispose(): void }, selectChatModels?: (selector?: { vendor?: string }) => Thenable<readonly import("vscode").LanguageModelChat[]> }} lm
 * @property {typeof import("vscode").LanguageModelTextPart} LanguageModelTextPart
 * @property {{ new(value: string | string[], id?: string, metadata?: Record<string, unknown>): unknown }} [LanguageModelThinkingPart]
 * @property {typeof import("vscode").LanguageModelToolCallPart} LanguageModelToolCallPart
 * @property {typeof import("vscode").LanguageModelDataPart} LanguageModelDataPart
 * @property {typeof import("vscode").LanguageModelError} LanguageModelError
 * @property {typeof import("vscode").LanguageModelChatMessageRole} LanguageModelChatMessageRole
 * @property {typeof import("vscode").LanguageModelChatToolMode} LanguageModelChatToolMode
 * @property {typeof import("vscode").Uri} Uri
 * @property {{ new(): import("vscode").EventEmitter<void> }} EventEmitter
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"] & { fs?: { readFile(uri: import("vscode").Uri): Thenable<Uint8Array> | Promise<Uint8Array> }, onDidChangeConfiguration?(listener: (event: { affectsConfiguration(section: string): boolean }) => unknown): { dispose(): void } }} workspace
 */

/** @typedef {{ prompt_tokens: number, completion_tokens: number, total_tokens: number, prompt_tokens_details?: { cached_tokens: number }, completion_tokens_details?: { reasoning_tokens: number } }} VscodeLanguageModelUsagePayload */

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiLanguageModelProvider(context, vscode, options = {}) {
  const logger = options.logger ?? noopLocopiLogger;
  const boundary = registerFailClosedLocopiLanguageModelProvider(context, vscode, { logger });
  try {
    boundary.setDelegate(createLocopiLanguageModelProvider(context, vscode, options));
  } catch (error) {
    logger.error("Locopi provider implementation failed to initialize; fail-closed provider remains active.", error instanceof Error ? error : String(error));
  }
  void prewarmLocopiLanguageModelProvider(vscode, logger);
}

/**
 * Ask VS Code to resolve Locopi models once activation finishes. This mirrors
 * Cocopi and helps VS Code 1.120 surface the provider without waiting for the
 * first manual model-picker interaction.
 *
 * @param {VscodeLanguageModelApi} vscode
 * @param {import("./diagnostics.js").LocopiLogger} logger
 */
async function prewarmLocopiLanguageModelProvider(vscode, logger) {
  if (typeof vscode.lm.selectChatModels !== "function") {
    return;
  }

  try {
    await vscode.lm.selectChatModels({ vendor: LOCOPI_LANGUAGE_MODEL_VENDOR });
  } catch (error) {
    logger.debug(`Locopi language model startup resolution skipped. error=${error instanceof Error ? error.message : String(error)}`);
  }
}

export function refreshLocopiLanguageModels() {
  modelCatalogCache.clear();
  modelCatalogRefreshes.clear();
  for (const emitter of modelInformationChangedEmitters) {
    emitter.fire(void 0);
  }
}

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions?: { dispose(): void }[] }} context
 * @param {VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 * @returns {import("vscode").LanguageModelChatProvider}
 */
export function createLocopiLanguageModelProvider(context, vscode, options = {}) {
  const logger = options.logger ?? noopLocopiLogger;
  const informationChanged = new vscode.EventEmitter();
  modelInformationChangedEmitters.add(informationChanged);
  const configurationSubscription = vscode.workspace.onDidChangeConfiguration?.((event) => {
    if (event.affectsConfiguration("locopi")) {
      modelCatalogCache.clear();
      informationChanged.fire(void 0);
    }
  });
  if (configurationSubscription && Array.isArray(context.subscriptions)) {
    context.subscriptions.push(configurationSubscription, informationChanged, {
      dispose() {
        modelInformationChangedEmitters.delete(informationChanged);
      }
    });
  }

  return {
    onDidChangeLanguageModelChatInformation: informationChanged.event,

    async provideLanguageModelChatInformation(options, token) {
      const informationOptions = options || { silent: false };
      const abort = token ? abortSignalFromCancellationToken(token) : undefined;
      try {
        const runtime = await readLocopiRuntime(context, vscode);
        const cacheKey = modelCatalogCacheKey(runtime);
        const cached = modelCatalogCache.get(cacheKey);
        if (cached && Date.now() - cached.updatedAt <= MODEL_CATALOG_CACHE_TTL_MS) {
          return cached.models.map((model) => languageModelInformationFromLocalModel(model, runtime.configuration, logger));
        }

        if (informationOptions.silent) {
          scheduleLocopiModelCatalogRefresh(context, vscode, runtime, informationChanged, logger);
          if (cached) {
            return cached.models.map((model) => languageModelInformationFromLocalModel(model, runtime.configuration, logger));
          }
          return [fallbackLanguageModelInformation(runtime.configuration.model, runtime.configuration, logger, "Model catalog loading")];
        }

        try {
          const models = await listLocalModels(runtime, abort?.signal);
          if (models.length > 0) {
            modelCatalogCache.set(cacheKey, { updatedAt: Date.now(), models });
            return models.map((model) => languageModelInformationFromLocalModel(model, runtime.configuration, logger));
          }
        } catch (error) {
          if (abort?.signal.aborted) {
            throw error;
          }
          // Keep the model picker usable when the local server is offline.
          if (cached) {
            return cached.models.map((model) => languageModelInformationFromLocalModel(model, runtime.configuration, logger));
          }
        }

        return [fallbackLanguageModelInformation(runtime.configuration.model, runtime.configuration, logger)];
      } finally {
        abort?.dispose();
      }
    },

    async provideLanguageModelChatResponse(model, messages, requestOptions, progress, token) {
      const abort = abortSignalFromCancellationToken(token);
      /** @type {import("./configuration.js").LocopiDebugLevel} */
      let debugLevel = "off";
      try {
        throwIfLanguageModelCancellationRequested(abort, token);
        const runtime = await readLocopiRuntime(context, vscode);
        debugLevel = runtime.configuration.debugLevel;
        const sourceInstructions = sourceInstructionsFromVscodeLanguageModelMessages(messages, vscode);
        const instructions = resolveChatInstructions(sourceInstructions, runtime.configuration);
        const localMessages = localMessagesFromVscodeLanguageModelMessages(
          messages,
          vscode,
          instructions
        );
        const taskCompletion = terminalLocalTaskCompletion(localMessages);
        if (taskCompletion) {
          let completionText = "";
          if (taskCompletion.summary && !taskCompletion.alreadyVisible) {
            completionText = taskCompletion.summary;
          } else if (taskCompletion.alreadyVisible) {
            completionText = "Task completed.";
          }
          if (completionText) {
            progress.report(new vscode.LanguageModelTextPart(completionText));
          }
          if (taskCompletion.summary || taskCompletion.alreadyVisible) {
            logger.info(`Language model completed after terminal task_complete result. source=language-model summaryPresent=${Boolean(taskCompletion.summary)} alreadyVisible=${taskCompletion.alreadyVisible}`);
            return;
          }
          logger.info("Language model terminal task_complete result had no visible summary; requesting a model follow-up. source=language-model");
        }
        const requestModel = model.id || runtime.configuration.model;
        const modelConfiguration = languageModelRequestConfiguration(requestOptions, model);
        /** @type {{ source: "language-model", model: string, chunks: number, bytes: number, toolCalls: number, usage?: import("../local-api/openai-compatible.js").LocalChatUsageSummary }} */
        const state = { source: "language-model", model: requestModel, chunks: 0, bytes: 0, toolCalls: 0 };
        const userTools = resolveVscodeLanguageModelTools(requestOptions.tools ?? [], runtime.configuration);
        const strippedToolSchemaMetadata = stripUnsupportedLocalToolSchemaMetadata(userTools);
        if (strippedToolSchemaMetadata > 0) {
          logger.info(`VS Code tool schema metadata stripped before local request. source=language-model count=${strippedToolSchemaMetadata}`);
        }
        const tools = localToolsFromVscodeTools(userTools, { strict: runtime.configuration.toolStrict });
        const toolMode = requestOptions.toolMode === vscode.LanguageModelChatToolMode.Required ? "required" : "auto";
        logLocopiRequestDiagnostics(logger, runtime.configuration.debugLevel, localMessages, {
          source: "language-model",
          provider: runtime.configuration.provider,
          model: requestModel,
          baseUrl: locopiProviderBaseUrl(runtime.configuration),
          endpoint: runtime.configuration.provider === "openai-compatible" ? runtime.configuration.openaiEndpoint : undefined,
          instructionsMode: runtime.configuration.chatInstructionsPlacement,
          sourceInstructions,
          resolvedInstructions: instructions,
          offeredTools: requestOptions.tools?.length ?? 0,
          localTools: tools.length,
          toolMode,
          toolNames: tools.map((tool) => tool.name)
        });
        const reasoningProgress = createLanguageModelReasoningProgressReporter(progress, vscode, logger);
        const editToolProgress = createLocopiEditToolProgressReporter({
          editProgressIntervalMs: runtime.configuration.editProgressIntervalMs,
          report(message) {
            reasoningProgress.report(message, "tool-progress");
          }
        });
        const defaultSubagentModel = languageModelQualifiedName(model, LOCOPI_LANGUAGE_MODEL_VENDOR);
        try {
          for await (const part of streamLocalChatParts(runtime, localMessages, requestModel, {
            signal: abort.signal,
            tools,
            toolMode,
            maxOutputTokens: modelConfiguration.maxOutputTokens,
            temperature: modelConfiguration.temperature,
            reasoningEffort: modelConfiguration.reasoningEffort,
            onRawToolCallViolation: (violation) => logLocopiRawToolCallViolation(logger, {
              source: "language-model",
              model: requestModel,
              violation
            })
          })) {
            throwIfLanguageModelCancellationRequested(abort, token);
            if (part.type === "usage") {
              state.usage = part.usage;
              continue;
            }
            if (part.type === "metadata") {
              continue;
            }
            if (part.type === "progress") {
              reasoningProgress.report(part.message, "progress");
              continue;
            }
            if (part.type === "toolCallProgress") {
              editToolProgress.accept(part);
              continue;
            }
            if (part.type === "reasoning") {
              state.chunks += 1;
              state.bytes += part.text.length;
              logLocopiStreamDeltaDiagnostics(logger, runtime.configuration.debugLevel, part.text, state);
              reasoningProgress.report(part.text);
              continue;
            }
            if (part.type === "toolCall") {
              reasoningProgress.finish();
              const toolCall = withOptionalNullToolArgumentsRemoved(withDefaultRunSubagentToolModel(part, defaultSubagentModel), requestOptions.tools);
              editToolProgress.finish(toolCall);
              state.toolCalls += 1;
              progress.report(new vscode.LanguageModelToolCallPart(toolCall.callId, toolCall.name, toolCall.input));
              continue;
            }
            if (part.text) {
              reasoningProgress.finish();
              state.chunks += 1;
              state.bytes += part.text.length;
              logLocopiStreamDeltaDiagnostics(logger, runtime.configuration.debugLevel, part.text, state);
              progress.report(new vscode.LanguageModelTextPart(part.text));
            }
          }
        } finally {
          editToolProgress.dispose();
        }
        reasoningProgress.finish();
        throwIfLanguageModelCancellationRequested(abort, token);
        if (state.chunks === 0 && state.toolCalls === 0) {
          const fallbackText = emptyLocalResponseText(localMessages);
          state.chunks = 1;
          state.bytes = fallbackText.length;
          logger.info(`Local model returned an empty response. source=language-model model=${requestModel}`);
          progress.report(new vscode.LanguageModelTextPart(fallbackText));
        }
        emitLanguageModelUsage(state.usage, progress, vscode);
        logLocopiRequestComplete(logger, runtime.configuration.debugLevel, state);
      } catch (error) {
        if (abort.signal.aborted) {
          logger.info(`VS Code cancelled the Locopi language-model request. model=${model.id || "unknown"}`);
        } else {
          logLocopiFailureDiagnostics(logger, debugLevel, error instanceof Error ? error : String(error));
        }
        throw localErrorForLanguageModel(error, abort.signal, vscode);
      } finally {
        abort.dispose();
      }
    },

    async provideTokenCount(_model, text) {
      const rawText = typeof text === "string" ? text : text.content.map((part) => part && typeof part === "object" && "value" in part && typeof part.value === "string" ? part.value : "").join("\n\n");
      return approximateTokenCount(rawText);
    }
  };
}

/**
 * @param {import("./cancellation.js").AbortSignalRegistration} abort
 * @param {import("vscode").CancellationToken} token
 */
function throwIfLanguageModelCancellationRequested(abort, token) {
  if (abortIfCancellationRequested(abort, token)) {
    throw new Error(VSCODE_CANCELLATION_MESSAGE);
  }
}

/**
 * Matches Cocopi's language-model reasoning presentation: use VS Code's native
 * thinking part when available, with a markdown details fallback for older hosts.
 *
 * @param {import("vscode").Progress<import("vscode").LanguageModelResponsePart>} progress
 * @param {{ LanguageModelTextPart: typeof import("vscode").LanguageModelTextPart, LanguageModelThinkingPart?: { new(value: string | string[], id?: string, metadata?: Record<string, unknown>): unknown } }} vscode
 * @param {import("./diagnostics.js").LocopiLogger} logger
 */
function createLanguageModelReasoningProgressReporter(progress, vscode, logger) {
  let fallbackOpen = false;
  let nativeOpen = false;
  /** @type {{ new(value: string | string[], id?: string, metadata?: Record<string, unknown>): unknown } | undefined} */
  let NativeThinkingPart;
  try {
    NativeThinkingPart = vscode.LanguageModelThinkingPart;
  } catch (error) {
    logger.info(`Locopi native language-model thinking parts are unavailable; using text fallback. error=${error instanceof Error ? error.message : String(error)}`);
  }

  /**
   * @param {string | string[]} value
   * @param {string} [id]
   * @param {Record<string, unknown>} [metadata]
   */
  const reportNativePart = (value, id, metadata) => {
    if (!NativeThinkingPart) {
      return false;
    }
    try {
      progress.report(/** @type {import("vscode").LanguageModelResponsePart} */ (new NativeThinkingPart(value, id, metadata)));
      return true;
    } catch (error) {
      NativeThinkingPart = undefined;
      logger.info(`Locopi native language-model thinking parts are unavailable; using text fallback. error=${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  /**
   * @param {string} text
   * @param {string} reason
   */
  const reportFallbackPart = (text, reason) => {
    const part = new vscode.LanguageModelTextPart(text);
    try {
      Reflect.set(part, "metadata", locopiHiddenProgressMetadata(reason));
    } catch {
      // The stable text fallback remains usable even if a host seals parts.
    }
    progress.report(part);
  };

  return {
    /**
     * @param {string} text
     * @param {string} [reason]
     */
    report(text, reason = "reasoning") {
      if (reportNativePart(text, undefined, locopiHiddenProgressMetadata(reason))) {
        nativeOpen = true;
        return;
      }

      if (!fallbackOpen) {
        reportFallbackPart("<details open><summary>Thinking</summary>\n\n", reason);
        fallbackOpen = true;
      }
      reportFallbackPart(text, reason);
    },

    finish() {
      if (NativeThinkingPart) {
        if (nativeOpen) {
          reportNativePart("", "", locopiHiddenProgressMetadata("reasoning", { vscode_reasoning_done: true }));
          nativeOpen = false;
        }
        if (NativeThinkingPart) {
          return;
        }
      }

      if (!fallbackOpen) {
        return;
      }
      reportFallbackPart("\n\n</details>\n\n", "reasoning");
      fallbackOpen = false;
    }
  };
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalChatUsageSummary | undefined} usage
 * @param {import("vscode").Progress<import("vscode").LanguageModelResponsePart>} progress
 * @param {VscodeLanguageModelApi} vscode
 */
function emitLanguageModelUsage(usage, progress, vscode) {
  const payload = languageModelUsagePayloadFromLocalUsageSummary(usage);
  if (!payload) {
    return;
  }

  progress.report(new vscode.LanguageModelDataPart(TEXT_ENCODER.encode(JSON.stringify(payload)), VSCODE_LANGUAGE_MODEL_USAGE_MIME));
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalChatUsageSummary | undefined} usage
 * @returns {VscodeLanguageModelUsagePayload | undefined}
 */
function languageModelUsagePayloadFromLocalUsageSummary(usage) {
  if (!usage || typeof usage.inputTokens !== "number" || typeof usage.outputTokens !== "number") {
    return;
  }

  /** @type {VscodeLanguageModelUsagePayload} */
  const payload = {
    prompt_tokens: usage.inputTokens,
    completion_tokens: usage.outputTokens,
    total_tokens: typeof usage.totalTokens === "number" ? usage.totalTokens : usage.inputTokens + usage.outputTokens
  };
  if (typeof usage.cachedTokens === "number") {
    payload.prompt_tokens_details = { cached_tokens: usage.cachedTokens };
  }
  if (typeof usage.reasoningTokens === "number") {
    payload.completion_tokens_details = { reasoning_tokens: usage.reasoningTokens };
  }

  return payload;
}

/**
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 */
export function emptyLocalResponseText(messages) {
  const lastToolResult = lastNonEmptyToolResult(messages);
  if (!lastToolResult) {
    return EMPTY_LOCAL_RESPONSE_TEXT;
  }
  const toolContent = typeof lastToolResult.content === "string" ? lastToolResult.content : "";

  return [
    EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT,
    "",
    truncateToolResultForEmptyResponse(toolContent)
  ].join("\n");
}

/**
 * Locopi mirrors Cocopi's image handling: consume direct VS Code image data
 * parts from user messages, but do not dereference chat response resource URIs
 * from message text. Those URIs commonly come from historical tool results and
 * replaying them as fresh image input makes every follow-up request pay the
 * image cost again.
 *
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @param {VscodeLanguageModelApi} _vscode
 * @param {import("./diagnostics.js").LocopiLogger} [_logger]
 * @returns {Promise<import("../local-api/chat-messages.js").LocalChatMessage[]>}
 */
export async function hydrateLocalMessagesWithVscodeImageResources(messages, _vscode, _logger) {
  void _vscode;
  void _logger;
  return messages;
}

/**
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @returns {import("../local-api/chat-messages.js").LocalChatMessage | undefined}
 */
function lastNonEmptyToolResult(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "tool" && typeof message.content === "string" && message.content.trim()) {
      return message;
    }
  }
  return;
}

/** @param {string} content */
function truncateToolResultForEmptyResponse(content) {
  const normalized = content.trim().replaceAll(/\s+/gu, " ");
  return normalized.length <= 500 ? normalized : `${normalized.slice(0, 497)}...`;
}

/** @param {import("./runtime.js").LocopiRuntime} runtime */
function modelCatalogCacheKey(runtime) {
  const configuration = runtime.configuration;
  return [
    configuration.provider,
    locopiProviderBaseUrl(configuration),
    configuration.provider === "openai-compatible" ? configuration.openaiEndpoint : "native",
    configuration.authMode,
    runtime.apiKey ? "api-key" : "no-key"
  ].join("|");
}

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} _context
 * @param {VscodeLanguageModelApi} _vscode
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {import("vscode").EventEmitter<void>} informationChanged
 * @param {import("./diagnostics.js").LocopiLogger} logger
 */
function scheduleLocopiModelCatalogRefresh(_context, _vscode, runtime, informationChanged, logger) {
  void _context;
  void _vscode;
  const cacheKey = modelCatalogCacheKey(runtime);
  if (modelCatalogRefreshes.has(cacheKey)) {
    return;
  }

  const refresh = (async () => {
    try {
      const models = await listLocalModels(runtime);
      if (models.length > 0) {
        modelCatalogCache.set(cacheKey, { updatedAt: Date.now(), models });
        informationChanged.fire(void 0);
      }
    } catch (error) {
      logger.debug(`Locopi background model catalog refresh skipped. error=${error instanceof Error ? error.message : String(error)}`);
    } finally {
      modelCatalogRefreshes.delete(cacheKey);
    }
  })();
  modelCatalogRefreshes.set(cacheKey, refresh);
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 * @param {import("./diagnostics.js").LocopiLogger} [logger]
 * @returns {import("vscode").LanguageModelChatInformation}
 */
export function languageModelInformationFromLocalModel(model, configuration, logger = noopLocopiLogger) {
  const limits = languageModelTokenLimits(model, configuration);
  const toolCalling = resolveCapability(configuration.toolCalling, model.toolCalling);
  logLocopiCompactionDiagnostics(logger, configuration.debugLevel, {
    model: model.id,
    ...limits,
    fallbackStrategy: configuration.compactionFallbackStrategy,
    useModelDefault: configuration.useModelDefaultCompactionLimit
  });
  const configurationSchema = locopiLanguageModelConfigurationSchema(limits, configuration, model);
  /** @type {import("vscode").LanguageModelChatInformation & Record<string, unknown>} */
  const information = {
    id: model.id,
    name: model.name || model.id,
    family: model.family || "local",
    tooltip: "Local model through Locopi",
    detail: locopiModelDetail(model.detail ?? model.id),
    version: model.id,
    isUserSelectable: true,
    isBYOK: true,
    maxInputTokens: limits.maxInputTokens,
    maxOutputTokens: limits.maxOutputTokens,
    ...(configurationSchema ? { configurationSchema } : {}),
    capabilities: /** @type {import("vscode").LanguageModelChatCapabilities & Record<string, unknown>} */ ({
      imageInput: resolveCapability(configuration.imageInput, model.vision),
      toolCalling,
      agentMode: toolCalling
    })
  };
  return information;
}

/**
 * @param {import("vscode").ProvideLanguageModelChatResponseOptions} requestOptions
 * @param {import("vscode").LanguageModelChatInformation} model
 */
function languageModelRequestConfiguration(requestOptions, model) {
  const value = requestOptions.modelConfiguration;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const temperature = readBoundedNumber(value[LANGUAGE_MODEL_CONFIGURATION_TEMPERATURE_KEY], 0, 2);
  const requestedMaxOutputTokens = readPositiveInteger(value[LANGUAGE_MODEL_CONFIGURATION_MAX_OUTPUT_TOKENS_KEY]);
  const reasoningEffort = reasoningEffortFromValue(value[LANGUAGE_MODEL_CONFIGURATION_REASONING_EFFORT_KEY]);
  return {
    ...(temperature === undefined ? {} : { temperature }),
    ...(requestedMaxOutputTokens === undefined ? {} : { maxOutputTokens: Math.min(requestedMaxOutputTokens, model.maxOutputTokens) }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort })
  };
}

/**
 * Effort levels to offer for a model: those it advertises, or all of them when it advertises none.
 * Offering a level the endpoint rejects turns the menu into a source of 400s.
 *
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 * @returns {string[]}
 */
function reasoningEffortChoices(model) {
  const known = Object.keys(REASONING_EFFORT_MENU).filter((level) => level !== LOCOPI_REASONING_EFFORTS.auto);
  const advertised = (model.reasoningEfforts ?? []).filter((level) => known.includes(level));
  const offered = advertised.length > 0 ? advertised : known;
  // Menu order follows REASONING_EFFORT_MENU, not the endpoint's array order.
  return [LOCOPI_REASONING_EFFORTS.auto, ...known.filter((level) => offered.includes(level))];
}

/**
 * @param {{ defaultInputTokens: number, maxInputTokens: number, maxOutputTokens: number }} limits
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 */
function locopiLanguageModelConfigurationSchema(limits, configuration, model) {
  const reasoningEffortLevels = reasoningEffortChoices(model);
  /** @type {Record<string, Record<string, unknown>>} */
  const properties = {
    [LANGUAGE_MODEL_CONFIGURATION_MAX_OUTPUT_TOKENS_KEY]: {
      type: "number",
      title: "Maximum Output Tokens",
      description: "Caps tokens generated for each Locopi request.",
      minimum: 1,
      maximum: limits.maxOutputTokens,
      default: limits.maxOutputTokens,
      group: "tokens"
    },
    [LANGUAGE_MODEL_CONFIGURATION_TEMPERATURE_KEY]: {
      type: "number",
      title: "Temperature",
      description: "Controls response randomness. The endpoint default is used when this option is not configured.",
      minimum: 0,
      maximum: 2,
      ...(configuration.temperature === undefined ? {} : { default: configuration.temperature }),
      group: "sampling"
    },
    [LANGUAGE_MODEL_CONFIGURATION_REASONING_EFFORT_KEY]: {
      type: "string",
      title: "Thinking Effort",
      description: "Controls how much thinking Locopi requests from this model. Auto sends nothing, so the endpoint's own default applies.",
      enum: reasoningEffortLevels,
      enumItemLabels: reasoningEffortLevels.map((level) => REASONING_EFFORT_MENU[level].label),
      enumDescriptions: reasoningEffortLevels.map((level) => REASONING_EFFORT_MENU[level].description),
      default: LOCOPI_REASONING_EFFORTS.auto,
      // "navigation" renders the control inline in the chat input beside the model name; any
      // other group buries it in the model configuration panel.
      group: "navigation"
    }
  };
  if (limits.defaultInputTokens < limits.maxInputTokens) {
    properties[LANGUAGE_MODEL_CONFIGURATION_CONTEXT_SIZE_KEY] = {
      type: "number",
      title: "Context Size",
      description: "Controls how much chat context VS Code keeps before compacting Locopi requests.",
      enum: [limits.defaultInputTokens, limits.maxInputTokens],
      enumItemLabels: [formatTokenCount(limits.defaultInputTokens), formatTokenCount(limits.maxInputTokens)],
      enumDescriptions: ["Default recommended context size.", "Maximum available context size."],
      default: limits.defaultInputTokens,
      group: "tokens"
    };
  }
  return { properties };
}

/** @param {string} detail */
function locopiModelDetail(detail) {
  return detail ? `$(locopi) ${detail}` : "$(locopi) Local model";
}

/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 */
export function languageModelTokenLimits(model, configuration) {
  // The endpoint is the authority on its own context. Endpoints advertising nothing fall back to
  // DEFAULT_CONTEXT_WINDOW; use `locopi.maxInputTokens` to go lower.
  const modelContextWindow = configuration.useModelDefaultCompactionLimit !== false && model.contextWindow && model.contextWindow > 1 ? model.contextWindow : undefined;
  const contextWindow = modelContextWindow ?? DEFAULT_CONTEXT_WINDOW;
  const maxOutputTokens = outputTokensForContextWindow(contextWindow, configuration.maxOutputTokens);
  const fullInputTokens = Math.max(1, contextWindow - maxOutputTokens);
  const fallbackInputTokens = configuration.compactionFallbackStrategy === LOCOPI_COMPACTION_FALLBACK_STRATEGIES.full
    ? fullInputTokens
    : Math.max(1, Math.floor(fullInputTokens * 0.9));
  const defaultInputTokens = capInputTokens(fallbackInputTokens, configuration.maxInputTokens);
  const maxInputTokens = defaultInputTokens;
  return {
    contextWindow,
    defaultInputTokens,
    maxInputTokens,
    maxOutputTokens,
    source: tokenLimitSource(modelContextWindow, configuration, defaultInputTokens, fallbackInputTokens)
  };
}

/** @param {unknown} value */
function readPositiveInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/**
 * @param {unknown} value
 * @param {number} minimum
 * @param {number} maximum
 */
function readBoundedNumber(value, minimum, maximum) {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum ? value : undefined;
}

/** @param {number} tokens */
function formatTokenCount(tokens) {
  if (tokens >= 1_000_000) {
    return `${formatTokenUnit(tokens / 1_000_000)}M`;
  }
  if (tokens >= 1000) {
    return `${formatTokenUnit(tokens / 1000)}K`;
  }
  return String(tokens);
}

/** @param {number} value */
function formatTokenUnit(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/u, "");
}

/**
 * @param {number} contextWindow
 * @param {number} configuredMaxOutputTokens
 */
function outputTokensForContextWindow(contextWindow, configuredMaxOutputTokens) {
  const requestedMaxOutputTokens = configuredMaxOutputTokens > 0 ? configuredMaxOutputTokens : DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.max(1, Math.min(requestedMaxOutputTokens, contextWindow - 1));
}

/**
 * @param {number | undefined} modelContextWindow
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 * @param {number} maxInputTokens
 * @param {number} fallbackInputTokens
 */
function tokenLimitSource(modelContextWindow, configuration, maxInputTokens, fallbackInputTokens) {
  if (configuration.maxInputTokens > 0 && maxInputTokens < fallbackInputTokens) {
    return modelContextWindow ? "model-capped" : "fallback-capped";
  }
  if (configuration.compactionFallbackStrategy === LOCOPI_COMPACTION_FALLBACK_STRATEGIES.full) {
    return modelContextWindow ? "model" : "fallback";
  }
  return modelContextWindow ? "model-fallback" : "fallback";
}

/**
 * @param {number} resolvedMaxInputTokens
 * @param {number} configuredMaxInputTokens
 */
function capInputTokens(resolvedMaxInputTokens, configuredMaxInputTokens) {
  return configuredMaxInputTokens > 0
    ? Math.max(1, Math.min(resolvedMaxInputTokens, configuredMaxInputTokens))
    : resolvedMaxInputTokens;
}

/**
 * @param {string} modelId
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 * @param {import("./diagnostics.js").LocopiLogger} [logger]
 * @param {string} [detail]
 * @returns {import("vscode").LanguageModelChatInformation}
 */
function fallbackLanguageModelInformation(modelId, configuration, logger = noopLocopiLogger, detail = modelId) {
  return languageModelInformationFromLocalModel({
    id: modelId,
    name: modelId,
    detail,
    family: "local"
  }, configuration, logger);
}

/**
 * @param {import("./configuration.js").LocopiCapabilityMode} mode
 * @param {boolean | undefined} detected
 */
function resolveCapability(mode, detected) {
  if (mode === "on") {
    return true;
  }
  if (mode === "off") {
    return false;
  }
  return Boolean(detected);
}

/** @param {string} text */
function approximateTokenCount(text) {
  return Math.max(1, Math.ceil(text.length / 4));
}
