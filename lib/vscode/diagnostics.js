import { createHash } from "node:crypto";

import { localMessageImages, localMessageText } from "../local-api/chat-messages.js";

export const LOCOPI_OUTPUT_CHANNEL_NAME = "Locopi";
const LOCOPI_DEBUG_PAYLOAD_CHUNK_CHARS = 12_000;
const LOCOPI_DEBUG_PAYLOAD_MAX_CHARS = 24_000;

/**
 * @typedef {object} LocopiLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} debug
 * @property {(message: string, error?: Error | string | object | null | undefined) => void} error
 * @property {() => void} show
 * @property {() => void} dispose
 */

/** @type {LocopiLogger} */
export const noopLocopiLogger = Object.freeze({
  info() {},
  debug() {},
  error() {},
  show() {},
  dispose() {}
});

/**
 * @param {{ window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} vscode
 * @returns {LocopiLogger}
 */
export function createLocopiLogger(vscode) {
  const channel = vscode.window.createOutputChannel(LOCOPI_OUTPUT_CHANNEL_NAME);
  return {
    info(message) {
      channel.appendLine(formatLogLine("info", message));
    },
    debug(message) {
      channel.appendLine(formatLogLine("debug", message));
    },
    error(message, error) {
      channel.appendLine(formatLogLine("error", message));
      if (error) {
        channel.appendLine(redactLocopiLogText(formatErrorForLog(error)));
      }
    },
    show() {
      channel.show?.();
    },
    dispose() {
      channel.dispose();
    }
  };
}

/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @param {{ source: "chat" | "language-model", provider: string, model: string, baseUrl: string, endpoint?: string, instructionsMode: string, sourceInstructions?: string | undefined, resolvedInstructions?: string | undefined, offeredTools?: number, localTools?: number, toolMode?: string, toolNames?: readonly string[] }} context
 */
export function logLocopiRequestDiagnostics(logger, debugLevel, messages, context) {
  if (debugLevel === "off") {
    return;
  }

  const systemText = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
  const userMessages = messages.filter((message) => message.role === "user").length;
  const assistantMessages = messages.filter((message) => message.role === "assistant").length;
  const requestKind = inferLocopiRequestKind(messages);
  const imageSummary = locopiImageDiagnostics(messages);
  logger.debug([
    "Locopi request prepared.",
    `source=${context.source}`,
    `provider=${formatLogScalar(context.provider)}`,
    `model=${formatLogScalar(context.model)}`,
    `baseUrl=${formatLogScalar(context.baseUrl)}`,
    ...(context.endpoint ? [`endpoint=${formatLogScalar(context.endpoint)}`] : []),
    `instructionsMode=${formatLogScalar(context.instructionsMode)}`,
    `requestKind=${requestKind}`,
    `messages=${messages.length}`,
    `userMessages=${userMessages}`,
    `assistantMessages=${assistantMessages}`,
    `imageMessages=${imageSummary.imageMessages}`,
    `images=${imageSummary.images}`,
    `imageBytes=${imageSummary.imageBytes}`,
    ...(imageSummary.images > 0 ? [`imageDigests=${formatLogScalar(imageSummary.imageDigests.join(","))}`] : []),
    ...(typeof context.offeredTools === "number" ? [`offeredTools=${context.offeredTools}`] : []),
    ...(typeof context.localTools === "number" ? [`localTools=${context.localTools}`] : []),
    ...(context.toolMode ? [`toolMode=${formatLogScalar(context.toolMode)}`] : []),
    ...(context.toolNames ? [`toolNames=${formatLogScalar(formatToolNames(context.toolNames))}`] : []),
    `systemChars=${systemText.length}`,
    `systemDigest=${diagnosticStringDigest(systemText)}`,
    `sourceInstructionsChars=${context.sourceInstructions?.length ?? 0}`,
    `sourceInstructionsDigest=${diagnosticStringDigest(context.sourceInstructions ?? "")}`,
    `resolvedInstructionsChars=${context.resolvedInstructions?.length ?? 0}`,
    `resolvedInstructionsDigest=${diagnosticStringDigest(context.resolvedInstructions ?? "")}`
  ].join(" "));

  if (imageSummary.images === 0 && mentionsLikelyImageAttachment(messages)) {
    logger.info("Locopi request mentions an image-like attachment, but no image payload parts were received or hydrated.");
  }

  if (debugLevel === "payloads") {
    logDebugJsonPayload(logger, "Locopi request payload.", {
      context,
      messages
    });
  }
}

