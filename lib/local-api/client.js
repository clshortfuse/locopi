import { LOCOPI_INFERENCE_PROTOCOLS, LOCOPI_PROVIDERS } from "../vscode/configuration.js";
import { listLmStudioRestModels, loadLmStudioRestModel, streamLmStudioRestChatParts } from "./lmstudio-rest.js";
import { listOllamaModels, streamOllamaChat } from "./ollama.js";
import { listOpenAICompatibleModels, repairRawLocalToolCallTextParts, streamOpenAICompatibleChatParts } from "./openai-compatible.js";

const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;

/** @typedef {import("../vscode/runtime.js").LocopiRuntime} LocopiRuntime */
/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */
/** @typedef {import("./openai-compatible.js").LocalChatResponsePart} LocalChatResponsePart */
/** @typedef {import("./openai-compatible.js").LocalChatTool} LocalChatTool */
/** @typedef {import("./openai-compatible.js").RawLocalToolCallViolation} RawLocalToolCallViolation */

/**
 * @param {LocopiRuntime} runtime
 * @param {AbortSignal | undefined} [signal]
 * @returns {Promise<LocalModelSummary[]>}
 */
export async function listLocalModels(runtime, signal) {
  const configuration = runtime.configuration;

  /** @type {LocalModelSummary[]} */
  let models = [];

  if (configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.openaiCompatible) || configuration.provider === LOCOPI_PROVIDERS.unslothStudio) {
    for (const baseUrl of openAICompatibleDiscoveryBaseUrls(configuration)) {
      try {
        const discovered = await listOpenAICompatibleModels({ baseUrl, apiKey: runtime.apiKey, signal });
        if (discovered.length === 0) {
          continue;
        }
        models = mergeLocalModelMetadata(models, discovered);
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        // Try the next OpenAI-compatible candidate.
      }
    }
  }

  if (configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.lmstudioRest)) {
    for (const baseUrl of lmStudioRestDiscoveryBaseUrls(configuration)) {
      try {
        const discovered = await listLmStudioRestModels({ baseUrl, apiKey: runtime.apiKey, signal });
        if (discovered.length === 0) {
          continue;
        }
        models = mergeLocalModelMetadata(models, discovered);
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        // Try the next LM Studio candidate.
      }
    }
  }

  if (configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.ollama)) {
    for (const baseUrl of ollamaDiscoveryBaseUrls(configuration)) {
      try {
        const discovered = await listOllamaModels({ baseUrl, apiKey: runtime.apiKey, signal });
        if (discovered.length === 0) {
          continue;
        }
        models = mergeLocalModelMetadata(models, discovered);
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        // Try the next Ollama candidate.
      }
    }
  }

  return models;
}

/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string | undefined} [modelId]
 * @param {AbortSignal | undefined} [signal]
 * @returns {AsyncGenerator<string>}
 */
export async function* streamLocalChat(runtime, messages, modelId, signal) {
  const configuration = runtime.configuration;
  const model = modelId || configuration.model;

  if (configuration.provider === LOCOPI_PROVIDERS.lmstudioRest) {
    yield* streamProviderChat(runtime, messages, model, signal);
    return;
  }

  if (configuration.provider === LOCOPI_PROVIDERS.ollama) {
    yield* streamOllamaChat({
      baseUrl: configuredBaseUrl(configuration),
      model,
      messages,
      apiKey: runtime.apiKey,
      maxOutputTokens: effectiveMaxOutputTokens(configuration),
      temperature: configuration.temperature,
      signal,
      idleTimeoutMs: configuration.streamIdleTimeoutMs
    });
    return;
  }

  yield* streamProviderChat(runtime, messages, model, signal);
}

/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string} model
 * @param {AbortSignal | undefined} [signal]
 */
async function* streamProviderChat(runtime, messages, model, signal) {
  let reasoningOpen = false;
  for await (const part of streamProviderChatParts(runtime, messages, model, { signal })) {
    if (part.type === "reasoning") {
      if (!reasoningOpen) {
        yield "<details open><summary>Thinking</summary>\n\n";
        reasoningOpen = true;
      }
      yield part.text;
      continue;
    }
    if (part.type === "text") {
      if (reasoningOpen) {
        yield "\n\n</details>\n\n";
        reasoningOpen = false;
      }
      yield part.text;
    }
  }
  if (reasoningOpen) {
    yield "\n\n</details>";
  }
}

