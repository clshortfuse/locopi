import { assertOkResponse, joinUrl, localRequestHeaders, readJsonResponse, signalWithIdleTimeout } from "./http.js";
import { localMessageImages, localMessageText, messagesToTranscript, splitSystemMessages } from "./chat-messages.js";
import { decodeSseJsonEvents } from "./streams.js";

/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalChatResponsePart} LocalChatResponsePart */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */

/**
 * @param {{ baseUrl: string, apiKey?: string, signal?: AbortSignal }} options
 * @returns {Promise<LocalModelSummary[]>}
 */
export async function listLmStudioRestModels(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models"), {
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    signal: options.signal
  });
  const body = await readJsonResponse(response);
  const record = isObject(body) ? body : {};
  const models = Array.isArray(record.models) ? record.models : [];
  return models
    .map((model) => lmStudioRestModelSummary(model))
    .filter((model) => model !== undefined);
}

/**
 * @param {{ baseUrl: string, model: string, contextLength?: number, evalBatchSize?: number, flashAttention?: boolean, numExperts?: number, offloadKvCacheToGpu?: boolean, echoLoadConfig?: boolean, apiKey?: string, signal?: AbortSignal }} options
 */
export async function loadLmStudioRestModel(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models/load"), {
    method: "POST",
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    body: JSON.stringify(lmStudioRestLoadBody(options)),
    signal: options.signal
  });
  return await readJsonResponse(response);
}

/**
 * @param {{ baseUrl: string, instanceId: string, apiKey?: string, signal?: AbortSignal }} options
 */
export async function unloadLmStudioRestModel(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models/unload"), {
    method: "POST",
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    body: JSON.stringify({ instance_id: options.instanceId }),
    signal: options.signal
  });
  return await readJsonResponse(response);
}

/**
 * @param {{ baseUrl: string, model: string, quantization?: string, apiKey?: string, signal?: AbortSignal }} options
 */
export async function downloadLmStudioRestModel(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models/download"), {
    method: "POST",
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    body: JSON.stringify({ model: options.model, ...(options.quantization ? { quantization: options.quantization } : {}) }),
    signal: options.signal
  });
  return await readJsonResponse(response);
}

/**
 * @param {{ baseUrl: string, jobId: string, apiKey?: string, signal?: AbortSignal }} options
 */
export async function getLmStudioRestModelDownloadStatus(options) {
  const response = await fetch(joinUrl(options.baseUrl, `/models/download/status/${encodeURIComponent(options.jobId)}`), {
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    signal: options.signal
  });
  return await readJsonResponse(response);
}

/**
 * @param {{ baseUrl: string, model: string, messages: LocalChatMessage[], apiKey?: string, maxOutputTokens?: number, temperature?: number, reasoningMode?: import("../vscode/configuration.js").LocopiReasoningMode, contextLength?: number, store?: boolean, previousResponseId?: string, integrations?: (string | Record<string, unknown>)[], signal?: AbortSignal, idleTimeoutMs?: number }} options
 * @returns {AsyncGenerator<import("./openai-compatible.js").LocalChatResponsePart>}
 */
export async function* streamLmStudioRestChatParts(options) {
  const timeout = signalWithIdleTimeout(options.signal, options.idleTimeoutMs);
  try {
    const response = await fetch(joinUrl(options.baseUrl, "/chat"), {
      method: "POST",
      headers: localRequestHeaders({ apiKey: options.apiKey, accept: "text/event-stream" }),
      body: JSON.stringify(lmStudioRestChatBody(options)),
      signal: timeout.signal
    });
    await assertOkResponse(response);

    if (!response.body) {
      throw new TypeError("LM Studio REST chat response did not include a response body.");
    }

    if (!response.headers.get("content-type")?.includes("text/event-stream")) {
      yield* lmStudioRestFinalParts(await response.json());
      return;
    }

    let streamedText = false;
    let streamedReasoning = false;
    for await (const event of decodeSseJsonEvents(response.body, { onActivity: timeout.reset })) {
      timeout.reset();
      const record = asRecord(event);
      const type = typeof record?.type === "string" ? record.type : "";
      if (type === "message.delta" && typeof record?.content === "string") {
        streamedText = true;
        yield { type: "text", text: record.content };
        continue;
      }
      if (type === "reasoning.delta" && typeof record?.content === "string") {
        streamedReasoning = true;
        yield { type: "reasoning", text: record.content };
        continue;
      }
      if (type === "error") {
        throw lmStudioRestStreamError(record);
      }
      if (type === "chat.end") {
        yield* lmStudioRestFinalParts(record?.result, { streamedText, streamedReasoning });
        continue;
      }
      const progress = lmStudioRestProgressMessage(record);
      if (progress) {
        yield { type: "progress", message: progress };
      }
    }
  } finally {
    timeout.dispose();
  }
}