/**
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @returns {'compaction' | 'conversation-summary' | 'normal'}
 */
function inferLocopiRequestKind(messages) {
  /** @type {string | undefined} */
  let firstConversationText;
  for (const message of messages) {
    if (message.role === "system") {
      continue;
    }

    const text = localMessageText(message);
    firstConversationText = firstConversationText ?? text;
    if (/conversation has grown too large for the context window and must be compacted now/iu.test(text)) {
      return "compaction";
    }
  }

  if (firstConversationText && /^\s*<conversation-summary>/iu.test(firstConversationText)) {
    return "conversation-summary";
  }

  return "normal";
}

/** @param {readonly string[]} names */
function formatToolNames(names) {
  const cleanNames = names.filter((name) => name.trim());
  if (cleanNames.length === 0) {
    return "none";
  }
  const shown = cleanNames.slice(0, 24);
  return cleanNames.length === shown.length
    ? shown.join(",")
    : `${shown.join(",")},+${cleanNames.length - shown.length}more`;
}

/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {string} text
 * @param {{ source: "chat" | "language-model", model: string, chunks: number, bytes: number }} state
 */
export function logLocopiStreamDeltaDiagnostics(logger, debugLevel, text, state) {
  if (debugLevel === "off") {
    return;
  }

  if (debugLevel === "events" || debugLevel === "payloads") {
    logger.debug([
      "Locopi stream delta.",
      `source=${state.source}`,
      `model=${formatLogScalar(state.model)}`,
      `chunk=${state.chunks}`,
      `chars=${text.length}`,
      `totalChars=${state.bytes}`
    ].join(" "));
  }

  if (debugLevel === "payloads") {
    logDebugJsonPayload(logger, "Locopi stream delta payload.", { text });
  }
}

/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {{ source: "chat" | "language-model", model: string, chunks: number, bytes: number, toolCalls?: number, usage?: import("../local-api/openai-compatible.js").LocalChatUsageSummary }} state
 */
export function logLocopiRequestComplete(logger, debugLevel, state) {
  if (debugLevel === "off") {
    return;
  }

  logger.debug([
    "Locopi request completed.",
    `source=${state.source}`,
    `model=${formatLogScalar(state.model)}`,
    `chunks=${state.chunks}`,
    `chars=${state.bytes}`,
    ...(typeof state.toolCalls === "number" ? [`toolCalls=${state.toolCalls}`] : []),
    ...(state.usage ? [formatLocalUsageSummary(state.usage)] : ["usage=absent"])
  ].join(" "));
}

/**
 * @param {LocopiLogger} logger
 * @param {{ source: "chat" | "language-model", model: string, violation: import("../local-api/openai-compatible.js").RawLocalToolCallViolation }} context
 */
export function logLocopiRawToolCallViolation(logger, context) {
  logger.info([
    "Local model emitted a tool call that Locopi did not execute.",
    `source=${context.source}`,
    `model=${formatLogScalar(context.model)}`,
    `tool=${formatLogScalar(context.violation.name)}`,
    `index=${context.violation.index}`,
    `reason=${context.violation.reason}`,
    `action=${context.violation.action}`
  ].join(" "));
}

/** @param {import("../local-api/openai-compatible.js").LocalChatUsageSummary} usage */
function formatLocalUsageSummary(usage) {
  return [
    `usageKeys=${usage.usageKeys.join(",") || "none"}`,
    `inputTokens=${formatNumber(usage.inputTokens)}`,
    `outputTokens=${formatNumber(usage.outputTokens)}`,
    `reasoningTokens=${formatNumber(usage.reasoningTokens)}`,
    `totalTokens=${formatNumber(usage.totalTokens)}`,
    `cachedTokens=${formatNumber(usage.cachedTokens)}`,
    `cacheStatus=${usage.cacheStatus}`,
    `cacheHitRatio=${formatPercent(usage.cacheHitRatio)}`,
    `cacheFields=${usage.cacheFields.join(",") || "none"}`
  ].join(" ");
}