/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string | undefined} [modelId]
 * @param {{ signal?: AbortSignal, tools?: LocalChatTool[], toolMode?: "auto" | "required", maxOutputTokens?: number, temperature?: number, reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, 'auto'>, previousResponseId?: string, store?: boolean, onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void }} [options]
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
export async function* streamLocalChatParts(runtime, messages, modelId, options = {}) {
  const configuration = runtime.configuration;
  const model = modelId || configuration.model;

  if (configuration.provider !== LOCOPI_PROVIDERS.ollama) {
    yield* streamProviderChatParts(runtime, messages, model, options);
    return;
  }

  yield* repairRawLocalToolCallTextParts(textPartsFromStream(streamLocalChat(runtime, messages, model, options.signal)), options.tools, { onRawToolCallViolation: options.onRawToolCallViolation });
}

/**
 * @param {AsyncIterable<string>} stream
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
async function* textPartsFromStream(stream) {
  for await (const text of stream) {
    yield { type: "text", text };
  }
}

/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string} model
 * @param {{ signal?: AbortSignal, tools?: LocalChatTool[], toolMode?: "auto" | "required", maxOutputTokens?: number, temperature?: number, reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, 'auto'>, previousResponseId?: string, store?: boolean, onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void }} [options]
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
async function* streamProviderChatParts(runtime, messages, model, options = {}) {
  const configuration = runtime.configuration;
  const protocols = inferenceProtocolOrder(configuration, (options.tools?.length ?? 0) > 0);
  let openAIBaseUrl;
  let openAIInitialized = false;

  for (const [index, protocol] of protocols.entries()) {
    let emitted = false;
    try {
      let parts;
      if (protocol === LOCOPI_INFERENCE_PROTOCOLS.lmstudioRest) {
        parts = streamNativeLmStudioChatParts(runtime, messages, model, options);
      } else {
        if (!openAIInitialized) {
          await assertLmStudioModelLoaded(runtime, model, options.signal);
          openAIInitialized = true;
        }
        openAIBaseUrl ||= await resolveOpenAICompatibleBaseUrl(runtime, options.signal);
        parts = streamOpenAIProviderChatParts(runtime, openAIBaseUrl, messages, model, /** @type {import("../vscode/configuration.js").LocopiOpenAIEndpoint} */ (protocol), options);
      }
      for await (const part of parts) {
        emitted = true;
        yield part;
      }
      return;
    } catch (error) {
      if (options.signal?.aborted) {
        throw error;
      }
      if (emitted || index === protocols.length - 1 || !isInferenceProtocolSignatureError(error)) {
        throw error;
      }
    }
  }
}

/**
 * @param {LocopiRuntime} runtime
 * @param {string} baseUrl
 * @param {LocalChatMessage[]} messages
 * @param {string} model
 * @param {import("../vscode/configuration.js").LocopiOpenAIEndpoint} endpoint
 * @param {{ signal?: AbortSignal, tools?: LocalChatTool[], toolMode?: "auto" | "required", maxOutputTokens?: number, temperature?: number, reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, 'auto'>, onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void }} options
 */
async function* streamOpenAIProviderChatParts(runtime, baseUrl, messages, model, endpoint, options) {
  const configuration = runtime.configuration;
  yield* streamOpenAICompatibleChatParts({
    baseUrl,
    endpoint,
    model,
    messages,
    apiKey: runtime.apiKey,
    maxOutputTokens: options.maxOutputTokens ?? effectiveMaxOutputTokens(configuration),
    temperature: options.temperature ?? configuration.temperature,
    signal: options.signal,
    idleTimeoutMs: configuration.streamIdleTimeoutMs,
    tools: options.tools,
    toolMode: options.toolMode,
    enableThinking: configuration.provider === LOCOPI_PROVIDERS.unslothStudio && configuration.reasoningMode !== "auto" ? configuration.reasoningMode === "on" : undefined,
    reasoningEffort: options.reasoningEffort,
    serverTools: configuration.provider === LOCOPI_PROVIDERS.unslothStudio ? configuration.unslothServerTools : undefined,
    serverToolSessionId: configuration.provider === LOCOPI_PROVIDERS.unslothStudio ? configuration.unslothSessionId : undefined,
    onRawToolCallViolation: options.onRawToolCallViolation
  });
}

