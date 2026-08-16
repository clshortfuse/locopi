import { localToolResultText } from "./tool-results.js";
import { isLocopiHiddenProgressPart } from "./visible-text.js";

/** @typedef {'system' | 'user' | 'assistant' | 'tool'} LocalChatRole */

export const EMPTY_LOCAL_RESPONSE_TEXT = "The local model returned an empty response.";
export const EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT = "The local model returned an empty response after the last tool result.";
export const LOCOPI_CHAT_REPLAY_VERSION = 1;
const LOCOPI_CHAT_REPLAY_MAX_UTF8_BYTES = 256 * 1024;
const LOCOPI_CHAT_REPLAY_VISIBLE_TEXT_MAX_UTF8_BYTES = 192 * 1024;
const LOCOPI_CHAT_REPLAY_TOOL_RESULT_MAX_UTF8_BYTES = 64 * 1024;
const LOCOPI_CHAT_REPLAY_MAX_MESSAGES = 64;
const LOCOPI_CHAT_REPLAY_MAX_TOOL_CALLS = 32;
const TEXT_ENCODER = new TextEncoder();

/**
 * @typedef {object} LocalTextContentPart
 * @property {'text'} type
 * @property {string} text
 */

/**
 * @typedef {object} LocalImageContentPart
 * @property {'image'} type
 * @property {string} data
 * @property {string} mimeType
 */

/** @typedef {LocalTextContentPart | LocalImageContentPart} LocalContentPart */

/**
 * @typedef {object} LocalToolCall
 * @property {string} callId
 * @property {string} name
 * @property {Record<string, unknown>} input
 */

/**
 * @typedef {object} LocalChatMessage
 * @property {LocalChatRole} role
 * @property {string | LocalContentPart[]} content
 * @property {string | undefined} [toolCallId]
 * @property {LocalToolCall[] | undefined} [toolCalls]
 */

/**
 * @param {readonly import("vscode").LanguageModelChatRequestMessage[]} messages
 * @param {{ LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole, LanguageModelThinkingPart?: unknown }} vscode
 * @param {string | undefined} systemInstructions
 * @returns {LocalChatMessage[]}
 */
export function localMessagesFromVscodeLanguageModelMessages(messages, vscode, systemInstructions = "") {
  /** @type {LocalChatMessage[]} */
  const localMessages = [];
  pushSystemMessage(localMessages, systemInstructions ?? "");

  for (const [index, message] of messages.entries()) {
    const role = message.role === vscode.LanguageModelChatMessageRole.Assistant ? "assistant" : "user";
    const parts = localContentPartsFromLanguageModelMessage(message, { includeImages: role === "user", vscode });
    const text = contentPartsText(parts).trim();
    const toolCalls = toolCallsFromLanguageModelMessage(message);
    const toolResults = toolResultsFromLanguageModelMessage(message);
    if (role === "assistant" && toolCalls.length === 0 && toolResults.length === 0 && isLocopiEmptyResponseFallbackText(text)) {
      continue;
    }
    if (!text && parts.length === 0 && toolCalls.length === 0 && toolResults.length === 0) {
      continue;
    }

    if (index === 0 && role === "user" && looksLikeInstructionText(text)) {
      continue;
    }

    for (const toolResult of toolResults) {
      localMessages.push(toolResult);
    }

    if (toolResults.length > 0 && !text && toolCalls.length === 0) {
      continue;
    }

    localMessages.push({
      role,
      content: parts.some((part) => part.type === "image") ? parts : text,
      ...(toolCalls.length > 0 ? { toolCalls } : {})
    });
  }

  return coalesceAdjacentMessages(repairLocalToolReplay(localMessages));
}

/**
 * Keeps local-provider tool replay well-formed by preserving only complete,
 * uniquely identified call/result pairs and moving each result directly after
 * its assistant call batch. Intervening host replay parts therefore cannot
 * orphan an otherwise complete exchange.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {LocalChatMessage[]}
 */
