import { assertOkResponse, joinUrl, localRequestHeaders, readJsonResponse, signalWithIdleTimeout } from "./http.js";
import { localMessageImages, localMessageText } from "./chat-messages.js";
import { decodeJsonLineStream } from "./streams.js";

/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */

/**
 * @param {{ baseUrl: string, apiKey?: string, signal?: AbortSignal }} options
 * @returns {Promise<LocalModelSummary[]>}
 */
export async function listOllamaModels(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/api/tags"), {
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    signal: options.signal
  });
  const body = await readJsonResponse(response);
  const record = isObject(body) ? body : {};
  const models = Array.isArray(record.models) ? record.models : [];
  return models
    .map((model) => ollamaModelSummary(model))
    .filter((model) => model !== undefined);
}

/**
 * @param {{ baseUrl: string, model: string, messages: LocalChatMessage[], apiKey?: string, maxOutputTokens?: number, temperature?: number, signal?: AbortSignal, idleTimeoutMs?: number }} options
 * @returns {AsyncGenerator<string>}
 */
export async function* streamOllamaChat(options) {
  const timeout = signalWithIdleTimeout(options.signal, options.idleTimeoutMs);
  try {
    const response = await fetch(joinUrl(options.baseUrl, "/api/chat"), {
      method: "POST",
      headers: localRequestHeaders({ apiKey: options.apiKey }),
      body: JSON.stringify(ollamaChatBody(options)),
      signal: timeout.signal
    });
    await assertOkResponse(response);

    if (!response.body) {
      return;
    }

    let streamedAnyText = false;
    let finalText = "";
    for await (const event of decodeJsonLineStream(response.body)) {
      timeout.reset();
      const delta = ollamaChatDelta(event);
      if (delta) {
        streamedAnyText = true;
        yield delta;
      }
      if (isObject(event) && event.done === true) {
        finalText = ollamaChatDelta(event);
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
function ollamaChatBody(options) {
  /** @type {Record<string, unknown>} */
  const body = {
    model: options.model,
    messages: options.messages.map((message) => {
      const images = localMessageImages(message);
      return {
        role: message.role,
        content: localMessageText(message),
        ...(images.length > 0 ? { images: images.map((image) => image.data) } : {})
      };
    }),
    stream: true
  };

  /** @type {Record<string, unknown>} */
  const modelOptions = {};
  if (options.maxOutputTokens) {
    modelOptions.num_predict = options.maxOutputTokens;
  }
  if (options.temperature !== undefined) {
    modelOptions.temperature = options.temperature;
  }
  if (Object.keys(modelOptions).length > 0) {
    body.options = modelOptions;
  }

  return body;
}

/** @param {unknown} event */
export function ollamaChatDelta(event) {
  if (!isObject(event)) {
    return "";
  }
  const message = event.message;
  if (!isObject(message)) {
    return "";
  }
  return typeof message.content === "string" ? message.content : "";
}

/**
 * @param {unknown} value
 * @returns {LocalModelSummary | undefined}
 */
function ollamaModelSummary(value) {
  if (!isObject(value)) {
    return;
  }
  const id = typeof value.name === "string" ? value.name : (typeof value.model === "string" ? value.model : undefined);
  if (!id) {
    return;
  }
  const details = isObject(value.details) ? value.details : undefined;
  return {
    id,
    name: id,
    family: details && typeof details.family === "string" ? details.family : undefined
  };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