/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string} model
 * @param {{ signal?: AbortSignal, tools?: LocalChatTool[], maxOutputTokens?: number, temperature?: number, previousResponseId?: string, store?: boolean }} options
 */
async function* streamNativeLmStudioChatParts(runtime, messages, model, options) {
  if (options.tools?.length) {
    throw new Error("LM Studio native /api/v1/chat cannot accept VS Code custom tools. Use auto, responses, or chat-completions inference instead.");
  }
  if (!runtime.configuration.autoLoadModels) {
    await assertLmStudioModelLoaded(runtime, model, options.signal);
  }
  const baseUrl = await resolveLmStudioRestBaseUrl(runtime, options.signal);
  yield* streamLmStudioRestChatParts({
    baseUrl,
    model,
    messages,
    apiKey: runtime.apiKey,
    maxOutputTokens: options.maxOutputTokens ?? effectiveMaxOutputTokens(runtime.configuration),
    temperature: options.temperature ?? runtime.configuration.temperature,
    reasoningMode: runtime.configuration.reasoningMode,
    store: options.store,
    previousResponseId: options.previousResponseId,
    integrations: runtime.configuration.lmstudioMcpPlugins,
    signal: options.signal,
    idleTimeoutMs: runtime.configuration.streamIdleTimeoutMs
  });
}

/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 * @param {boolean} hasTools
 * @returns {import("../vscode/configuration.js").LocopiInferenceProtocol[]}
 */
export function inferenceProtocolOrder(configuration, hasTools = false) {
  if (configuration.inferenceProtocol !== LOCOPI_INFERENCE_PROTOCOLS.auto) {
    if (configuration.inferenceProtocol === LOCOPI_INFERENCE_PROTOCOLS.lmstudioRest && configuration.provider !== LOCOPI_PROVIDERS.lmstudioRest) {
      throw new Error("LM Studio native inference requires the lmstudio-rest provider.");
    }
    return [configuration.inferenceProtocol];
  }
  if (configuration.provider === LOCOPI_PROVIDERS.lmstudioRest) {
    return hasTools
      ? [LOCOPI_INFERENCE_PROTOCOLS.responses, LOCOPI_INFERENCE_PROTOCOLS.chatCompletions]
      : [LOCOPI_INFERENCE_PROTOCOLS.responses, LOCOPI_INFERENCE_PROTOCOLS.chatCompletions, LOCOPI_INFERENCE_PROTOCOLS.lmstudioRest];
  }
  if (configuration.provider === LOCOPI_PROVIDERS.unslothStudio) {
    return [LOCOPI_INFERENCE_PROTOCOLS.responses, LOCOPI_INFERENCE_PROTOCOLS.chatCompletions];
  }
  return openAIEndpointDiscoveryOrder(configuration.openaiEndpoint);
}

/**
 * Use the same safe default Locopi advertises to VS Code as the backend cap.
 * Without this, some OpenAI-compatible local servers can continue generating
 * hidden or empty output until their own very large limit is reached.
 *
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
function effectiveMaxOutputTokens(configuration) {
  return configuration.maxOutputTokens > 0 ? configuration.maxOutputTokens : DEFAULT_MAX_OUTPUT_TOKENS;
}

/**
 * @param {LocopiRuntime} runtime
 * @param {AbortSignal | undefined} [signal]
 */
