export const LOCOPI_LANGUAGE_MODEL_VENDOR = "locopi";

const LOCOPI_PROTECTED_MODEL_IDS_STORAGE_KEY = "locopi.protectedModelIds.v1";
const DEFAULT_LOCOPI_MODEL_ID = "local-model";
const DEFAULT_MODEL_CONTEXT_WINDOW = 128_000;
const DEFAULT_MODEL_MAX_OUTPUT_TOKENS = 16_384;
const LOCOPI_QUALIFIED_MODEL_CONFIGURATION_KEYS = [
  ["chat", "utilityModel"],
  ["chat", "utilitySmallModel"],
  ["inlineChat", "defaultModel"],
  ["github.copilot.chat.implementAgent", "model"],
  ["github.copilot.chat.askAgent", "model"],
  ["github.copilot.chat.exploreAgent", "model"],
  ["github.copilot.chat.conversationCompaction", "model"],
  ["github.copilot.chat.executionSubagent", "model"],
  ["github.copilot.chat.searchSubagent", "model"]
];

/** @typedef {{ debug(message: string): void, info(message: string): void, error(message: string, error?: Error | string): void, dispose(): void }} FailClosedLogger */
/** @typedef {{ subscriptions: { dispose(): void }[], globalState?: { get(key: string): unknown, update(key: string, value: readonly string[]): Thenable<void> | Promise<void> } }} FailClosedContext */
/** @typedef {{ lm: { registerLanguageModelChatProvider(vendor: string, provider: import("vscode").LanguageModelChatProvider): { dispose(): void } }, LanguageModelTextPart: typeof import("vscode").LanguageModelTextPart, workspace: { getConfiguration(section?: string): { get(key: string, defaultValue: string): unknown } } }} FailClosedVscodeApi */

const noopLogger = /** @type {FailClosedLogger} */ ({
  debug() {},
  info() {},
  error() {},
  dispose() {}
});

/**
 * Register Locopi's provider boundary before any optional extension modules load.
 *
 * @param {FailClosedContext} context
 * @param {FailClosedVscodeApi} vscode
 * @param {{ logger?: FailClosedLogger }} [options]
 */
export function registerFailClosedLocopiLanguageModelProvider(context, vscode, options = {}) {
  const controller = createFailClosedLocopiLanguageModelProvider(context, vscode, options);
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(
    LOCOPI_LANGUAGE_MODEL_VENDOR,
    controller.provider
  ));
  return controller;
}

/**
 * Keep known local model IDs routed through Locopi. If discovery rejects or
 * forgets an ID, the host must not silently substitute a non-local provider.
 * Delegate request failures propagate unchanged for normal host retry handling.
 *
 * @param {FailClosedContext} context
 * @param {FailClosedVscodeApi} vscode
 * @param {{ logger?: FailClosedLogger }} [options]
 */