export function repairLocalToolReplay(messages) {
  /** @type {Map<string, { index: number, message: LocalChatMessage }[]>} */
  const resultsByCallId = new Map();
  for (const [index, message] of messages.entries()) {
    if (message.role !== "tool" || !message.toolCallId) {
      continue;
    }
    const results = resultsByCallId.get(message.toolCallId) ?? [];
    results.push({ index, message });
    resultsByCallId.set(message.toolCallId, results);
  }

  /** @type {LocalChatMessage[]} */
  const repaired = [];
  const consumedResultIndexes = new Set();
  const consumedCallIds = new Set();

  for (const [index, message] of messages.entries()) {
    if (message.role === "assistant" && message.toolCalls?.length) {
      /** @type {{ call: LocalToolCall, result: LocalChatMessage }[]} */
      const pairs = [];
      for (const toolCall of message.toolCalls) {
        if (!toolCall.callId || consumedCallIds.has(toolCall.callId)) {
          continue;
        }
        const result = resultsByCallId.get(toolCall.callId)?.find((candidate) => candidate.index > index && !consumedResultIndexes.has(candidate.index));
        if (!result) {
          continue;
        }
        consumedCallIds.add(toolCall.callId);
        consumedResultIndexes.add(result.index);
        pairs.push({ call: toolCall, result: result.message });
      }
      const content = localMessageText(message).trim();
      if (content || pairs.length > 0) {
        repaired.push({
          role: message.role,
          content,
          ...(pairs.length > 0 ? { toolCalls: pairs.map((pair) => pair.call) } : {})
        });
      }
      repaired.push(...pairs.map((pair) => ({ ...pair.result })));
      continue;
    }

    if (message.role === "tool") {
      continue;
    }

    repaired.push({ ...message });
  }

  return repaired;
}

/**
 * Once VS Code returns a terminal task_complete result, Locopi can render the
 * tool-call summary directly instead of spending another local model request
 * on a restatement.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {{ summary: string, alreadyVisible: boolean } | undefined}
 */
export function terminalLocalTaskCompletion(messages) {
  const output = messages.at(-1);
  if (!output || output.role !== "tool" || !output.toolCallId) {
    return;
  }

  for (let callIndex = messages.length - 2; callIndex >= 0; callIndex -= 1) {
    const message = messages[callIndex];
    const toolCall = message?.role === "assistant"
      ? message.toolCalls?.find((candidate) => candidate.callId === output.toolCallId)
      : undefined;
    if (!toolCall) {
      continue;
    }
    if (toolCall.name !== "task_complete") {
      return;
    }

    let segmentStart = 0;
    for (let index = callIndex - 1; index >= 0; index -= 1) {
      const previous = messages[index];
      if (previous?.role === "tool" || previous?.role === "user") {
        segmentStart = index + 1;
        break;
      }
    }
    const visibleText = messages.slice(segmentStart, callIndex + 1)
      .filter((candidate) => candidate.role === "assistant")
      .map((candidate) => localMessageText(candidate))
      .filter(Boolean)
      .join("\n\n");
    const summary = typeof toolCall.input.summary === "string" ? toolCall.input.summary.trim() : "";
    return {
      summary,
      alreadyVisible: summary ? visibleText.includes(summary) : Boolean(visibleText.trim())
    };
  }
}

/**
 * @param {readonly import("vscode").LanguageModelChatRequestMessage[]} messages
 * @param {{ LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole }} vscode
 * @returns {string | undefined}
 */
export function sourceInstructionsFromVscodeLanguageModelMessages(messages, vscode) {
  const first = messages[0];
  if (!first || first.role === vscode.LanguageModelChatMessageRole.Assistant) {
    return;
  }

  const text = textFromLanguageModelMessage(first).trim();
  return looksLikeInstructionText(text) ? text : undefined;
}

/**
 * @param {import("vscode").ChatContext} context
 * @param {string} currentPrompt
 * @param {string} configuredInstructions
 * @returns {LocalChatMessage[]}
 */