async function resolveOpenAICompatibleBaseUrl(runtime, signal) {
  if (runtime.configuration.provider !== LOCOPI_PROVIDERS.lmstudioRest && runtime.configuration.provider !== LOCOPI_PROVIDERS.unslothStudio && !runtime.configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.openaiCompatible)) {
    return configuredBaseUrl(runtime.configuration);
  }

  let firstValidBaseUrl = "";
  for (const baseUrl of openAICompatibleDiscoveryBaseUrls(runtime.configuration)) {
    try {
      const models = await listOpenAICompatibleModels({ baseUrl, apiKey: runtime.apiKey, signal });
      firstValidBaseUrl ||= baseUrl;
      if (models.length > 0) {
        return baseUrl;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // Try the next OpenAI-compatible candidate.
    }
  }
  return firstValidBaseUrl || configuredBaseUrl(runtime.configuration);
}

/**
 * @param {LocopiRuntime} runtime
 * @param {AbortSignal | undefined} [signal]
 */
export async function resolveLmStudioRestBaseUrl(runtime, signal) {
  let firstValidBaseUrl = "";
  for (const baseUrl of lmStudioRestDiscoveryBaseUrls(runtime.configuration)) {
    try {
      const models = await listLmStudioRestModels({ baseUrl, apiKey: runtime.apiKey, signal });
      firstValidBaseUrl ||= baseUrl;
      if (models.length > 0) {
        return baseUrl;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // Try the next LM Studio candidate.
    }
  }
  return firstValidBaseUrl || configuredBaseUrl(runtime.configuration);
}

/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function openAICompatibleDiscoveryBaseUrls(configuration) {
  const baseUrl = configuredBaseUrl(configuration);
  return uniqueUrls([
    baseUrl,
    joinPathToBaseUrl(baseUrl, "/v1")
  ]);
}

/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function lmStudioRestDiscoveryBaseUrls(configuration) {
  const baseUrl = configuredBaseUrl(configuration);
  if (isOpenAICompatibleEndpointBaseUrl(baseUrl)) {
    return configuration.provider === LOCOPI_PROVIDERS.lmstudioRest ? uniqueUrls([baseUrl]) : [];
  }
  return lmStudioRestBaseUrlCandidates(baseUrl);
}

/** @param {string} baseUrl */
function lmStudioRestBaseUrlCandidates(baseUrl) {
  return uniqueUrls([
    baseUrl,
    joinPathToBaseUrl(baseUrl, "/api/v1")
  ]);
}

/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function ollamaDiscoveryBaseUrls(configuration) {
  const baseUrl = configuredBaseUrl(configuration);
  if (configuration.provider === LOCOPI_PROVIDERS.ollama) {
    return uniqueUrls([baseUrl]);
  }
  return isOpenAICompatibleEndpointBaseUrl(baseUrl) ? [] : uniqueUrls([baseUrl]);
}

/** @param {import("../vscode/configuration.js").LocopiConfiguration} configuration */
function configuredBaseUrl(configuration) {
  return configuration.baseUrl;
}

/**
 * @param {string} baseUrl
 * @param {string} path
 */
function joinPathToBaseUrl(baseUrl, path) {
  try {
    const url = new URL(baseUrl);
    url.pathname = `${url.pathname.replace(/\/(?:v1|api\/v1)\/?$/u, "").replace(/\/+$/u, "")}${path}`;
    url.search = "";
    url.hash = "";
    return url.href.replace(/\/+$/u, "");
  } catch {
    return baseUrl;
  }
}

/** @param {string} baseUrl */
function isOpenAICompatibleEndpointBaseUrl(baseUrl) {
  try {
    return /(?:^|\/)v1\/?$/u.test(new URL(baseUrl).pathname);
  } catch {
    return /(?:^|\/)v1\/?$/u.test(baseUrl);
  }
}

/** @param {string[]} urls */
function uniqueUrls(urls) {
  return [...new Set(urls.filter((url) => typeof url === "string").map((url) => url.replace(/\/+$/u, "")).filter(Boolean))];
}

/**
 * @param {import("../vscode/configuration.js").LocopiOpenAIEndpoint} preferred
 * @returns {import("../vscode/configuration.js").LocopiOpenAIEndpoint[]}
 */
function openAIEndpointDiscoveryOrder(preferred) {
  return preferred === "responses" ? ["responses", "chat-completions"] : ["chat-completions", "responses"];
}

/** @param {unknown} error */
function isInferenceProtocolSignatureError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /unexpected endpoint|unsupported endpoint|unknown endpoint|not found|cannot post|HTTP 404|\/responses|\/chat\/completions|\/api\/v1\/chat/iu.test(message);
}

