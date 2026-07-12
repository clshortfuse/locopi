/** @typedef {'system' | 'user' | 'assistant' | 'tool'} LocalChatRole */

export const EMPTY_LOCAL_RESPONSE_TEXT = "The local model returned an empty response.";
export const EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT = "The local model returned an empty response after the last tool result.";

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
 * @param {{ LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole }} vscode
 * @param {string | undefined} systemInstructions
 * @returns {LocalChatMessage[]}
 */
export function localMessagesFromVscodeLanguageModelMessages(messages, vscode, systemInstructions = "") {
  /** @type {LocalChatMessage[]} */
  const localMessages = [];
  pushSystemMessage(localMessages, systemInstructions ?? "");

  for (const [index, message] of messages.entries()) {
    const role = message.role === vscode.LanguageModelChatMessageRole.Assistant ? "assistant" : "user";
    const parts = localContentPartsFromLanguageModelMessage(message, { includeImages: role === "user" });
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
 * Keeps OpenAI-compatible tool replay well-formed by preserving only assistant
 * tool calls that are immediately followed by matching tool results, and only
 * tool results that match those preserved calls.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {LocalChatMessage[]}
 */
export function repairLocalToolReplay(messages) {
  /** @type {LocalChatMessage[]} */
  const repaired = [];
  /** @type {Set<string>} */
  let expectedToolResultIds = new Set();

  for (const [index, message] of messages.entries()) {
    if (message.role === "assistant" && message.toolCalls?.length) {
      const adjacentToolResultIds = adjacentToolResultCallIds(messages, index + 1);
      const toolCalls = message.toolCalls.filter((toolCall) => adjacentToolResultIds.has(toolCall.callId));
      expectedToolResultIds = new Set(toolCalls.map((toolCall) => toolCall.callId));
      const content = localMessageText(message).trim();
      if (content || toolCalls.length > 0) {
        repaired.push({
          ...message,
          content,
          ...(toolCalls.length > 0 ? { toolCalls } : { toolCalls: undefined })
        });
      }
      continue;
    }

    if (message.role === "tool") {
      if (message.toolCallId && expectedToolResultIds.has(message.toolCallId)) {
        repaired.push({ ...message });
        expectedToolResultIds.delete(message.toolCallId);
      }
      continue;
    }

    expectedToolResultIds = new Set();
    repaired.push({ ...message });
  }

  return repaired;
}

/**
 * @param {LocalChatMessage[]} messages
 * @param {number} startIndex
 */
function adjacentToolResultCallIds(messages, startIndex) {
  /** @type {Set<string>} */
  const callIds = new Set();
  for (const message of messages.slice(startIndex)) {
    if (message.role !== "tool") {
      break;
    }
    if (message.toolCallId) {
      callIds.add(message.toolCallId);
    }
  }
  return callIds;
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
      messages.push(...localReplayMessagesFromChatResult(turn.result));
      const text = turn.response.map((part) => textFromChatResponsePart(part)).filter(Boolean).join("\n\n").trim();
      if (text && !isLocopiEmptyResponseFallbackText(text)) {
        messages.push({ role: "assistant", content: text });
      }
    }
  }

  const prompt = currentPrompt.trim();
  if (prompt) {
    messages.push({ role: "user", content: prompt });
  }

  return coalesceAdjacentMessages(messages);
}

/**
 * @param {import("vscode").ChatResult | undefined} result
 * @returns {LocalChatMessage[]}
 */
function localReplayMessagesFromChatResult(result) {
  const metadata = result?.metadata;
  const replay = metadata && typeof metadata === "object" ? metadata.locopiReplay : undefined;
  if (!Array.isArray(replay)) {
    return [];
  }

  /** @type {LocalChatMessage[]} */
  const messages = [];
  for (const value of replay.slice(0, 64)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const message = /** @type {Record<string, unknown>} */ (value);
    if (message.role === "tool" && typeof message.toolCallId === "string" && typeof message.content === "string") {
      messages.push({ role: "tool", toolCallId: message.toolCallId, content: message.content.slice(0, 262_144) });
      continue;
    }
    if (message.role !== "assistant" || !Array.isArray(message.toolCalls)) {
      continue;
    }
    const toolCalls = message.toolCalls.slice(0, 32).flatMap((toolCall) => {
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
 * @param {{ includeImages?: boolean }} [options]
 * @returns {LocalContentPart[]}
 */
function localContentPartsFromLanguageModelMessage(message, options = {}) {
  /** @type {LocalContentPart[]} */
  const parts = [];
  for (const part of message.content) {
    if (isLanguageModelToolPart(part)) {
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
  if (!part || typeof part !== "object") {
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
    const content = part.content.map((contentPart) => textFromLanguageModelPart(contentPart) || textFromDataPart(contentPart)).filter(Boolean).join("\n\n").trim();
    return callId && content ? [{ role: "tool", toolCallId: callId, content }] : [];
  });
}

/** @param {unknown} part */
function textFromDataPart(part) {
  if (!part || typeof part !== "object" || !("data" in part) || !("mimeType" in part) || !(part.data instanceof Uint8Array)) {
    return "";
  }

  const mimeType = typeof part.mimeType === "string" ? part.mimeType : "";
  if (!mimeType.startsWith("text/") && !mimeType.includes("json")) {
    return "";
  }

  return new TextDecoder().decode(part.data);
}

/**
 * @param {import("vscode").ChatResponseTurn["response"][number]} part
 */
function textFromChatResponsePart(part) {
  if (!part || typeof part !== "object" || !("value" in part)) {
    return "";
  }

  const value = part.value;
  if (!value || typeof value !== "object" || !("value" in value) || typeof value.value !== "string") {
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
