import { assertOkResponse, joinUrl, localRequestHeaders, readJsonResponse, signalWithIdleTimeout } from "./http.js";
import { messagesToTranscript, splitSystemMessages } from "./chat-messages.js";
import { decodeSseJsonEvents } from "./streams.js";

/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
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
 * @param {{ baseUrl: string, model: string, apiKey?: string, signal?: AbortSignal }} options
 * @returns {Promise<void>}
 */
export async function loadLmStudioRestModel(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models/load"), {
    method: "POST",
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    body: JSON.stringify({ model: options.model }),
    signal: options.signal
  });
  await assertOkResponse(response);
}

/**
 * @param {{ baseUrl: string, model: string, messages: LocalChatMessage[], apiKey?: string, maxOutputTokens?: number, temperature?: number, signal?: AbortSignal, idleTimeoutMs?: number }} options
 * @returns {AsyncGenerator<string>}
 */
export async function* streamLmStudioRestChat(options) {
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
      return;
    }

    if (!response.headers.get("content-type")?.includes("text/event-stream")) {
      const body = await response.json();
      const text = lmStudioRestOutputText(body);
      if (text) {
        yield text;
      }
      return;
    }

    let streamedAnyText = false;
    let finalText = "";
    for await (const event of decodeSseJsonEvents(response.body)) {
      timeout.reset();
      const delta = lmStudioRestEventDelta(event);
      if (delta) {
        streamedAnyText = true;
        yield delta;
      }
      if (isObject(event) && event.type === "chat.end") {
        finalText = lmStudioRestOutputText(event.result);
      }
    }

    if (!streamedAnyText && finalText) {
      yield finalText;
    }
  } finally {
    timeout.dispose();
  }
}

/**
 * @param {{ model: string, messages: LocalChatMessage[], maxOutputTokens?: number, temperature?: number }} options
 */
function lmStudioRestChatBody(options) {
  const split = splitSystemMessages(options.messages);
  /** @type {Record<string, unknown>} */
  const body = {
    model: options.model,
    input: messagesToTranscript(split.messages),
    stream: true,
    store: false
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

  return body;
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
  return {
    id: key,
    name: displayName,
    family: typeof value.architecture === "string" ? value.architecture : undefined,
    contextWindow: readNumber(value.max_context_length),
    vision: capabilities && typeof capabilities.vision === "boolean" ? capabilities.vision : undefined,
    toolCalling: capabilities && typeof capabilities.trained_for_tool_use === "boolean" ? capabilities.trained_for_tool_use : undefined,
    loaded: Array.isArray(value.loaded_instances) ? value.loaded_instances.length > 0 : undefined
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

/** @param {unknown} body */
function lmStudioRestOutputText(body) {
  if (!isObject(body) || !Array.isArray(body.output)) {
    return "";
  }
  return body.output.map((item) => {
    if (!isObject(item) || item.type !== "message" || typeof item.content !== "string") {
      return "";
    }
    return item.content;
  }).filter(Boolean).join("\n\n");
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value */
function readNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