export function createFailClosedLocopiLanguageModelProvider(context, vscode, options = {}) {
  let logger = options.logger ?? noopLogger;
  const modelInformationChanged = createVoidEventEmitter();
  /** @type {Map<string, import("vscode").LanguageModelChatInformation>} */
  const protectedInformationById = new Map();
  /** @type {Set<string> | undefined} */
  let persistedProtectedModelIds;
  let protectedHistoryRead = false;
  /** @type {import("vscode").LanguageModelChatProvider | undefined} */
  let delegate;

  /**
   * @param {readonly import("vscode").LanguageModelChatInformation[]} current
   * @param {string} detail
   * @param {boolean} discoverySucceeded
   */
  const protectedModelInformation = async (current, detail, discoverySucceeded) => {
    if (discoverySucceeded) {
      protectedInformationById.clear();
      for (const information of current) {
        if (information?.id) {
          protectedInformationById.set(information.id, information);
        }
      }
    } else {
      if (!protectedHistoryRead) {
        protectedHistoryRead = true;
        persistedProtectedModelIds = new Set();
        try {
          for (const modelId of parseProtectedModelIds(context.globalState?.get(LOCOPI_PROTECTED_MODEL_IDS_STORAGE_KEY))) {
            persistedProtectedModelIds.add(modelId);
          }
        } catch (error) {
          logFailClosedError(logger, "Locopi protected model history could not be read from extension state; continuing with configured and in-memory identifiers.", normalizeCaughtError(error));
        }
      }

      for (const modelId of persistedProtectedModelIds ?? []) {
        if (!protectedInformationById.has(modelId)) {
          protectedInformationById.set(modelId, genericLanguageModelInformation(modelId, detail));
        }
      }
    }

    for (const modelId of locopiConfiguredLanguageModelIds(vscode)) {
      if (!protectedInformationById.has(modelId)) {
        protectedInformationById.set(modelId, genericLanguageModelInformation(modelId, detail));
      }
    }

    if (protectedInformationById.size === 0) {
      protectedInformationById.set(DEFAULT_LOCOPI_MODEL_ID, genericLanguageModelInformation(DEFAULT_LOCOPI_MODEL_ID, detail));
    }

    const protectedIds = new Set(protectedInformationById.keys());
    const addedIds = [...protectedIds].filter((modelId) => !persistedProtectedModelIds?.has(modelId));
    if (discoverySucceeded) {
      // The in-memory set stays pruned for this session even if persisting below fails.
      persistedProtectedModelIds = protectedIds;
      protectedHistoryRead = true;
    }
    if (context.globalState && (discoverySucceeded || addedIds.length > 0)) {
      try {
        await context.globalState.update(LOCOPI_PROTECTED_MODEL_IDS_STORAGE_KEY, [...protectedIds].toSorted());
      } catch (error) {
        logFailClosedError(logger, "Locopi protected model history could not be stored in extension state; current process remains fail-closed.", normalizeCaughtError(error));
      }
    }

    return [...protectedInformationById.values()];
  };

  /** @type {import("vscode").LanguageModelChatProvider} */
  const provider = {
    onDidChangeLanguageModelChatInformation: modelInformationChanged.event,

    async provideLanguageModelChatInformation(requestOptions, token) {
      if (!delegate) {
        return protectedModelInformation([], "Provider unavailable; protected local route", false);
      }

      try {
        const information = await delegate.provideLanguageModelChatInformation(requestOptions, token);
        if (!Array.isArray(information) || information.length === 0) {
          logFailClosedError(logger, "Locopi provider returned no models; retaining protected local model identifiers.");
          return protectedModelInformation([], "Model discovery returned no models; protected local route", false);
        }
        return protectedModelInformation(information, "Protected local route", true);
      } catch (error) {
        logFailClosedError(logger, "Locopi model discovery failed; retaining protected local model identifiers.", normalizeCaughtError(error));
        return protectedModelInformation([], "Model discovery unavailable; protected local route", false);
      }
    },

    async provideLanguageModelChatResponse(model, messages, requestOptions, progress, token) {
      if (!delegate) {
        reportLocalLocopiFailure(progress, vscode, model.id, logger);
        return;
      }

      await delegate.provideLanguageModelChatResponse(model, messages, requestOptions, progress, token);
    },

    async provideTokenCount(model, text, token) {
      try {
        if (delegate) {
          return await delegate.provideTokenCount(model, text, token);
        }
      } catch (error) {
        logFailClosedError(logger, "Locopi token counting failed; using a local estimate.", normalizeCaughtError(error));
      }

      return approximateTokenCountFromCharacters(estimatedLanguageModelInputCharacters(text));
    }
  };

  return {
    provider,
    /** @param {FailClosedLogger} value */
    setLogger(value) {
      logger = value;
    },
    /** @param {import("vscode").LanguageModelChatProvider} value */
    setDelegate(value) {
      delegate = value;
      try {
        const subscription = delegate.onDidChangeLanguageModelChatInformation?.(() => {
          modelInformationChanged.fire();
        });
        if (subscription) {
          context.subscriptions.push(subscription);
        }
      } catch (error) {
        logFailClosedError(logger, "Locopi provider model-change notifications are unavailable; the fail-closed provider remains active.", normalizeCaughtError(error));
      }
      modelInformationChanged.fire();
    }
  };
}