/**
 * @param {{ model: string, messages: LocalChatMessage[], maxOutputTokens?: number, temperature?: number, reasoningMode?: import("../vscode/configuration.js").LocopiReasoningMode, contextLength?: number, store?: boolean, previousResponseId?: string, integrations?: (string | Record<string, unknown>)[] }} options
 */
function lmStudioRestChatBody(options) {
  const split = splitSystemMessages(options.messages);
  /** @type {Record<string, unknown>} */
  const body = {
    model: options.model,
    input: lmStudioRestChatInput(split.messages, options.previousResponseId),
    stream: true,
    store: options.store !== false
  };

  if (split.system) {
    body.system_prompt = split.system;
  }
  if (options.maxOutputTokens) {
    body.max_output_tokens = options.maxOutputTokens;
  }
  if (options.temperature !== undefined) {
    body.temperature = options.temperature;
  }
  if (options.reasoningMode && options.reasoningMode !== "auto") {
    body.reasoning = options.reasoningMode;
  }
  if (options.contextLength) {
    body.context_length = options.contextLength;
  }
  if (options.previousResponseId) {
    body.previous_response_id = options.previousResponseId;
  }
  if (options.integrations?.length) {
    body.integrations = options.integrations;
  }

  return body;
}

/**
 * @param {LocalChatMessage[]} messages
 * @param {string | undefined} previousResponseId
 */
function lmStudioRestChatInput(messages, previousResponseId) {
  let latestUserMessage;
  if (previousResponseId) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "user") {
        latestUserMessage = messages[index];
        break;
      }
    }
  }
  const cleanMessages = latestUserMessage ? [latestUserMessage] : messages;
  const transcript = previousResponseId
    ? cleanMessages.map((message) => localMessageText(message)).filter(Boolean).join("\n\n")
    : messagesToTranscript(cleanMessages);
  const images = cleanMessages.flatMap((message) => localMessageImages(message));
  if (images.length === 0) {
    return transcript;
  }
  return [
    ...(transcript ? [{ type: "message", content: transcript }] : []),
    ...images.map((image) => ({ type: "image", data_url: `data:${image.mimeType};base64,${image.data}` }))
  ];
}

/**
 * @param {{ model: string, contextLength?: number, evalBatchSize?: number, flashAttention?: boolean, numExperts?: number, offloadKvCacheToGpu?: boolean, echoLoadConfig?: boolean }} options
 */
function lmStudioRestLoadBody(options) {
  return {
    model: options.model,
    ...(options.contextLength ? { context_length: options.contextLength } : {}),
    ...(options.evalBatchSize ? { eval_batch_size: options.evalBatchSize } : {}),
    ...(options.flashAttention === undefined ? {} : { flash_attention: options.flashAttention }),
    ...(options.numExperts ? { num_experts: options.numExperts } : {}),
    ...(options.offloadKvCacheToGpu === undefined ? {} : { offload_kv_cache_to_gpu: options.offloadKvCacheToGpu }),
    ...(options.echoLoadConfig ? { echo_load_config: true } : {})
  };
}

/**
 * @param {unknown} value
 * @returns {LocalModelSummary | undefined}
 */
function lmStudioRestModelSummary(value) {
  if (!isObject(value)) {
    return;
  }
  if (value.type !== "llm") {
    return;
  }
  const key = typeof value.key === "string" ? value.key : undefined;
  if (!key) {
    return;
  }
  const displayName = typeof value.display_name === "string" ? value.display_name : key;
  const capabilities = isObject(value.capabilities) ? value.capabilities : undefined;
  const loadedInstances = Array.isArray(value.loaded_instances) ? value.loaded_instances : [];
  const firstInstance = asRecord(loadedInstances[0]);
  const loadConfig = asRecord(firstInstance?.config);
  const quantization = asRecord(value.quantization);
  return {
    id: key,
    name: displayName,
    kind: value.type,
    family: typeof value.architecture === "string" ? value.architecture : undefined,
    detail: [typeof value.params_string === "string" ? value.params_string : "", typeof quantization?.name === "string" ? quantization.name : ""].filter(Boolean).join(" · ") || undefined,
    contextWindow: readNumber(loadConfig?.context_length) ?? readNumber(value.max_context_length),
    vision: capabilities && typeof capabilities.vision === "boolean" ? capabilities.vision : undefined,
    toolCalling: capabilities && typeof capabilities.trained_for_tool_use === "boolean" ? capabilities.trained_for_tool_use : undefined,
    loaded: loadedInstances.length > 0,
    instanceId: typeof firstInstance?.id === "string" ? firstInstance.id : undefined
  };
}