export function localMessagesFromChatContext(context, currentPrompt, configuredInstructions = "") {
  /** @type {LocalChatMessage[]} */
  const messages = [];
  pushSystemMessage(messages, configuredInstructions);

  for (const turn of context.history) {
    if ("prompt" in turn && typeof turn.prompt === "string") {
      messages.push({ role: "user", content: turn.prompt });
      continue;
    }

    if ("response" in turn && Array.isArray(turn.response)) {
      const replay = localReplayStateFromChatResult(turn.result);
      messages.push(...replay.messages);
      const text = replay.authoritativeVisibleText
        ? replay.visibleAssistantText
        : turn.response.map((part) => textFromChatResponsePart(part)).filter(Boolean).join("\n\n").trim();
      if (text && !isLocopiEmptyResponseFallbackText(text)) {
        messages.push({ role: "assistant", content: text });
      }
    }
  }

  const prompt = currentPrompt.trim();
  if (prompt) {
    messages.push({ role: "user", content: prompt });
  }

  return coalesceAdjacentMessages(repairLocalToolReplay(messages));
}

/**
 * @param {import("vscode").ChatResult | undefined} result
 * @returns {{ messages: LocalChatMessage[], visibleAssistantText: string, authoritativeVisibleText: boolean }}
 */
function localReplayStateFromChatResult(result) {
  const metadata = result?.metadata;
  const replay = metadata && typeof metadata === "object" ? metadata.locopiReplay : undefined;
  if (!replay || safeJsonUtf8ByteLength(replay) > LOCOPI_CHAT_REPLAY_MAX_UTF8_BYTES) {
    return { messages: [], visibleAssistantText: "", authoritativeVisibleText: false };
  }

  let rawMessages;
  let visibleAssistantText = "";
  let authoritativeVisibleText = false;
  if (Array.isArray(replay)) {
    rawMessages = replay;
  } else if (typeof replay === "object") {
    const envelope = /** @type {Record<string, unknown>} */ (replay);
    if (envelope.version !== LOCOPI_CHAT_REPLAY_VERSION || !Array.isArray(envelope.messages) || typeof envelope.visibleAssistantText !== "string") {
      return { messages: [], visibleAssistantText: "", authoritativeVisibleText: false };
    }
    rawMessages = envelope.messages;
    visibleAssistantText = truncateUtf8(envelope.visibleAssistantText, LOCOPI_CHAT_REPLAY_VISIBLE_TEXT_MAX_UTF8_BYTES);
    authoritativeVisibleText = true;
  } else {
    return { messages: [], visibleAssistantText: "", authoritativeVisibleText: false };
  }

  const messages = validatedReplayMessages(rawMessages);
  return { messages: boundedCompleteReplayMessages(messages), visibleAssistantText, authoritativeVisibleText };
}

/**
 * Create bounded, versioned chat-result metadata. Complete tool exchanges are
 * retained newest-first at the budget boundary and are never split.
 *
 * @param {LocalChatMessage[]} messages
 * @param {string} visibleAssistantText
 */
export function createLocopiChatReplayMetadata(messages, visibleAssistantText) {
  const visibleText = truncateUtf8(visibleAssistantText, LOCOPI_CHAT_REPLAY_VISIBLE_TEXT_MAX_UTF8_BYTES);
  const groups = completeToolReplayGroups(repairLocalToolReplay(messages));
  /** @type {LocalChatMessage[]} */
  let retainedMessages = [];
  for (const group of groups.toReversed()) {
    if (retainedMessages.length + group.length > LOCOPI_CHAT_REPLAY_MAX_MESSAGES) {
      continue;
    }
    const candidate = group.flatMap((message) => {
      const bounded = boundedReplayMessage(message);
      return bounded ? [bounded] : [];
    });
    if (candidate.length !== group.length) {
      continue;
    }
    const nextMessages = [...candidate, ...retainedMessages];
    const envelope = { version: LOCOPI_CHAT_REPLAY_VERSION, visibleAssistantText: visibleText, messages: nextMessages };
    if (safeJsonUtf8ByteLength(envelope) <= LOCOPI_CHAT_REPLAY_MAX_UTF8_BYTES) {
      retainedMessages = nextMessages;
    }
  }
  return { version: LOCOPI_CHAT_REPLAY_VERSION, visibleAssistantText: visibleText, messages: retainedMessages };
}