/**
 * @param {import("vscode").Progress<import("vscode").LanguageModelResponsePart>} progress
 * @param {FailClosedVscodeApi} vscode
 * @param {string} modelId
 * @param {FailClosedLogger} logger
 */
function reportLocalLocopiFailure(progress, vscode, modelId, logger) {
  const text = `Locopi local failure (not model-authored): The provider implementation is unavailable. No local endpoint request was sent. Locopi did not invoke a replacement provider for ${modelId || "the selected model"}. See the Locopi logs for details.`;
  try {
    progress.report(new vscode.LanguageModelTextPart(text));
  } catch (error) {
    logFailClosedError(logger, "Locopi could not report its local fail-closed response to VS Code.", normalizeCaughtError(error));
  }
}

/** @param {FailClosedVscodeApi} vscode */
function locopiConfiguredLanguageModelIds(vscode) {
  const modelIds = new Set();
  const configuredModel = readConfigurationString(vscode, "locopi", "model");
  modelIds.add(configuredModel || DEFAULT_LOCOPI_MODEL_ID);
  for (const [section, key] of LOCOPI_QUALIFIED_MODEL_CONFIGURATION_KEYS) {
    const value = readConfigurationString(vscode, section, key);
    if (value.startsWith(`${LOCOPI_LANGUAGE_MODEL_VENDOR}/`)) {
      const modelId = value.slice(LOCOPI_LANGUAGE_MODEL_VENDOR.length + 1);
      if (modelId) {
        modelIds.add(modelId);
      }
    }
  }
  return [...modelIds];
}

/**
 * @param {FailClosedVscodeApi} vscode
 * @param {string} section
 * @param {string} key
 */
function readConfigurationString(vscode, section, key) {
  try {
    const value = vscode.workspace.getConfiguration(section).get(key, "");
    return typeof value === "string" ? value.trim() : "";
  } catch {
    return "";
  }
}

/** @param {unknown} stored */
function parseProtectedModelIds(stored) {
  return new Set(Array.isArray(stored) ? stored.filter((value) => typeof value === "string" && value.length > 0) : []);
}

/**
 * @param {string} model
 * @param {string} detail
 * @returns {import("vscode").LanguageModelChatInformation}
 */
function genericLanguageModelInformation(model, detail) {
  return {
    id: model,
    name: model,
    family: "local",
    tooltip: "Local model through Locopi",
    detail: `$(locopi) ${detail}`,
    version: model,
    isBYOK: true,
    isUserSelectable: true,
    maxInputTokens: Math.floor((DEFAULT_MODEL_CONTEXT_WINDOW - DEFAULT_MODEL_MAX_OUTPUT_TOKENS) * 0.9),
    maxOutputTokens: DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
    capabilities: /** @type {import("vscode").LanguageModelChatCapabilities & Record<string, unknown>} */ ({
      imageInput: false,
      toolCalling: false,
      agentMode: false
    })
  };
}

/** @param {string | import("vscode").LanguageModelChatRequestMessage} input */
function estimatedLanguageModelInputCharacters(input) {
  if (typeof input === "string") {
    return input.length;
  }
  let characters = 0;
  for (const part of input?.content ?? []) {
    if (part && typeof part === "object" && typeof Reflect.get(part, "value") === "string") {
      characters += Reflect.get(part, "value").length;
    }
  }
  return characters;
}

/** @param {number} characters */
function approximateTokenCountFromCharacters(characters) {
  return Math.max(1, Math.ceil(characters / 4));
}

/** @param {unknown} error */
function normalizeCaughtError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * @param {FailClosedLogger} logger
 * @param {string} message
 * @param {Error} [error]
 */
function logFailClosedError(logger, message, error) {
  try {
    logger.error(message, error);
  } catch {
    // Diagnostics are best-effort inside the provider routing boundary.
  }
}

function createVoidEventEmitter() {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  return {
    /**
     * @param {() => void} listener
     * @returns {{ dispose(): void }}
     */
    event(listener) {
      listeners.add(listener);
      return {
        dispose() {
          listeners.delete(listener);
        }
      };
    },
    fire() {
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A host listener must not break provider routing.
        }
      }
    }
  };
}