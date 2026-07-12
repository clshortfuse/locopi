/** @typedef {'openai-compatible' | 'lmstudio-rest' | 'ollama'} LocopiProvider */
/** @typedef {'openai-compatible' | 'lmstudio-rest' | 'ollama'} LocopiDiscoverySource */
/** @typedef {'chat-completions' | 'responses'} LocopiOpenAIEndpoint */
/** @typedef {'off' | 'metadata' | 'events' | 'payloads'} LocopiDebugLevel */
/** @typedef {'optional' | 'replace' | 'append' | 'regex'} LocopiChatInstructionsMode */
/** @typedef {'auto' | 'on' | 'off'} LocopiCapabilityMode */
/** @typedef {'ninety-percent' | 'full'} LocopiCompactionFallbackStrategy */
/** @typedef {'selected' | 'configured'} LocopiChatParticipantModelSource */

export const LOCOPI_CONFIGURATION_SECTION = "locopi";
export const DEFAULT_EDIT_PROGRESS_INTERVAL_MS = 30_000;

export const LOCOPI_PROVIDERS = /** @type {const} */ ({
  openaiCompatible: "openai-compatible",
  lmstudioRest: "lmstudio-rest",
  ollama: "ollama"
});

export const LOCOPI_OPENAI_ENDPOINTS = /** @type {const} */ ({
  chatCompletions: "chat-completions",
  responses: "responses"
});

export const LOCOPI_DEBUG_LEVELS = /** @type {const} */ ({
  off: "off",
  metadata: "metadata",
  events: "events",
  payloads: "payloads"
});

export const LOCOPI_CHAT_INSTRUCTIONS_MODES = /** @type {const} */ ({
  optional: "optional",
  replace: "replace",
  append: "append",
  regex: "regex"
});

export const LOCOPI_CAPABILITY_MODES = /** @type {const} */ ({
  auto: "auto",
  on: "on",
  off: "off"
});

export const LOCOPI_COMPACTION_FALLBACK_STRATEGIES = /** @type {const} */ ({
  ninetyPercent: "ninety-percent",
  full: "full"
});

export const LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES = /** @type {const} */ ({
  selected: "selected",
  configured: "configured"
});

/**
 * @typedef {object} LocopiConfiguration
 * @property {LocopiProvider} provider
 * @property {string} model
 * @property {string} baseUrl
 * @property {LocopiOpenAIEndpoint} openaiEndpoint
 * @property {LocopiDiscoverySource[]} endpointDiscovery
 * @property {'none' | 'apiKey'} authMode
 * @property {boolean} autoLoadModels
 * @property {number} maxOutputTokens
 * @property {number} maxInputTokens
 * @property {number | undefined} temperature
 * @property {number | undefined} streamIdleTimeoutMs
 * @property {number | undefined} editProgressIntervalMs
 * @property {import("./inline-completions.js").LocopiInlineCompletionConfiguration} inlineCompletions
 * @property {LocopiChatParticipantModelSource} chatParticipantModelSource
 * @property {LocopiCapabilityMode} imageInput
 * @property {LocopiCapabilityMode} toolCalling
 * @property {boolean} toolStrict
 * @property {boolean} useModelDefaultCompactionLimit
 * @property {LocopiCompactionFallbackStrategy} compactionFallbackStrategy
 * @property {LocopiDebugLevel} debugLevel
 * @property {string} chatInstructions
 * @property {LocopiChatInstructionsMode} chatInstructionsMode
 * @property {string} chatInstructionsRegexPattern
 * @property {string} chatInstructionsRegexReplacement
 * @property {string} chatInstructionsRegexFlags
 */

/**
 * @typedef {object} ConfigurationApiLike
 * @property {{ getConfiguration(section?: string): { get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void> } }} workspace
 */

/**
 * @param {ConfigurationApiLike} vscode
 * @returns {LocopiConfiguration}
 */