class LocalModelUnavailableError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "LocalModelUnavailableError";
  }
}

/**
 * LM Studio exposes all downloaded models through its OpenAI-compatible model
 * list, but chat can stall when the selected model is not currently loaded.
 * If native metadata is available on the same configured server, fail fast with
 * an actionable error instead of waiting for the stream idle timeout.
 *
 * @param {LocopiRuntime} runtime
 * @param {string} model
 * @param {AbortSignal | undefined} [signal]
 */
async function assertLmStudioModelLoaded(runtime, model, signal) {
  const configuration = runtime.configuration;
  if (configuration.provider !== LOCOPI_PROVIDERS.lmstudioRest && !configuration.endpointDiscovery.includes(LOCOPI_PROVIDERS.lmstudioRest)) {
    return;
  }

  for (const baseUrl of lmStudioRestDiscoveryBaseUrls(configuration)) {
    /** @type {LocalModelSummary[]} */
    let models;
    try {
      models = await listLmStudioRestModels({ baseUrl, apiKey: runtime.apiKey, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      // This is not an LM Studio native server/candidate, so keep trying.
      continue;
    }

    if (models.length === 0) {
      continue;
    }
    const selected = models.find((candidate) => candidate.id === model || candidate.name === model);
    if (!selected || selected.loaded !== false) {
      return;
    }
    if (!configuration.autoLoadModels) {
      throw new LocalModelUnavailableError(lmStudioModelNotLoadedMessage(selected, models));
    }
    try {
      await loadLmStudioRestModel({ baseUrl, model: selected.id, apiKey: runtime.apiKey, signal });
      return;
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new LocalModelUnavailableError(lmStudioModelAutoLoadFailedMessage(selected, error));
    }
  }
}

/**
 * @param {LocalModelSummary} selected
 * @param {LocalModelSummary[]} models
 */
function lmStudioModelNotLoadedMessage(selected, models) {
  const modelName = selected.name || selected.id;
  const loadedModels = models.filter((model) => model.loaded === true).map((model) => model.name || model.id);
  if (loadedModels.length === 0) {
    return `No LM Studio model is loaded. Load "${modelName}" in LM Studio, enable locopi.autoLoadModels, or choose and load a model before retrying.`;
  }
  return `LM Studio model "${modelName}" is not loaded. Load it in LM Studio before retrying, enable locopi.autoLoadModels, or choose a loaded model: ${loadedModels.join(", ")}.`;
}

/**
 * @param {LocalModelSummary} selected
 * @param {unknown} error
 */
function lmStudioModelAutoLoadFailedMessage(selected, error) {
  const modelName = selected.name || selected.id;
  const detail = error instanceof Error ? error.message : String(error ?? "unknown error");
  return `LM Studio model "${modelName}" is not loaded, and Locopi could not auto-load it. ${detail}`;
}

/**
 * @param {LocalModelSummary[]} primary
 * @param {LocalModelSummary[]} metadata
 * @returns {LocalModelSummary[]}
 */
function mergeLocalModelMetadata(primary, metadata) {
  if (primary.length === 0) {
    return metadata;
  }

  const metadataById = new Map(metadata.flatMap((model) => model.id ? [[model.id, model]] : []));
  return primary.map((model) => {
    const extra = metadataById.get(model.id) ?? metadata.find((candidate) => candidate.name === model.id || candidate.id === model.name);
    if (!extra) {
      return model;
    }

    return {
      ...model,
      name: model.name || extra.name,
      family: model.family ?? extra.family,
      contextWindow: model.contextWindow ?? extra.contextWindow,
      vision: model.vision ?? extra.vision,
      toolCalling: model.toolCalling ?? extra.toolCalling,
      loaded: model.loaded ?? extra.loaded
    };
  });
}