/** @param {unknown} event */
export function lmStudioRestEventDelta(event) {
  if (!isObject(event)) {
    return "";
  }
  if (event.type === "message.delta" && typeof event.content === "string") {
    return event.content;
  }
  return "";
}

/**
 * @param {unknown} body
 * @param {{ streamedText?: boolean, streamedReasoning?: boolean }} [state]
 */
function* lmStudioRestFinalParts(body, state = {}) {
  const record = asRecord(body);
  if (!record) {
    return;
  }
  const output = Array.isArray(record.output) ? record.output : [];
  if (!state.streamedReasoning) {
    const reasoning = output.flatMap((item) => {
      const record = asRecord(item);
      return record?.type === "reasoning" && typeof record.content === "string" ? [record.content] : [];
    }).join("\n\n");
    if (reasoning) {
      yield /** @type {LocalChatResponsePart} */ ({ type: "reasoning", text: reasoning });
    }
  }
  if (!state.streamedText) {
    const text = output.flatMap((item) => {
      const record = asRecord(item);
      return record?.type === "message" && typeof record.content === "string" ? [record.content] : [];
    }).join("\n\n");
    if (text) {
      yield /** @type {LocalChatResponsePart} */ ({ type: "text", text });
    }
  }
  const usage = lmStudioRestUsage(record.stats);
  if (usage) {
    yield /** @type {LocalChatResponsePart} */ ({ type: "usage", usage });
  }
  if (typeof record.response_id === "string") {
    yield /** @type {LocalChatResponsePart} */ ({ type: "metadata", responseId: record.response_id });
  }
}

/** @param {unknown} value */
function lmStudioRestUsage(value) {
  const stats = asRecord(value);
  if (!stats) {
    return;
  }
  const inputTokens = readNumber(stats.input_tokens);
  const outputTokens = readNumber(stats.total_output_tokens);
  const reasoningTokens = readNumber(stats.reasoning_output_tokens);
  if (inputTokens === undefined && outputTokens === undefined) {
    return;
  }
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    totalTokens: inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined,
    cachedTokens: undefined,
    cacheStatus: /** @type {const} */ ("unknown"),
    cacheHitRatio: undefined,
    usageKeys: Object.keys(stats),
    cacheFields: []
  };
}

/** @param {Record<string, unknown> | undefined} event */
function lmStudioRestProgressMessage(event) {
  if (!event || typeof event.type !== "string") {
    return;
  }
  const percent = typeof event.progress === "number" ? ` ${Math.round(event.progress * 100)}%` : "";
  switch (event.type) {
    case "model_load.start": { return "Loading LM Studio model…"; }
    case "model_load.progress": { return `Loading LM Studio model…${percent}`; }
    case "model_load.end": { return "LM Studio model loaded."; }
    case "prompt_processing.start": { return "Processing prompt…"; }
    case "prompt_processing.progress": { return `Processing prompt…${percent}`; }
    case "prompt_processing.end": { return "Prompt processed."; }
    case "tool_call.start": { return `LM Studio is running ${typeof event.tool === "string" ? event.tool : "an MCP tool"}.`; }
    case "tool_call.success": { return `LM Studio completed ${typeof event.tool === "string" ? event.tool : "an MCP tool"}.`; }
    case "tool_call.failure": { return `LM Studio MCP tool failed${typeof event.reason === "string" ? `: ${event.reason}` : "."}`; }
  }
}

/** @param {Record<string, unknown> | undefined} event */
function lmStudioRestStreamError(event) {
  const error = asRecord(event?.error);
  const message = typeof error?.message === "string" ? error.message : "Unknown native chat error.";
  return new Error(`LM Studio native chat failed: ${message}`);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown> | undefined}
 */
function asRecord(value) {
  return isObject(value) ? value : undefined;
}

/** @param {unknown} value */
function readNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