/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {{ model: string, contextWindow: number, maxInputTokens: number, maxOutputTokens: number, source: string, fallbackStrategy: string, useModelDefault: boolean }} context
 */
export function logLocopiCompactionDiagnostics(logger, debugLevel, context) {
  if (debugLevel === "off") {
    return;
  }

  logger.debug([
    "Locopi token limits resolved.",
    `model=${formatLogScalar(context.model)}`,
    `source=${formatLogScalar(context.source)}`,
    `contextWindow=${context.contextWindow}`,
    `maxInputTokens=${context.maxInputTokens}`,
    `maxOutputTokens=${context.maxOutputTokens}`,
    `fallbackStrategy=${formatLogScalar(context.fallbackStrategy)}`,
    `useModelDefault=${context.useModelDefault}`
  ].join(" "));
}

/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {Error | string | object | null | undefined} error
 */
export function logLocopiFailureDiagnostics(logger, debugLevel, error) {
  if (debugLevel === "off") {
    logger.error("Locopi request failed. Set locopi.debugLevel to metadata, events, or payloads for diagnostics.");
    return;
  }

  logger.error("Locopi request failed.", debugLevel === "payloads" ? error : errorMessage(error));
}

/**
 * @param {LocopiLogger} logger
 * @param {string} prefix
 * @param {unknown} payload
 */
function logDebugJsonPayload(logger, prefix, payload) {
  const text = redactLocopiLogText(JSON.stringify(sanitizeLocopiPayloadForLog(payload), null, 2));
  if (text.length > LOCOPI_DEBUG_PAYLOAD_MAX_CHARS) {
    logger.debug(`${prefix} omitted chars=${text.length} digest=${diagnosticStringDigest(text)} reason=payload-size-limit`);
    return;
  }
  if (text.length <= LOCOPI_DEBUG_PAYLOAD_CHUNK_CHARS) {
    logger.debug(`${prefix} ${text}`);
    return;
  }

  let index = 0;
  for (let offset = 0; offset < text.length; offset += LOCOPI_DEBUG_PAYLOAD_CHUNK_CHARS) {
    index += 1;
    logger.debug(`${prefix} chunk=${index} ${text.slice(offset, offset + LOCOPI_DEBUG_PAYLOAD_CHUNK_CHARS)}`);
  }
}

/**
 * @param {"info" | "debug" | "error"} level
 * @param {string} message
 */
function formatLogLine(level, message) {
  return redactLocopiLogText(`${new Date().toISOString()} [${level}] ${message}`);
}