export function readLocopiConfiguration(vscode) {
  const configuration = vscode.workspace.getConfiguration(LOCOPI_CONFIGURATION_SECTION);
  const provider = normalizeProvider(configuration.get("provider", LOCOPI_PROVIDERS.openaiCompatible));
  const baseUrl = readConfiguredBaseUrl(configuration, provider);
  return {
    provider,
    model: normalizeNonEmptyString(configuration.get("model", "local-model"), "local-model"),
    baseUrl,
    openaiEndpoint: normalizeOpenAIEndpoint(configuration.get("openaiEndpoint", LOCOPI_OPENAI_ENDPOINTS.chatCompletions)),
    endpointDiscovery: normalizeEndpointDiscovery(configuration.get("endpointDiscovery", Object.values(LOCOPI_PROVIDERS))),
    authMode: configuration.get("authMode", "none") === "apiKey" ? "apiKey" : "none",
    autoLoadModels: configuration.get("autoLoadModels", true) !== false,
    maxOutputTokens: normalizeNonNegativeInteger(configuration.get("maxOutputTokens", 0), 0),
    maxInputTokens: normalizeNonNegativeInteger(configuration.get("maxInputTokens", 0), 0),
    temperature: normalizeOptionalNumber(configuration.get("temperature")),
    streamIdleTimeoutMs: normalizeIdleTimeout(configuration.get("streamIdleTimeoutMs", 120_000)),
    editProgressIntervalMs: normalizePositiveMilliseconds(configuration.get("editProgressIntervalMs", DEFAULT_EDIT_PROGRESS_INTERVAL_MS)),
    inlineCompletions: readInlineCompletionConfiguration(configuration),
    chatParticipantModelSource: normalizeChatParticipantModelSource(configuration.get("chatParticipantModelSource", LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES.selected)),
    imageInput: normalizeCapabilityMode(configuration.get("imageInput", LOCOPI_CAPABILITY_MODES.auto)),
    toolCalling: normalizeCapabilityMode(configuration.get("toolCalling", LOCOPI_CAPABILITY_MODES.auto)),
    toolStrict: configuration.get("toolStrict", true) !== false,
    useModelDefaultCompactionLimit: configuration.get("useModelDefaultCompactionLimit", true) !== false,
    compactionFallbackStrategy: normalizeCompactionFallbackStrategy(configuration.get("compactionFallbackStrategy", LOCOPI_COMPACTION_FALLBACK_STRATEGIES.ninetyPercent)),
    debugLevel: normalizeDebugLevel(configuration.get("debugLevel", LOCOPI_DEBUG_LEVELS.off)),
    chatInstructions: normalizeString(configuration.get("chatInstructions", "")),
    chatInstructionsMode: normalizeChatInstructionsMode(configuration.get("chatInstructionsMode", LOCOPI_CHAT_INSTRUCTIONS_MODES.optional)),
    chatInstructionsRegexPattern: normalizeString(configuration.get("chatInstructionsRegexPattern", "")),
    chatInstructionsRegexReplacement: normalizeString(configuration.get("chatInstructionsRegexReplacement", "")),
    chatInstructionsRegexFlags: normalizeString(configuration.get("chatInstructionsRegexFlags", "g")) || "g"
  };
}

/** @param {{ get(key: string, defaultValue?: unknown): unknown }} configuration */
function readInlineCompletionConfiguration(configuration) {
  return {
    enabled: configuration.get("inlineCompletions.enabled", false) === true,
    model: normalizeNonEmptyString(configuration.get("inlineCompletions.model", "auto"), "auto"),
    maxPrefixCharacters: normalizeBoundedInteger(configuration.get("inlineCompletions.maxPrefixCharacters", 6000), 6000, 0, 50_000),
    maxSuffixCharacters: normalizeBoundedInteger(configuration.get("inlineCompletions.maxSuffixCharacters", 2000), 2000, 0, 50_000),
    timeoutMs: normalizePositiveMilliseconds(configuration.get("inlineCompletions.timeoutMs", 10_000))
  };
}

/**
 * @param {{ get(key: string, defaultValue?: unknown): unknown }} configuration
 * @param {LocopiProvider} provider
 */
function readConfiguredBaseUrl(configuration, provider) {
  const configured = normalizeString(configuration.get("baseUrl", "")).trim();
  if (configured) {
    return normalizeBaseUrl(configured, "http://localhost:1234/");
  }

  let legacyProviderKey = "openaiBaseUrl";
  if (provider === LOCOPI_PROVIDERS.ollama) {
    legacyProviderKey = "ollamaBaseUrl";
  } else if (provider === LOCOPI_PROVIDERS.lmstudioRest) {
    legacyProviderKey = "lmstudioRestBaseUrl";
  }
  const legacyProviderUrl = normalizeString(configuration.get(legacyProviderKey, "")).trim();
  if (legacyProviderUrl) {
    return normalizeBaseUrl(legacyProviderUrl, "http://localhost:1234/");
  }

  const legacyOpenAIUrl = normalizeString(configuration.get("openaiBaseUrl", "")).trim();
  return normalizeBaseUrl(legacyOpenAIUrl || "http://localhost:1234/", "http://localhost:1234/");
}

/**
 * @param {unknown} value
 * @returns {LocopiDiscoverySource[]}
 */
function normalizeEndpointDiscovery(value) {
  const selected = Array.isArray(value) ? value : Object.values(LOCOPI_PROVIDERS);
  const allowed = new Set(Object.values(LOCOPI_PROVIDERS));
  const normalized = selected.filter((item) => typeof item === "string" && allowed.has(/** @type {LocopiDiscoverySource} */ (item)));
  return normalized.length > 0 ? [...new Set(normalized)] : Object.values(LOCOPI_PROVIDERS);
}

/**
 * @param {unknown} value
 * @returns {LocopiCapabilityMode}
 */