/** @param {unknown[]} replay */
function validatedReplayMessages(replay) {

  /** @type {LocalChatMessage[]} */
  const messages = [];
  for (const value of replay) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const message = /** @type {Record<string, unknown>} */ (value);
    if (message.role === "tool" && typeof message.toolCallId === "string" && typeof message.content === "string") {
      messages.push({ role: "tool", toolCallId: message.toolCallId, content: truncateUtf8(message.content, LOCOPI_CHAT_REPLAY_TOOL_RESULT_MAX_UTF8_BYTES) });
      continue;
    }
    if (message.role !== "assistant" || !Array.isArray(message.toolCalls)) {
      continue;
    }
    const toolCalls = message.toolCalls.slice(0, LOCOPI_CHAT_REPLAY_MAX_TOOL_CALLS).flatMap((toolCall) => {
      if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) {
        return [];
      }
      const call = /** @type {Record<string, unknown>} */ (toolCall);
      return typeof call.callId === "string" && typeof call.name === "string" && call.input && typeof call.input === "object" && !Array.isArray(call.input)
        ? [{ callId: call.callId, name: call.name, input: /** @type {Record<string, unknown>} */ (call.input) }]
        : [];
    });
    if (toolCalls.length > 0) {
      messages.push({ role: "assistant", content: "", toolCalls });
    }
  }
  return messages;
}

/** @param {LocalChatMessage[]} messages */
function completeToolReplayGroups(messages) {
  /** @type {LocalChatMessage[][]} */
  const groups = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== "assistant" || !message.toolCalls?.length) {
      continue;
    }
    const results = messages.slice(index + 1, index + 1 + message.toolCalls.length);
    if (results.length !== message.toolCalls.length || results.some((result, resultIndex) => result.role !== "tool" || result.toolCallId !== message.toolCalls?.[resultIndex]?.callId)) {
      continue;
    }
    groups.push([message, ...results]);
    index += results.length;
  }
  return groups;
}

/** @param {LocalChatMessage[]} messages */
function boundedCompleteReplayMessages(messages) {
  /** @type {LocalChatMessage[]} */
  let retained = [];
  for (const group of completeToolReplayGroups(repairLocalToolReplay(messages)).toReversed()) {
    if (retained.length + group.length <= LOCOPI_CHAT_REPLAY_MAX_MESSAGES) {
      retained = [...group, ...retained];
    }
  }
  return retained;
}

/**
 * @param {LocalChatMessage} message
 * @returns {LocalChatMessage | undefined}
 */
function boundedReplayMessage(message) {
  if (message.role === "tool" && message.toolCallId && typeof message.content === "string") {
    return { role: "tool", toolCallId: message.toolCallId, content: truncateUtf8(message.content, LOCOPI_CHAT_REPLAY_TOOL_RESULT_MAX_UTF8_BYTES) };
  }
  if (message.role === "assistant" && message.toolCalls?.length) {
    return { role: "assistant", content: "", toolCalls: message.toolCalls.slice(0, LOCOPI_CHAT_REPLAY_MAX_TOOL_CALLS) };
  }
}