/** @param {unknown} value */
function formatErrorForLog(value) {
  if (value instanceof Error) {
    return value.stack || value.message;
  }

  if (typeof value === "string") {
    return value;
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** @param {Error | string | object | null | undefined} error */
function errorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  return error ? String(error) : "unknown";
}

/** @param {string} text */
export function redactLocopiLogText(text) {
  return text
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gu, "Bearer [redacted]")
    .replaceAll(/Basic\s+[A-Za-z0-9+/]+=*/gu, "Basic [redacted]")
    .replaceAll(/sk-[A-Za-z0-9_-]+/gu, "sk-[redacted]")
    .replaceAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gu, "jwt-[redacted]")
    .replaceAll(/\b((?:access_?|refresh_?|id_)?token=)[^\s&]+/giu, "$1[redacted]")
    .replaceAll(/([?&][^=&#]*(?:authorization|token|secret|credential|api[-_]?key|cookie|session)[^=&#]*=)[^&#\s]+/giu, "$1[redacted]")
    .replaceAll(/("(?:access|refresh|id)?_?token"\s*:\s*")[^"]+(")/giu, "$1[redacted]$2")
    .replaceAll(/("(?:authorization|secret|credential|api[-_]?key|cookie|session)"\s*:\s*")[^"]+(")/giu, "$1[redacted]$2")
    .replaceAll(/\b((?:authorization|token|secret|credential|api[-_]?key|cookie|session)\s*[:=]\s*)[^\s&,;"']+/giu, "$1[redacted]")
    .replaceAll(/("Authorization"\s*:\s*"Bearer\s+)[^"]+(")/gu, "$1[redacted]$2")
    .replaceAll(/("apiKey"\s*:\s*")[^"]+(")/giu, "$1[redacted]$2")
    .replaceAll(/data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n_-]+)/giu, (_, mimeSubtype, data) => {
      return `data:image/${mimeSubtype};base64,[redacted:${imageDataLogSummary(`image/${mimeSubtype}`, String(data))}]`;
    });
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function sanitizeLocopiPayloadForLog(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeLocopiPayloadForLog(item));
  }

  if (!value || typeof value !== "object") {
    return sanitizeLocopiPayloadString(value);
  }

  /** @type {Record<string, unknown>} */
  const source = /** @type {Record<string, unknown>} */ (value);
  /** @type {Record<string, unknown>} */
  const sanitized = {};
  const imageMimeType = typeof source.mimeType === "string" && source.mimeType.startsWith("image/") ? source.mimeType : undefined;

  for (const [key, child] of Object.entries(source)) {
    if (key === "data" && typeof child === "string" && imageMimeType) {
      sanitized[key] = `[redacted:${imageDataLogSummary(imageMimeType, child)}]`;
      continue;
    }

    if (key === "url" && typeof child === "string") {
      sanitized[key] = sanitizeLocopiPayloadString(child);
      continue;
    }

    sanitized[key] = sanitizeLocopiPayloadForLog(child);
  }

  return sanitized;
}

/** @param {unknown} value */
function sanitizeLocopiPayloadString(value) {
  if (typeof value !== "string") {
    return value;
  }

  return value.replaceAll(/data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n_-]+)/giu, (_, mimeSubtype, data) => {
    return `data:image/${mimeSubtype};base64,[redacted:${imageDataLogSummary(`image/${mimeSubtype}`, String(data))}]`;
  });
}

/**
 * @param {string} mimeType
 * @param {string} data
 */
function imageDataLogSummary(mimeType, data) {
  return `${mimeType}:${imageBase64Bytes(data)}:${diagnosticStringDigest(data)}`;
}

/** @param {unknown} value */
function formatLogScalar(value) {
  if (value === undefined || value === null || value === "") {
    return "absent";
  }

  return String(value).trim().replaceAll(/\s+/gu, "_") || "absent";
}

/** @param {number | undefined} value */
function formatNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(Math.round(value)) : "unavailable";
}

/** @param {number | undefined} value */
function formatPercent(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)}%` : "unavailable";
}

/** @param {string} text */
function diagnosticStringDigest(text) {
  return `sha256:${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
}

/** @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages */
function locopiImageDiagnostics(messages) {
  let imageMessages = 0;
  let images = 0;
  let imageBytes = 0;
  /** @type {string[]} */
  const imageDigests = [];

  for (const message of messages) {
    const messageImages = localMessageImages(message);
    if (messageImages.length === 0) {
      continue;
    }
    imageMessages += 1;
    images += messageImages.length;
    for (const image of messageImages) {
      const bytes = imageBase64Bytes(image.data);
      imageBytes += bytes;
      if (imageDigests.length < 8) {
        imageDigests.push(`${image.mimeType}:${bytes}:${diagnosticStringDigest(image.data)}`);
      }
    }
  }

  return { imageMessages, images, imageBytes, imageDigests };
}

/** @param {string} data */
function imageBase64Bytes(data) {
  try {
    return Buffer.byteLength(data, "base64");
  } catch {
    return data.length;
  }
}

/** @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages */
function mentionsLikelyImageAttachment(messages) {
  return messages.some((message) => /\b(?:file\.png|image|screenshot|attachment|\.png|\.jpe?g|\.webp|\.gif)\b/iu.test(localMessageText(message)));
}