function normalizeCapabilityMode(value) {
  switch (value) {
    case LOCOPI_CAPABILITY_MODES.on:
    case LOCOPI_CAPABILITY_MODES.off: {
      return value;
    }
    default: {
      return LOCOPI_CAPABILITY_MODES.auto;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {LocopiCompactionFallbackStrategy}
 */
function normalizeCompactionFallbackStrategy(value) {
  return value === LOCOPI_COMPACTION_FALLBACK_STRATEGIES.full
    ? LOCOPI_COMPACTION_FALLBACK_STRATEGIES.full
    : LOCOPI_COMPACTION_FALLBACK_STRATEGIES.ninetyPercent;
}

/**
 * @param {unknown} value
 * @returns {LocopiChatParticipantModelSource}
 */
function normalizeChatParticipantModelSource(value) {
  return value === LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES.configured
    ? LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES.configured
    : LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES.selected;
}

/**
 * @param {string | undefined} sourceInstructions
 * @param {LocopiConfiguration} configuration
 * @returns {string | undefined}
 */
export function resolveChatInstructions(sourceInstructions, configuration) {
  const baseInstructions = typeof sourceInstructions === "string" ? sourceInstructions.trim() : "";
  const configuredInstructions = configuration.chatInstructions.trim();

  if (!baseInstructions && configuration.chatInstructionsMode !== LOCOPI_CHAT_INSTRUCTIONS_MODES.replace) {
    return;
  }
  if (!baseInstructions && configuration.chatInstructionsMode === LOCOPI_CHAT_INSTRUCTIONS_MODES.replace) {
    return configuredInstructions || undefined;
  }

  switch (configuration.chatInstructionsMode) {
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.optional: {
      return;
    }
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.append: {
      return configuredInstructions ? `${baseInstructions}\n\n${configuredInstructions}` : baseInstructions;
    }
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.regex: {
      const pattern = configuration.chatInstructionsRegexPattern.trim();
      if (!pattern) {
        return baseInstructions;
      }
      try {
        const regex = new RegExp(pattern, configuration.chatInstructionsRegexFlags);
        return baseInstructions.replace(regex, configuration.chatInstructionsRegexReplacement);
      } catch {
        return baseInstructions;
      }
    }
    default: {
      return configuredInstructions || undefined;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {LocopiProvider}
 */
export function normalizeProvider(value) {
  return value === LOCOPI_PROVIDERS.lmstudioRest || value === LOCOPI_PROVIDERS.ollama
    ? value
    : LOCOPI_PROVIDERS.openaiCompatible;
}

/**
 * @param {unknown} value
 * @returns {LocopiOpenAIEndpoint}
 */
export function normalizeOpenAIEndpoint(value) {
  return value === LOCOPI_OPENAI_ENDPOINTS.responses
    ? LOCOPI_OPENAI_ENDPOINTS.responses
    : LOCOPI_OPENAI_ENDPOINTS.chatCompletions;
}

/**
 * @param {unknown} value
 * @returns {LocopiDebugLevel}
 */
function normalizeDebugLevel(value) {
  switch (value) {
    case LOCOPI_DEBUG_LEVELS.metadata:
    case LOCOPI_DEBUG_LEVELS.events:
    case LOCOPI_DEBUG_LEVELS.payloads: {
      return value;
    }
    default: {
      return LOCOPI_DEBUG_LEVELS.off;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {LocopiChatInstructionsMode}
 */
function normalizeChatInstructionsMode(value) {
  switch (value) {
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.replace:
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.append:
    case LOCOPI_CHAT_INSTRUCTIONS_MODES.regex: {
      return value;
    }
    default: {
      return LOCOPI_CHAT_INSTRUCTIONS_MODES.optional;
    }
  }
}

/**
 * @param {LocopiConfiguration} configuration
 */
export function locopiProviderBaseUrl(configuration) {
  return configuration.baseUrl;
}

/**
 * @param {unknown} value
 * @param {string} fallback
 */
function normalizeBaseUrl(value, fallback) {
  const text = normalizeNonEmptyString(value, fallback);
  return text.replace(/\/+$/u, "");
}

/**
 * @param {unknown} value
 */
function normalizeString(value) {
  return typeof value === "string" ? value : "";
}

/**
 * @param {unknown} value
 * @param {string} fallback
 */
function normalizeNonEmptyString(value, fallback) {
  const text = normalizeString(value).trim();
  return text || fallback;
}

/**
 * @param {unknown} value
 * @param {number} fallback
 */
function normalizeNonNegativeInteger(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 */
function normalizeBoundedInteger(value, fallback, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * @param {unknown} value
 */
function normalizeOptionalNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * @param {unknown} value
 */
function normalizeIdleTimeout(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 120_000;
  }

  return value <= 0 ? undefined : Math.floor(value);
}

/** @param {unknown} value */
function normalizePositiveMilliseconds(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}