/** @param {unknown} value */
function safeJsonUtf8ByteLength(value) {
  try {
    return TEXT_ENCODER.encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * @param {string} value
 * @param {number} maxBytes
 */
function truncateUtf8(value, maxBytes) {
  if (TEXT_ENCODER.encode(value).byteLength <= maxBytes) {
    return value;
  }
  const suffix = "… [Locopi replay truncated]";
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = value.slice(0, middle) + suffix;
    if (TEXT_ENCODER.encode(candidate).byteLength <= maxBytes) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  if (low > 0 && /[\uD800-\uDBFF]/u.test(value[low - 1] ?? "")) {
    low -= 1;
  }
  return value.slice(0, low) + suffix;
}

/** @param {string} text */
export function isLocopiEmptyResponseFallbackText(text) {
  const trimmed = text.trimStart();
  return trimmed === EMPTY_LOCAL_RESPONSE_TEXT
    || trimmed.startsWith(`${EMPTY_LOCAL_RESPONSE_TEXT}\n\n`)
    || trimmed === EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT
    || trimmed.startsWith(`${EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT}\n\n`);
}

/**
 * @param {LocalChatMessage[]} messages
 */
export function messagesToTranscript(messages) {
  return messages
    .map((message) => `${message.role.toUpperCase()}: ${localMessageText(message)}`)
    .join("\n\n");
}

/**
 * @param {LocalChatMessage[]} messages
 */
export function splitSystemMessages(messages) {
  const system = messages.filter((message) => message.role === "system").map((message) => localMessageText(message)).join("\n\n").trim();
  const rest = messages.filter((message) => message.role !== "system");
  return { system, messages: rest };
}

/**
 * @param {LocalChatMessage} message
 * @returns {string}
 */
export function localMessageText(message) {
  return typeof message.content === "string" ? message.content : contentPartsText(message.content);
}

/**
 * @param {LocalChatMessage} message
 * @returns {LocalImageContentPart[]}
 */
export function localMessageImages(message) {
  return Array.isArray(message.content) ? message.content.filter((part) => part.type === "image") : [];
}

/**
 * @param {LocalChatMessage[]} messages
 * @param {string} text
 */
function pushSystemMessage(messages, text) {
  const trimmed = text.trim();
  if (trimmed) {
    messages.push({ role: "system", content: trimmed });
  }
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage} message
 * @param {{ includeImages?: boolean, vscode?: { LanguageModelThinkingPart?: unknown } }} [options]
 * @returns {LocalContentPart[]}
 */
function localContentPartsFromLanguageModelMessage(message, options = {}) {
  /** @type {LocalContentPart[]} */
  const parts = [];
  for (const part of message.content) {
    if (isLanguageModelToolPart(part) || isLocopiHiddenProgressPart(part)) {
      continue;
    }
    // Excluded so the model's reasoning is not replayed as if it were answer text.
    if (isLanguageModelThinkingPart(part, options.vscode)) {
      continue;
    }

    const image = options.includeImages === false ? undefined : imageContentPartFromLanguageModelPart(part);
    if (image) {
      parts.push(image);
    }

    const text = textFromLanguageModelPart(part).trim();
    if (text) {
      parts.push({ type: "text", text });
    }
  }

  return coalesceAdjacentContentParts(parts);
}

/** @param {import("vscode").LanguageModelChatRequestMessage["content"][number]} part */
function isLanguageModelToolPart(part) {
  return Boolean(part && typeof part === "object" && "callId" in part && ("content" in part || "name" in part || "input" in part));
}

/**
 * Is this a thinking part rather than a text part? Both are `{ value: string }` when the thinking
 * value is a plain string, so without this test reasoning is merged into `content` as answer text.
 *
 * @param {unknown} part
 * @param {{ LanguageModelThinkingPart?: unknown }} [vscode]
 */
function isLanguageModelThinkingPart(part, vscode) {
  if (!part || typeof part !== "object") {
    return false;
  }
  // Guarded: a host may expose these as throwing accessors, and detection must not break
  // message conversion.
  try {
    const thinkingClass = /** @type {new (...args: unknown[]) => object | undefined} */ (vscode?.LanguageModelThinkingPart);
    if (typeof thinkingClass === "function" && part instanceof thinkingClass) {
      return true;
    }
  } catch {
    // fall through to the structural probes
  }
  try {
    if (Array.isArray(/** @type {Record<string, unknown>} */ (part).value)) {
      return true;
    }
  } catch {
    return false;
  }
  try {
    return part.constructor?.name === "LanguageModelThinkingPart";
  } catch {
    return false;
  }
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage} message
 */
function textFromLanguageModelMessage(message) {
  return message.content.map((part) => textFromLanguageModelPart(part)).filter(Boolean).join("\n\n");
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage["content"][number]} part
 * @returns {string}
 */
function textFromLanguageModelPart(part) {
  if (!part || typeof part !== "object" || isLocopiHiddenProgressPart(part)) {
    return "";
  }

  if ("value" in part && typeof part.value === "string") {
    return part.value;
  }

  if ("content" in part && Array.isArray(part.content)) {
    return part.content.map((contentPart) => textFromLanguageModelPart(contentPart)).filter(Boolean).join("\n\n");
  }

  return "";
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage["content"][number]} part
 * @returns {LocalImageContentPart | undefined}
 */
function imageContentPartFromLanguageModelPart(part) {
  if (!part || typeof part !== "object" || !("mimeType" in part) || !("data" in part)) {
    return;
  }

  const mimeType = typeof part.mimeType === "string" ? part.mimeType : "";
  const data = part.data;
  if (!mimeType.startsWith("image/") || !(data instanceof Uint8Array)) {
    return;
  }

  return {
    type: "image",
    mimeType,
    data: Buffer.from(data).toString("base64")
  };
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage} message
 * @returns {LocalToolCall[]}
 */
function toolCallsFromLanguageModelMessage(message) {
  return message.content.flatMap((part) => {
    if (!part || typeof part !== "object" || !("callId" in part) || !("name" in part) || !("input" in part)) {
      return [];
    }

    const callId = typeof part.callId === "string" ? part.callId : "";
    const name = typeof part.name === "string" ? part.name : "";
    const input = part.input && typeof part.input === "object" && !Array.isArray(part.input)
      ? /** @type {Record<string, unknown>} */ (part.input)
      : {};
    return callId && name ? [{ callId, name, input }] : [];
  });
}

/**
 * @param {import("vscode").LanguageModelChatRequestMessage} message
 * @returns {LocalChatMessage[]}
 */
function toolResultsFromLanguageModelMessage(message) {
  return message.content.flatMap((part) => {
    if (!part || typeof part !== "object" || !("callId" in part) || !("content" in part) || !Array.isArray(part.content) || "name" in part) {
      return [];
    }

    const callId = typeof part.callId === "string" ? part.callId : "";
    const content = localToolResultText(part.content);
    return callId ? [{ role: "tool", toolCallId: callId, content }] : [];
  });
}

/**
 * @param {import("vscode").ChatResponseTurn["response"][number]} part
 */
function textFromChatResponsePart(part) {
  if (!part || typeof part !== "object" || !("value" in part) || isLocopiHiddenProgressPart(part)) {
    return "";
  }

  const value = part.value;
  if (!value || typeof value !== "object" || !("value" in value) || typeof value.value !== "string" || isLocopiHiddenProgressPart(value)) {
    return "";
  }

  return value.value;
}

/**
 * @param {string} text
 */
function looksLikeInstructionText(text) {
  return text.includes("You are an expert AI programming assistant")
    || text.includes("You are GitHub Copilot")
    || (text.includes("<instructions>") && text.includes("</instructions>"));
}

/**
 * @param {LocalChatMessage[]} messages
 */
function coalesceAdjacentMessages(messages) {
  /** @type {LocalChatMessage[]} */
  const coalesced = [];
  for (const message of messages) {
    const previous = coalesced.at(-1);
    if (previous && previous.role === message.role && !previous.toolCallId && !message.toolCallId && !previous.toolCalls && !message.toolCalls && typeof previous.content === "string" && typeof message.content === "string") {
      previous.content = `${previous.content}\n\n${message.content}`;
    } else {
      coalesced.push({ ...message });
    }
  }
  return coalesced;
}

/**
 * @param {LocalContentPart[]} parts
 * @returns {string}
 */
function contentPartsText(parts) {
  return parts.filter((part) => part.type === "text").map((part) => part.text).join("\n\n");
}

/**
 * @param {LocalContentPart[]} parts
 * @returns {LocalContentPart[]}
 */
function coalesceAdjacentContentParts(parts) {
  /** @type {LocalContentPart[]} */
  const coalesced = [];
  for (const part of parts) {
    const previous = coalesced.at(-1);
    if (previous?.type === "text" && part.type === "text") {
      previous.text = `${previous.text}\n\n${part.text}`;
    } else {
      coalesced.push({ ...part });
    }
  }
  return coalesced;
}
