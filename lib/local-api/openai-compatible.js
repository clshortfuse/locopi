import { localMessageImages, localMessageText } from "./chat-messages.js";
import { rememberConversationContinuation, resolveConversationContinuation } from "./continuation.js";
import { assertOkResponse, joinUrl, localRequestHeaders, readJsonResponse, signalWithIdleTimeout } from "./http.js";
import { isLikelyLlamaCppModelList, llamaCppPropsUrl } from "./llamacpp.js";
import { decodeSseJsonEvents } from "./streams.js";

const OPENAI_UNPRODUCTIVE_STREAM_EVENT_LIMIT = 2048;
const RAW_TOOL_CALL_START = "<tool_call>";
const RAW_TOOL_CALL_END = "</tool_call>";
const POSIX_PATH_PREFIX = /^(?:\/|~\/|\.\/|\.\.\/)/u;
const WINDOWS_PATH_PREFIX = /^(?:[A-Za-z]:[\\/]|\\\\|\/\/)/u;

/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("../vscode/configuration.js").LocopiOpenAIEndpoint} LocopiOpenAIEndpoint */

/**
 * @typedef {object} LocalChatTool
 * @property {string} name
 * @property {string} description
 * @property {object | undefined} [inputSchema]
 * @property {boolean | undefined} [strict]
 */

/**
 * @typedef {object} LocalChatTextResponsePart
 * @property {'text'} type
 * @property {string} text
 */

/**
 * @typedef {object} LocalChatReasoningResponsePart
 * @property {'reasoning'} type
 * @property {string} text
 */

/**
 * @typedef {object} LocalChatToolCallResponsePart
 * @property {'toolCall'} type
 * @property {string} callId
 * @property {string} name
 * @property {Record<string, unknown>} input
 */

/**
 * @typedef {object} LocalChatToolCallProgressPart
 * @property {'toolCallProgress'} type
 * @property {string} callId
 * @property {string} name
 * @property {string} argumentsText
 */

/**
 * @typedef {object} RawLocalToolCallViolation
 * @property {'no-offered-tools' | 'tool-not-offered'} reason
 * @property {'suppressed'} action
 * @property {string} name
 * @property {number} index
 */

/**
 * @typedef {object} LocalChatUsageSummary
 * @property {number | undefined} inputTokens
 * @property {number | undefined} outputTokens
 * @property {number | undefined} reasoningTokens
 * @property {number | undefined} totalTokens
 * @property {number | undefined} cachedTokens
 * @property {'hit' | 'miss' | 'unknown'} cacheStatus
 * @property {number | undefined} cacheHitRatio
 * @property {string[]} usageKeys
 * @property {string[]} cacheFields
 */

/**
 * @typedef {object} LocalChatUsageResponsePart
 * @property {'usage'} type
 * @property {LocalChatUsageSummary} usage
 */

/**
 * @typedef {object} LocalChatProgressResponsePart
 * @property {'progress'} type
 * @property {string} message
 */

/**
 * @typedef {object} LocalChatMetadataResponsePart
 * @property {'metadata'} type
 * @property {string | undefined} [responseId]
 */

/** @typedef {LocalChatTextResponsePart | LocalChatReasoningResponsePart | LocalChatToolCallResponsePart | LocalChatToolCallProgressPart | LocalChatUsageResponsePart | LocalChatProgressResponsePart | LocalChatMetadataResponsePart} LocalChatResponsePart */

/**
 * @typedef {object} LocalModelSummary
 * @property {string} id
 * @property {string} name
 * @property {'llm' | 'embedding' | undefined} [kind]
 * @property {string | undefined} [family]
 * @property {string | undefined} [detail]
 * @property {number | undefined} [contextWindow]
 * @property {boolean | undefined} [vision]
 * @property {boolean | undefined} [toolCalling]
 * @property {string[] | undefined} [reasoningEfforts] reasoning_effort levels the endpoint accepts
 * @property {boolean | undefined} [loaded]
 * @property {string | undefined} [instanceId]
 */

/**
 * @typedef {object} OpenAICompatibleOptions
 * @property {string} baseUrl
 * @property {string | undefined} [apiKey]
 * @property {AbortSignal | undefined} [signal]
 */

/**
 * @param {OpenAICompatibleOptions} options
 * @returns {Promise<LocalModelSummary[]>}
 */
export async function listOpenAICompatibleModels(options) {
  const response = await fetch(joinUrl(options.baseUrl, "/models"), {
    headers: localRequestHeaders({ apiKey: options.apiKey }),
    signal: options.signal
  });
  const body = await readJsonResponse(response);
  const record = body && typeof body === "object" && !Array.isArray(body) ? /** @type {Record<string, unknown>} */ (body) : {};
  const error = readOpenAIErrorMessage(record);
  if (error) {
    throw new Error(`OpenAI-compatible models probe failed: ${error}`);
  }
  const data = Array.isArray(record.data) ? record.data : record.models;
  if (!Array.isArray(data)) {
    throw new TypeError("OpenAI-compatible models probe failed: response did not include a data or models array.");
  }
  const details = Array.isArray(record.data) && Array.isArray(record.models) ? record.models : [];
  const props = await readOpenAICompatibleProps(options, record, data, details);
  return data
    .map((model, index) => openAIModelSummary(model, details[index], props))
    .filter((model) => model !== undefined);
}

/**
 * @param {OpenAICompatibleOptions} options
 * @param {Record<string, unknown>} response
 * @param {unknown[]} data
 * @param {unknown[]} details
 * @returns {Promise<Record<string, unknown> | undefined>}
 */
async function readOpenAICompatibleProps(options, response, data, details) {
  if (!isLikelyLlamaCppModelList(response, data, details)) {
    return;
  }

  try {
    const response = await fetch(llamaCppPropsUrl(options.baseUrl), {
      headers: localRequestHeaders({ apiKey: options.apiKey }),
      signal: options.signal
    });
    const body = await readJsonResponse(response);
    return asRecord(body);
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
  }
}

/**
 * @typedef {object} StreamOpenAICompatibleChatOptions
 * @property {string} baseUrl
 * @property {LocopiOpenAIEndpoint} endpoint
 * @property {string} model
 * @property {LocalChatMessage[]} messages
 * @property {string | undefined} [apiKey]
 * @property {number | undefined} [maxOutputTokens]
 * @property {number | undefined} [temperature]
 * @property {AbortSignal | undefined} [signal]
 * @property {number | undefined} [idleTimeoutMs]
 * @property {LocalChatTool[] | undefined} [tools]
 * @property {'auto' | 'required' | undefined} [toolMode]
 * @property {boolean | undefined} [enableThinking]
 * @property {Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, 'auto'> | undefined} [reasoningEffort]
 * @property {import("../vscode/configuration.js").LocopiUnslothServerTool[] | undefined} [serverTools]
 * @property {string | undefined} [serverToolSessionId]
 * @property {((violation: RawLocalToolCallViolation) => void) | undefined} [onRawToolCallViolation]
 */

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 * @returns {AsyncGenerator<string>}
 */
export async function* streamOpenAICompatibleChat(options) {
  for await (const part of streamOpenAICompatibleChatParts(options)) {
    if (part.type === "text") {
      yield part.text;
    }
  }
}

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
export async function* streamOpenAICompatibleChatParts(options) {
  const parts = options.endpoint === "responses"
    ? streamOpenAIResponsesParts(options)
    : streamOpenAIChatCompletionsParts(options);
  yield* repairRawLocalToolCallTextParts(parts, options.tools, { onRawToolCallViolation: options.onRawToolCallViolation });
}

/**
 * Some local OpenAI-compatible servers stream model-template tool calls as
 * visible text instead of structured OpenAI `tool_calls` deltas. Convert the
 * common Qwen XML-like form back into Locopi tool-call parts when the function
 * name matches a tool that VS Code actually offered for the request. Suppress
 * structured tool calls for tools that were not offered with the same policy.
 *
 * @param {AsyncIterable<LocalChatResponsePart>} parts
 * @param {LocalChatTool[] | undefined} tools
 * @param {{ onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void }} [options]
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
export async function* repairRawLocalToolCallTextParts(parts, tools, options = {}) {
  const toolNames = new Set((tools ?? []).map((tool) => tool.name).filter(Boolean));

  let buffer = "";
  let textTail = "";
  let toolCallIndex = 0;
  let suppressLeadingToolWhitespace = false;
  for await (const part of parts) {
    if (part.type === "toolCallProgress") {
      suppressLeadingToolWhitespace = false;
      if (toolNames.has(part.name)) {
        yield part;
      }
      continue;
    }

    if (part.type === "toolCall") {
      suppressLeadingToolWhitespace = false;
      if (toolNames.has(part.name)) {
        yield part;
        continue;
      }
      toolCallIndex += 1;
      options.onRawToolCallViolation?.({
        reason: toolNames.size === 0 ? "no-offered-tools" : "tool-not-offered",
        action: "suppressed",
        name: part.name,
        index: toolCallIndex
      });
      continue;
    }

    if (part.type !== "text") {
      suppressLeadingToolWhitespace = false;
      yield part;
      continue;
    }

    buffer += part.text;
    while (buffer) {
      const startIndex = buffer.indexOf(RAW_TOOL_CALL_START);
      if (startIndex === -1) {
        const flushLength = buffer.length - rawToolCallStartPrefixSuffixLength(buffer);
        if (flushLength > 0) {
          const text = buffer.slice(0, flushLength);
          if (suppressLeadingToolWhitespace && !text.trim()) {
            break;
          }
          suppressLeadingToolWhitespace = false;
          textTail = rememberTextTail(textTail, text);
          yield { type: "text", text };
          buffer = buffer.slice(flushLength);
        }
        break;
      }

      if (!isRawToolCallStartContext(textTail + buffer.slice(0, startIndex))) {
        const flushLength = startIndex + RAW_TOOL_CALL_START.length;
        const text = buffer.slice(0, flushLength);
        textTail = rememberTextTail(textTail, text);
        yield { type: "text", text };
        buffer = buffer.slice(flushLength);
        continue;
      }

      if (startIndex > 0) {
        const text = buffer.slice(0, startIndex);
        if (!suppressLeadingToolWhitespace || text.trim()) {
          textTail = rememberTextTail(textTail, text);
          yield { type: "text", text };
        }
        suppressLeadingToolWhitespace = false;
        buffer = buffer.slice(startIndex);
      }

      const endIndex = buffer.indexOf(RAW_TOOL_CALL_END, RAW_TOOL_CALL_START.length);
      if (endIndex === -1) {
        break;
      }

      const rawBlock = buffer.slice(0, endIndex + RAW_TOOL_CALL_END.length);
      buffer = buffer.slice(endIndex + RAW_TOOL_CALL_END.length);
      toolCallIndex += 1;
      const rawToolCall = rawLocalToolCallCandidateFromRawTextBlock(rawBlock);
      if (rawToolCall && toolNames.has(rawToolCall.name)) {
        suppressLeadingToolWhitespace = true;
        yield localToolCallFromRawCandidate(rawToolCall, toolCallIndex);
      } else if (rawToolCall) {
        options.onRawToolCallViolation?.({
          reason: toolNames.size === 0 ? "no-offered-tools" : "tool-not-offered",
          action: "suppressed",
          name: rawToolCall.name,
          index: toolCallIndex
        });
        suppressLeadingToolWhitespace = true;
      } else {
        suppressLeadingToolWhitespace = false;
        textTail = rememberTextTail(textTail, rawBlock);
        yield { type: "text", text: rawBlock };
      }
    }
  }

  if (buffer && (!suppressLeadingToolWhitespace || buffer.trim())) {
    yield { type: "text", text: buffer };
  }
}

/** @param {string} textBeforeStart */
function isRawToolCallStartContext(textBeforeStart) {
  if (isInsideMarkdownFence(textBeforeStart)) {
    return false;
  }
  const linePrefix = textBeforeStart.slice(textBeforeStart.lastIndexOf("\n") + 1);
  return linePrefix.trim() === "";
}

/** @param {string} text */
function isInsideMarkdownFence(text) {
  let inside = false;
  const fencePattern = /(^|\n)(?: {0,3})(`{3,}|~{3,})/gu;
  for (const match of text.matchAll(fencePattern)) {
    const marker = match[2];
    if (marker.startsWith("`") || marker.startsWith("~")) {
      inside = !inside;
    }
  }
  return inside;
}

/** @param {string} text */
function rawToolCallStartPrefixSuffixLength(text) {
  const maxLength = Math.min(text.length, RAW_TOOL_CALL_START.length - 1);
  for (let length = maxLength; length > 0; length -= 1) {
    if (text.endsWith(RAW_TOOL_CALL_START.slice(0, length))) {
      return length;
    }
  }
  return 0;
}

/**
 * @param {string} tail
 * @param {string} text
 */
function rememberTextTail(tail, text) {
  return (tail + text).slice(-4096);
}

/**
 * @param {string} rawBlock
 * @returns {{ name: string, input: Record<string, unknown> } | undefined}
 */
function rawLocalToolCallCandidateFromRawTextBlock(rawBlock) {
  const body = rawBlock.slice(RAW_TOOL_CALL_START.length, -RAW_TOOL_CALL_END.length).trim();
  return rawLocalToolCallCandidateFromJsonText(body)
    ?? rawLocalToolCallCandidateFromXmlFunctionText(body);
}

/**
 * @param {string} body
 * @returns {{ name: string, input: Record<string, unknown> } | undefined}
 */
function rawLocalToolCallCandidateFromJsonText(body) {
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return;
    }
    const record = /** @type {Record<string, unknown>} */ (parsed);
    const fn = record.function && typeof record.function === "object" && !Array.isArray(record.function)
      ? /** @type {Record<string, unknown>} */ (record.function)
      : {};
    const name = readTrimmedStringField(record, ["name"]) ?? readTrimmedStringField(fn, ["name"]);
    if (!name) {
      return;
    }
    const rawArguments = record.arguments ?? record.parameters ?? record.input ?? fn.arguments;
    return {
      name,
      input: rawToolCallInput(rawArguments)
    };
  } catch {
    return;
  }
}

/**
 * @param {string} body
 * @returns {{ name: string, input: Record<string, unknown> } | undefined}
 */
function rawLocalToolCallCandidateFromXmlFunctionText(body) {
  const functionMatch = /^<function=([^\s>]+)>\s*([\s\S]*?)\s*<\/function>$/u.exec(body);
  if (!functionMatch) {
    return;
  }

  const name = functionMatch[1].trim();
  if (!name) {
    return;
  }

  /** @type {Record<string, unknown>} */
  const input = {};
  const parameters = functionMatch[2];
  const parameterPattern = /<parameter=([^\s>]+)>\s*([\s\S]*?)\s*<\/parameter>/gu;
  for (const match of parameters.matchAll(parameterPattern)) {
    input[match[1].trim()] = parseRawToolParameterValue(match[2]);
  }

  return {
    name,
    input
  };
}

/**
 * @param {{ name: string, input: Record<string, unknown> }} candidate
 * @param {number} index
 * @returns {LocalChatToolCallResponsePart}
 */
function localToolCallFromRawCandidate(candidate, index) {
  return {
    type: "toolCall",
    callId: rawLocalToolCallId(candidate.name, index),
    name: candidate.name,
    input: candidate.input
  };
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function rawToolCallInput(value) {
  if (typeof value === "string") {
    return parseToolCallInput(value);
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/** @param {string} value */
function parseRawToolParameterValue(value) {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

/**
 * @param {string} name
 * @param {number} index
 */
function rawLocalToolCallId(name, index) {
  const suffix = name.replaceAll(/[^A-Za-z0-9_]+/gu, "_").slice(0, 48) || "tool";
  return `raw_tool_call_${index}_${suffix}`;
}

/**
 * @param {Record<string, unknown>} record
 * @param {string[]} fields
 */
function readTrimmedStringField(record, fields) {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
}

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
async function* streamOpenAIChatCompletionsParts(options) {
  const timeout = signalWithIdleTimeout(options.signal, options.idleTimeoutMs);
  try {
    const response = await fetch(joinUrl(options.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: localRequestHeaders({ apiKey: options.apiKey, accept: "text/event-stream" }),
      body: JSON.stringify(openAIChatCompletionsBody(options)),
      signal: timeout.signal
    });
    await assertOkResponse(response);

    if (!response.body) {
      throw new TypeError("OpenAI-compatible chat completions response did not include a response body.");
    }

    if (!isEventStreamResponse(response)) {
      const body = await response.json();
      const error = readOpenAIErrorMessage(body);
      if (error) {
        throw new Error(`OpenAI-compatible chat completions failed: ${error}`);
      }
      const reasoning = readOpenAIChatCompletionReasoningText(body);
      if (reasoning) {
        yield { type: "reasoning", text: reasoning };
      }
      const text = readOpenAIChatCompletionText(body);
      if (text) {
        yield { type: "text", text };
      }
      for (const toolCall of readOpenAIChatCompletionToolCalls(body)) {
        yield toolCall;
      }
      const usage = readLocalUsageSummary(body);
      if (usage) {
        yield { type: "usage", usage };
      }
      return;
    }

    const toolCallBuilder = createOpenAIToolCallBuilder();
    let unproductiveEvents = 0;
    for await (const event of decodeSseJsonEvents(response.body, { onActivity: timeout.reset })) {
      timeout.reset();
      throwIfOpenAIChatCompletionStreamError(event);
      let productive = false;
      const reasoning = readOpenAIChatCompletionReasoningDelta(event);
      if (reasoning) {
        productive = true;
        yield { type: "reasoning", text: reasoning };
      }
      const delta = readOpenAIChatCompletionDelta(event);
      if (delta) {
        productive = true;
        yield { type: "text", text: delta };
      }
      const usage = readLocalUsageSummary(event);
      if (usage) {
        yield { type: "usage", usage };
      }
      const toolCallProgress = toolCallBuilder.capture(event);
      if (toolCallProgress.length > 0) {
        productive = true;
        yield* toolCallProgress;
      }
      const serverProgress = localServerToolProgress(event);
      if (serverProgress) {
        productive = true;
        yield serverProgress;
      }
      unproductiveEvents = productive ? 0 : unproductiveEvents + 1;
      assertProductiveOpenAIStream(unproductiveEvents, "chat completions");
    }
    for (const toolCall of toolCallBuilder.toolCalls()) {
      yield toolCall;
    }
  } finally {
    timeout.dispose();
  }
}

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
async function* streamOpenAIResponsesParts(options) {
  const timeout = signalWithIdleTimeout(options.signal, options.idleTimeoutMs);
  try {
    const response = await fetch(joinUrl(options.baseUrl, "/responses"), {
      method: "POST",
      headers: localRequestHeaders({ apiKey: options.apiKey, accept: "text/event-stream" }),
      body: JSON.stringify(openAIResponsesBody(options)),
      signal: timeout.signal
    });
    await assertOkResponse(response);

    if (!response.body) {
      throw new TypeError("OpenAI-compatible responses response did not include a response body.");
    }

    if (!isEventStreamResponse(response)) {
      const body = await response.json();
      const error = readOpenAIErrorMessage(body);
      if (error) {
        throw new Error(`OpenAI-compatible responses failed: ${error}`);
      }
      rememberConversationContinuation(options.messages, readOpenAIResponseId(body));
      const reasoning = readOpenAIResponseReasoningText(body);
      if (reasoning) {
        yield { type: "reasoning", text: reasoning };
      }
      const text = readOpenAIResponseText(body);
      if (text) {
        yield { type: "text", text };
      }
      for (const toolCall of readOpenAIResponseToolCalls(body)) {
        yield toolCall;
      }
      const usage = readLocalUsageSummary(body);
      if (usage) {
        yield { type: "usage", usage };
      }
      return;
    }

    let unproductiveEvents = 0;
    let sawReasoning = false;
    let sawText = false;
    const responseToolCallBuilder = createOpenAIResponseToolCallBuilder();
    for await (const event of decodeSseJsonEvents(response.body, { onActivity: timeout.reset })) {
      timeout.reset();
      throwIfOpenAIResponseTerminalFailure(event);
      // Recorded as soon as it appears so the conversation stays continuable if the stream is
      // cancelled mid-generation.
      rememberConversationContinuation(options.messages, readOpenAIResponseId(event));
      let productive = false;
      const reasoning = readOpenAIResponseReasoningDelta(event);
      if (reasoning) {
        productive = true;
        sawReasoning = true;
        yield { type: "reasoning", text: reasoning };
      }
      const delta = readOpenAIResponseDelta(event);
      if (delta) {
        productive = true;
        sawText = true;
        yield { type: "text", text: delta };
      }
      const usage = readLocalUsageSummary(event);
      if (usage) {
        yield { type: "usage", usage };
      }
      const toolCallProgress = responseToolCallBuilder.captureProgress(event);
      if (toolCallProgress) {
        productive = true;
        yield toolCallProgress;
      }
      const toolCall = responseToolCallBuilder.capture(event);
      if (toolCall) {
        productive = true;
        yield toolCall;
      }
      const serverProgress = localServerToolProgress(event);
      if (serverProgress) {
        productive = true;
        yield serverProgress;
      }
      const completedResponse = completedOpenAIResponseFromEvent(event);
      if (completedResponse) {
        if (!sawReasoning) {
          const completedReasoning = readOpenAIResponseReasoningText(completedResponse);
          if (completedReasoning) {
            productive = true;
            sawReasoning = true;
            yield { type: "reasoning", text: completedReasoning };
          }
        }
        if (!sawText) {
          const completedText = readOpenAIResponseText(completedResponse);
          if (completedText) {
            productive = true;
            sawText = true;
            yield { type: "text", text: completedText };
          }
        }
        for (const completedToolCall of responseToolCallBuilder.captureCompleted(completedResponse)) {
          productive = true;
          yield completedToolCall;
        }
      }
      unproductiveEvents = productive ? 0 : unproductiveEvents + 1;
      assertProductiveOpenAIStream(unproductiveEvents, "responses");
    }
  } finally {
    timeout.dispose();
  }
}

/** @param {unknown} value */
function readOpenAIErrorMessage(value) {
  if (!value || typeof value !== "object") {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const error = record.error;
  if (typeof error === "string") {
    return error;
  }
  if (error && typeof error === "object") {
    const message = /** @type {Record<string, unknown>} */ (error).message;
    return typeof message === "string" ? message : JSON.stringify(error);
  }
  return "";
}

/** @param {unknown} event */
function throwIfOpenAIChatCompletionStreamError(event) {
  const message = readOpenAIErrorMessage(event);
  if (message) {
    throw new Error(`OpenAI-compatible chat completions failed: ${message}`);
  }
}

/** @param {unknown} event */
function throwIfOpenAIResponseTerminalFailure(event) {
  const record = asRecord(event);
  if (!record) {
    return;
  }
  const response = asRecord(record.response);
  const type = typeof record.type === "string" ? record.type : "";
  const status = typeof response?.status === "string" ? response.status : "";
  const failed = type === "error" || type === "response.failed" || status === "failed";
  const incomplete = type === "response.incomplete" || status === "incomplete";
  if (!failed && !incomplete) {
    return;
  }

  const incompleteDetails = asRecord(record.incomplete_details) ?? asRecord(response?.incomplete_details);
  const message = readOpenAIErrorMessage(record)
    || readOpenAIErrorMessage(response)
    || readFirstStringField(record, ["message", "detail"])
    || (incompleteDetails ? readFirstStringField(incompleteDetails, ["reason", "message"]) : "")
    || (incomplete ? "response was incomplete" : "response failed");
  throw new Error(`OpenAI-compatible responses failed: ${message}`);
}

/** @param {unknown} event */
function completedOpenAIResponseFromEvent(event) {
  const record = asRecord(event);
  return record?.type === "response.completed" ? asRecord(record.response) : undefined;
}

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 */
function openAIChatCompletionsBody(options) {
  /** @type {Record<string, unknown>} */
  const body = {
    model: options.model,
    messages: openAIChatMessages(options.messages),
    stream: true,
    stream_options: { include_usage: true }
  };

  if (options.maxOutputTokens) {
    body.max_tokens = options.maxOutputTokens;
  }
  if (options.temperature !== undefined) {
    body.temperature = options.temperature;
  }
  if (options.reasoningEffort) {
    body.reasoning_effort = options.reasoningEffort;
  }
  addUnslothRequestOptions(body, options);
  const tools = openAITools(options.tools);
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = options.toolMode === "required" ? "required" : "auto";
  }

  return body;
}

/** @param {unknown} value */
export function readLocalUsageSummary(value) {
  const record = value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : {};
  const response = asRecord(record.response);
  const usageValue = record.usage ?? response?.usage;
  const usage = usageValue && typeof usageValue === "object" && !Array.isArray(usageValue)
    ? /** @type {Record<string, unknown>} */ (usageValue)
    : undefined;
  if (!usage) {
    return;
  }

  const inputTokens = readNumber(usage.input_tokens) ?? readNumber(usage.prompt_tokens);
  const outputTokens = readNumber(usage.output_tokens) ?? readNumber(usage.completion_tokens);
  const totalTokens = readNumber(usage.total_tokens);
  const reasoningTokens = readNestedNumber(usage, ["output_tokens_details", "reasoning_tokens"])
    ?? readNestedNumber(usage, ["completion_tokens_details", "reasoning_tokens"])
    ?? readNumber(usage.reasoning_tokens);
  const cachedTokens = readNestedNumber(usage, ["input_tokens_details", "cached_tokens"])
    ?? readNestedNumber(usage, ["prompt_tokens_details", "cached_tokens"])
    ?? readNumber(usage.cached_tokens);
  /** @type {LocalChatUsageSummary["cacheStatus"]} */
  let cacheStatus = "unknown";
  if (cachedTokens !== undefined) {
    cacheStatus = cachedTokens > 0 ? "hit" : "miss";
  }
  const cacheHitRatio = typeof inputTokens === "number" && typeof cachedTokens === "number" && inputTokens > 0
    ? (cachedTokens / inputTokens) * 100
    : undefined;

  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    totalTokens,
    cachedTokens,
    cacheStatus,
    cacheHitRatio,
    usageKeys: sortedKeys(usage),
    cacheFields: readNumericFieldsMatching(usage, /cache/iu)
  };
}

/**
 * @param {StreamOpenAICompatibleChatOptions} options
 */
function openAIResponsesBody(options) {
  const system = options.messages.filter((message) => message.role === "system").map((message) => localMessageText(message)).join("\n\n").trim();
  // Send only what is new when the endpoint already holds this conversation, so its resident
  // prefix survives. Falls back to the full history when no continuation is known.
  const continuation = resolveConversationContinuation(options.messages);
  const input = openAIResponsesInput(continuation ? continuation.delta : options.messages);
  /** @type {Record<string, unknown>} */
  const body = {
    model: options.model,
    input: openAIResponsesBodyInput(input),
    stream: true,
    // Continuation depends on the endpoint retaining this response.
    store: true
  };

  if (continuation) {
    body.previous_response_id = continuation.previousResponseId;
  }
  if (system) {
    body.instructions = system;
  }
  if (options.maxOutputTokens) {
    body.max_output_tokens = options.maxOutputTokens;
  }
  if (options.temperature !== undefined) {
    body.temperature = options.temperature;
  }
  if (options.reasoningEffort) {
    // Responses nests the level under `reasoning.effort`; chat-completions takes it flat.
    body.reasoning = { effort: options.reasoningEffort };
  }
  addUnslothRequestOptions(body, options);
  const tools = openAIResponseTools(options.tools);
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = options.toolMode === "required" ? "required" : "auto";
  }

  return body;
}

/**
 * @param {Record<string, unknown>} body
 * @param {StreamOpenAICompatibleChatOptions} options
 */
function addUnslothRequestOptions(body, options) {
  if (options.enableThinking !== undefined) {
    body.enable_thinking = options.enableThinking;
  }
  if (options.serverTools?.length) {
    body.enable_tools = true;
    body.enabled_tools = options.serverTools;
    if (options.serverToolSessionId) {
      body.session_id = options.serverToolSessionId;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {LocalChatProgressResponsePart | undefined}
 */
function localServerToolProgress(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const event = /** @type {Record<string, unknown>} */ (value);
  if (event.type !== "tool_result") {
    return;
  }
  let tool = "server tool";
  if (typeof event.tool === "string") {
    tool = event.tool;
  } else if (typeof event.name === "string") {
    tool = event.name;
  }
  return { type: "progress", message: `Unsloth ${tool} completed.` };
}

/**
 * The Response id from a streamed event (`response.id`) or a terminal body (`id`).
 *
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function readOpenAIResponseId(value) {
  const record = asRecord(value);
  if (!record) {
    return;
  }
  return firstString(asRecord(record.response)?.id, record.id);
}

/**
 * @param {Record<string, unknown>[]} input
 */
function openAIResponsesBodyInput(input) {
  const single = input[0];
  return input.length === 1 && single?.role === "user" && typeof single.content === "string"
    ? single.content
    : input;
}

/**
 * @param {LocalChatMessage[]} messages
 * @returns {Record<string, unknown>[]}
 */
function openAIResponsesInput(messages) {
  /** @type {Record<string, unknown>[]} */
  const input = [];
  for (const message of messages) {
    if (message.role === "system") {
      continue;
    }
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.toolCallId, output: localMessageText(message) });
      continue;
    }

    const content = openAIResponsesContent(message);
    const hasContent = Array.isArray(content) ? content.length > 0 : Boolean(content);
    if (hasContent) {
      input.push({ role: message.role === "assistant" ? "assistant" : "user", content });
    }

    for (const toolCall of message.toolCalls ?? []) {
      input.push(openAIResponseFunctionCallInputItem(toolCall));
    }
  }
  return input;
}

/**
 * @param {LocalChatMessage[]} messages
 * @returns {Record<string, unknown>[]}
 */
function openAIChatMessages(messages) {
  /** @type {Record<string, unknown>[]} */
  const openAIMessages = [];
  for (const message of messages) {
    if (message.role === "tool") {
      openAIMessages.push({ role: "tool", tool_call_id: message.toolCallId, content: localMessageText(message) });
      continue;
    }

    openAIMessages.push({
      role: message.role,
      content: openAIChatContent(message),
      ...(message.toolCalls ? { tool_calls: message.toolCalls.map((toolCall) => openAIToolCall(toolCall)) } : {})
    });
  }
  return openAIMessages;
}

/** @param {LocalChatMessage} message */
function openAIChatContent(message) {
  const images = localMessageImages(message);
  const text = localMessageText(message);
  if (images.length === 0) {
    return text;
  }

  return [
    ...(text ? [{ type: "text", text }] : []),
    ...images.map((image) => ({
      type: "image_url",
      image_url: { url: `data:${image.mimeType};base64,${image.data}` }
    }))
  ];
}

/** @param {LocalChatMessage} message */
function openAIResponsesContent(message) {
  const images = localMessageImages(message);
  const text = localMessageText(message);
  if (images.length === 0) {
    return text;
  }

  return [
    ...(text ? [{ type: message.role === "assistant" ? "output_text" : "input_text", text }] : []),
    ...images.map((image) => ({
      type: "input_image",
      image_url: `data:${image.mimeType};base64,${image.data}`
    }))
  ];
}

/** @param {import("./chat-messages.js").LocalToolCall} toolCall */
function openAIToolCall(toolCall) {
  return {
    id: toolCall.callId,
    type: "function",
    function: {
      name: toolCall.name,
      arguments: JSON.stringify(toolCall.input)
    }
  };
}

/**
 * Reasoning-effort levels the endpoint says it accepts, or `undefined` when it advertises none.
 *
 * @param {Record<string, unknown>} record
 * @param {Record<string, unknown>} detailRecord
 * @returns {string[] | undefined}
 */
function readOpenAIReasoningEffortLevels(record, detailRecord) {
  const levels = uniqueStrings([
    ...readStringArray(record.reasoning_effort_levels),
    ...readStringArray(detailRecord.reasoning_effort_levels)
  ]);
  return levels.length > 0 ? levels : undefined;
}

/** @param {LocalChatTool[] | undefined} tools */
function openAITools(tools) {
  return (tools ?? []).map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
      ...(typeof tool.strict === "boolean" ? { strict: tool.strict } : {})
    }
  }));
}

/** @param {LocalChatTool[] | undefined} tools */
function openAIResponseTools(tools) {
  return (tools ?? []).map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema ?? { type: "object", properties: {} },
    ...(typeof tool.strict === "boolean" ? { strict: tool.strict } : {})
  }));
}

/** @param {import("./chat-messages.js").LocalToolCall} toolCall */
function openAIResponseFunctionCallInputItem(toolCall) {
  return {
    type: "function_call",
    call_id: toolCall.callId,
    name: toolCall.name,
    arguments: JSON.stringify(toolCall.input)
  };
}

/**
 * @param {unknown} value
 * @param {unknown} [details]
 * @param {Record<string, unknown> | undefined} [props]
 * @returns {LocalModelSummary | undefined}
 */
function openAIModelSummary(value, details, props) {
  const record = asRecord(value);
  if (!record) {
    return;
  }

  const detailRecord = asRecord(details) ?? {};
  const detailDetails = asRecord(detailRecord.details) ?? {};
  const defaultGenerationSettings = asRecord(props?.default_generation_settings) ?? {};
  const meta = asRecord(record.meta) ?? asRecord(detailRecord.meta) ?? {};
  const architecture = asRecord(record.architecture) ?? asRecord(detailRecord.architecture) ?? {};
  const capabilities = uniqueStrings([
    ...readStringArray(record.capabilities),
    ...readStringArray(detailRecord.capabilities),
    ...readStringArray(detailDetails.capabilities)
  ]);
  const inputModalities = uniqueStrings([
    ...readStringArray(record.input_modalities),
    ...readStringArray(detailRecord.input_modalities),
    ...readStringArray(architecture.input_modalities)
  ]);
  const outputModalities = uniqueStrings([
    ...readStringArray(record.output_modalities),
    ...readStringArray(detailRecord.output_modalities),
    ...readStringArray(architecture.output_modalities)
  ]);
  const id = firstString(record.id, record.model, detailRecord.model, detailRecord.id, detailRecord.name);
  if (!id) {
    return;
  }
  const modelId = modelIdentifierDisplayName(id);
  const modelName = modelIdentifierDisplayName(firstString(detailRecord.name, detailRecord.model, record.name, id) ?? id);
  const reasoningEfforts = readOpenAIReasoningEffortLevels(record, detailRecord);

  return {
    id: modelId,
    name: modelName,
    family: firstString(detailDetails.family, record.owned_by, detailRecord.owned_by),
    detail: openAIModelDetail(record, detailRecord, capabilities, inputModalities, outputModalities),
    contextWindow: readNumber(record.max_context_length)
      ?? readNumber(record.context_length)
      ?? readNumber(meta.n_ctx)
      ?? readNumber(defaultGenerationSettings.n_ctx)
      ?? readNumber(meta.n_ctx_train),
    vision: readOpenAIVisionCapability(record, detailRecord, props, capabilities, inputModalities),
    toolCalling: readOpenAIToolCallingCapability(record, detailRecord, props, capabilities),
    // Omitted rather than set undefined, so summaries from endpoints that advertise nothing keep
    // the shape they had before.
    ...(reasoningEfforts ? { reasoningEfforts } : {})
  };
}

/**
 * @param {Record<string, unknown>} record
 * @param {Record<string, unknown>} detailRecord
 * @param {string[]} capabilities
 * @param {string[]} inputModalities
 * @param {string[]} outputModalities
 */
function openAIModelDetail(record, detailRecord, capabilities, inputModalities, outputModalities) {
  const parts = [];
  const owner = firstString(record.owned_by, detailRecord.owned_by);
  if (owner) {
    parts.push(owner);
  }
  if (inputModalities.length > 0) {
    parts.push(`input: ${inputModalities.join(", ")}`);
  }
  if (outputModalities.length > 0) {
    parts.push(`output: ${outputModalities.join(", ")}`);
  }
  if (inputModalities.length === 0 && outputModalities.length === 0 && capabilities.length > 0) {
    parts.push(capabilities.join(", "));
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * @param {Record<string, unknown>} record
 * @param {Record<string, unknown>} detailRecord
 * @param {Record<string, unknown> | undefined} props
 * @param {string[]} capabilities
 * @param {string[]} inputModalities
 */
function readOpenAIVisionCapability(record, detailRecord, props, capabilities, inputModalities) {
  return readBoolean(record.vision)
    ?? readBoolean(record.image_input)
    ?? readBoolean(detailRecord.vision)
    ?? readBoolean(detailRecord.image_input)
    ?? (hasAnyValue(capabilities, ["image", "multimodal", "vision"]) || hasAnyValue(inputModalities, ["image", "vision"]) ? true : undefined)
    ?? readBoolean(asRecord(props?.modalities)?.vision);
}

/**
 * @param {Record<string, unknown>} record
 * @param {Record<string, unknown>} detailRecord
 * @param {Record<string, unknown> | undefined} props
 * @param {string[]} capabilities
 */
function readOpenAIToolCallingCapability(record, detailRecord, props, capabilities) {
  const chatTemplateCaps = asRecord(props?.chat_template_caps) ?? {};
  return readBoolean(record.tool_calling)
    ?? readBoolean(record.toolCalling)
    ?? readBoolean(detailRecord.tool_calling)
    ?? readBoolean(detailRecord.toolCalling)
    ?? (hasAnyValue(capabilities, ["function_calling", "function-calling", "tool_calling", "tool-calling", "tools"]) ? true : undefined)
    ?? readBooleanUnion(chatTemplateCaps.supports_tools, chatTemplateCaps.supports_tool_calls, chatTemplateCaps.supports_object_arguments);
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown> | undefined}
 */
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : undefined;
}

/** @param {string} value */
function modelIdentifierDisplayName(value) {
  return pathFileNameFromModelIdentifier(value) ?? value;
}

/** @param {string} value */
function pathFileNameFromModelIdentifier(value) {
  const trimmed = value.trim().replaceAll(/[\\/]+$/gu, "");
  if (!trimmed || !isPathLikeModelIdentifier(trimmed)) {
    return;
  }

  const segments = trimmed.split(/[\\/]+/u);
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const fileName = segments[index];
    if (fileName && fileName !== "." && fileName !== "..") {
      return fileName;
    }
  }
}

/** @param {string} value */
function isPathLikeModelIdentifier(value) {
  return WINDOWS_PATH_PREFIX.test(value) || POSIX_PATH_PREFIX.test(value) || value.includes("\\");
}

/** @param {unknown[]} values */
function firstString(...values) {
  return values.find((value) => typeof value === "string" && value.trim())?.toString();
}

/** @param {unknown} value */
function readStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : [];
}

/** @param {string[]} values */
function uniqueStrings(values) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * @param {string[]} values
 * @param {string[]} expected
 */
function hasAnyValue(values, expected) {
  const normalized = new Set(values.map((value) => value.toLowerCase()));
  return expected.some((value) => normalized.has(value));
}

/** @param {unknown} body */
export function readOpenAIChatCompletionDelta(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const choices = /** @type {{ choices?: unknown }} */ (body).choices;
  if (!Array.isArray(choices)) {
    return "";
  }
  const first = choices[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    return "";
  }
  const delta = /** @type {{ delta?: unknown }} */ (first).delta;
  if (!delta || typeof delta !== "object" || Array.isArray(delta)) {
    return "";
  }
  const content = /** @type {{ content?: unknown }} */ (delta).content;
  return typeof content === "string" ? content : "";
}

/** @param {unknown} body */
export function readOpenAIChatCompletionReasoningDelta(body) {
  const delta = firstOpenAIChatChoiceDelta(body);
  return textFromKnownReasoningFields(delta);
}

/** @param {unknown} body */
function readOpenAIChatCompletionReasoningText(body) {
  const message = firstOpenAIChatChoiceMessage(body);
  return textFromKnownReasoningFields(message);
}

/** @param {unknown} body */
function firstOpenAIChatChoiceDelta(body) {
  const first = firstOpenAIChoice(body);
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    return;
  }
  const delta = /** @type {{ delta?: unknown }} */ (first).delta;
  return delta && typeof delta === "object" && !Array.isArray(delta) ? /** @type {Record<string, unknown>} */ (delta) : undefined;
}

/** @param {unknown} body */
function firstOpenAIChatChoiceMessage(body) {
  const first = firstOpenAIChoice(body);
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    return;
  }
  const message = /** @type {{ message?: unknown }} */ (first).message;
  return message && typeof message === "object" && !Array.isArray(message) ? /** @type {Record<string, unknown>} */ (message) : undefined;
}

/** @param {unknown} body */
function firstOpenAIChoice(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return;
  }
  const choices = /** @type {{ choices?: unknown }} */ (body).choices;
  return Array.isArray(choices) ? choices[0] : undefined;
}

/** @param {unknown} body */
function readOpenAIChatCompletionText(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const choices = /** @type {{ choices?: unknown }} */ (body).choices;
  if (!Array.isArray(choices)) {
    return "";
  }
  const first = choices[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    return "";
  }
  const message = /** @type {{ message?: unknown }} */ (first).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return "";
  }
  const content = /** @type {{ content?: unknown }} */ (message).content;
  return typeof content === "string" ? content : "";
}

/**
 * @param {unknown} body
 * @returns {LocalChatToolCallResponsePart[]}
 */
function readOpenAIChatCompletionToolCalls(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const choices = /** @type {{ choices?: unknown }} */ (body).choices;
  if (!Array.isArray(choices)) {
    return [];
  }
  const first = choices[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    return [];
  }
  const message = /** @type {{ message?: unknown }} */ (first).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return [];
  }
  const toolCalls = /** @type {{ tool_calls?: unknown }} */ (message).tool_calls;
  return Array.isArray(toolCalls) ? toolCalls.map((toolCall) => localToolCallFromOpenAIToolCall(toolCall)).filter((toolCall) => toolCall !== undefined) : [];
}

function createOpenAIToolCallBuilder() {
  /** @type {Map<number, { callId: string, name: string, argumentsText: string }>} */
  const calls = new Map();
  return {
    /**
     * @param {unknown} event
     * @returns {LocalChatToolCallProgressPart[]}
     */
    capture(event) {
      if (!event || typeof event !== "object" || Array.isArray(event)) {
        return [];
      }
      const choices = /** @type {{ choices?: unknown }} */ (event).choices;
      if (!Array.isArray(choices)) {
        return [];
      }
      const first = choices[0];
      if (!first || typeof first !== "object" || Array.isArray(first)) {
        return [];
      }
      const delta = /** @type {{ delta?: unknown }} */ (first).delta;
      if (!delta || typeof delta !== "object" || Array.isArray(delta)) {
        return [];
      }
      const toolCalls = /** @type {{ tool_calls?: unknown }} */ (delta).tool_calls;
      if (!Array.isArray(toolCalls)) {
        return [];
      }
      /** @type {LocalChatToolCallProgressPart[]} */
      const progress = [];
      for (const toolCall of toolCalls) {
        const item = captureOpenAIToolCallDelta(calls, toolCall);
        if (item) {
          progress.push(item);
        }
      }
      return progress;
    },
    toolCalls() {
      return [...calls.values()].map((toolCall) => localToolCallFromAccumulatedOpenAIToolCall(toolCall)).filter((toolCall) => toolCall !== undefined);
    }
  };
}

/**
 * @param {Map<number, { callId: string, name: string, argumentsText: string }>} calls
 * @param {unknown} delta
 * @returns {LocalChatToolCallProgressPart | undefined}
 */
function captureOpenAIToolCallDelta(calls, delta) {
  if (!delta || typeof delta !== "object" || Array.isArray(delta)) {
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (delta);
  const index = typeof record.index === "number" ? record.index : calls.size;
  const current = calls.get(index) ?? { callId: "", name: "", argumentsText: "" };
  if (typeof record.id === "string") {
    current.callId = record.id;
  }
  const fn = record.function;
  if (fn && typeof fn === "object" && !Array.isArray(fn)) {
    const functionRecord = /** @type {Record<string, unknown>} */ (fn);
    if (typeof functionRecord.name === "string") {
      current.name += functionRecord.name;
    }
    if (typeof functionRecord.arguments === "string") {
      current.argumentsText += functionRecord.arguments;
    }
  }
  calls.set(index, current);
  return current.callId && current.name
    ? { type: "toolCallProgress", callId: current.callId, name: current.name, argumentsText: current.argumentsText }
    : undefined;
}

/**
 * @param {number} unproductiveEvents
 * @param {string} endpoint
 */
function assertProductiveOpenAIStream(unproductiveEvents, endpoint) {
  if (unproductiveEvents < OPENAI_UNPRODUCTIVE_STREAM_EVENT_LIMIT) {
    return;
  }
  throw new Error(`OpenAI-compatible ${endpoint} stream produced ${unproductiveEvents} consecutive events without visible text, reasoning, or tool-call progress.`);
}

/** @param {unknown} value */
function localToolCallFromOpenAIToolCall(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const fn = record.function;
  if (!fn || typeof fn !== "object" || Array.isArray(fn)) {
    return;
  }
  const functionRecord = /** @type {Record<string, unknown>} */ (fn);
  return localToolCallFromAccumulatedOpenAIToolCall({
    callId: typeof record.id === "string" ? record.id : "",
    name: typeof functionRecord.name === "string" ? functionRecord.name : "",
    argumentsText: typeof functionRecord.arguments === "string" ? functionRecord.arguments : ""
  });
}

/**
 * @param {unknown} body
 * @returns {LocalChatToolCallResponsePart[]}
 */
function readOpenAIResponseToolCalls(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const output = /** @type {{ output?: unknown }} */ (body).output;
  return Array.isArray(output) ? output.map((item) => localToolCallFromOpenAIResponseFunctionCall(item)).filter((toolCall) => toolCall !== undefined) : [];
}

function createOpenAIResponseToolCallBuilder() {
  /** @type {Set<string>} */
  const emitted = new Set();
  /** @type {Map<string, { callId: string, name: string, argumentsText: string }>} */
  const progressByItemId = new Map();
  return {
    /**
     * @param {unknown} event
     * @returns {LocalChatToolCallProgressPart | undefined}
     */
    captureProgress(event) {
      return openAIResponseToolCallProgressFromEvent(progressByItemId, event);
    },
    /**
     * @param {unknown} event
     * @returns {LocalChatToolCallResponsePart | undefined}
     */
    capture(event) {
      const toolCall = localToolCallFromOpenAIResponseEvent(event, progressByItemId);
      if (!toolCall || emitted.has(toolCall.callId)) {
        return;
      }
      emitted.add(toolCall.callId);
      return toolCall;
    },
    /**
     * @param {unknown} response
     * @returns {LocalChatToolCallResponsePart[]}
     */
    captureCompleted(response) {
      return readOpenAIResponseToolCalls(response).filter((toolCall) => {
        if (emitted.has(toolCall.callId)) {
          return false;
        }
        emitted.add(toolCall.callId);
        return true;
      });
    }
  };
}

/**
 * @param {Map<string, { callId: string, name: string, argumentsText: string }>} progressByItemId
 * @param {unknown} event
 * @returns {LocalChatToolCallProgressPart | undefined}
 */
function openAIResponseToolCallProgressFromEvent(progressByItemId, event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (event);
  if (record.type === "response.output_item.added" && record.item && typeof record.item === "object" && !Array.isArray(record.item)) {
    const item = /** @type {Record<string, unknown>} */ (record.item);
    if (item.type !== "function_call") {
      return;
    }
    const itemId = readFirstStringField(item, ["id"]);
    const callId = readFirstStringField(item, ["call_id", "id"]);
    const name = readFirstStringField(item, ["name"]);
    if (!itemId || !callId || !name) {
      return;
    }
    const progress = { callId, name, argumentsText: "" };
    progressByItemId.set(itemId, progress);
    return { type: "toolCallProgress", ...progress };
  }

  if (record.type !== "response.function_call_arguments.delta") {
    return;
  }
  const itemId = readFirstStringField(record, ["item_id"]);
  const delta = readFirstStringField(record, ["delta"]);
  if (!itemId || delta === undefined) {
    return;
  }
  const progress = progressByItemId.get(itemId);
  if (!progress) {
    return;
  }
  progress.argumentsText += delta;
  return { type: "toolCallProgress", ...progress };
}

/**
 * @param {unknown} event
 * @param {Map<string, { callId: string, name: string, argumentsText: string }>} progressByItemId
 */
function localToolCallFromOpenAIResponseEvent(event, progressByItemId) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (event);
  if (record.type === "response.output_item.done") {
    return localToolCallFromOpenAIResponseFunctionCall(record.item);
  }
  if (record.type === "response.function_call_arguments.done") {
    const progress = progressByItemId.get(readFirstStringField(record, ["item_id"]));
    return localToolCallFromAccumulatedOpenAIToolCall({
      callId: readFirstStringField(record, ["call_id", "id"]) || progress?.callId || "",
      name: readFirstStringField(record, ["name"]) || progress?.name || "",
      argumentsText: readFirstStringField(record, ["arguments"]) || progress?.argumentsText || ""
    });
  }
}

/** @param {unknown} value */
function localToolCallFromOpenAIResponseFunctionCall(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  if (record.type !== "function_call" && record.type !== "response.function_call_arguments.done") {
    return;
  }
  const callId = readFirstStringField(record, ["call_id", "id"]);
  const name = readFirstStringField(record, ["name"]);
  const argumentsText = readFirstStringField(record, ["arguments"]);
  return localToolCallFromAccumulatedOpenAIToolCall({ callId, name, argumentsText });
}

/** @param {{ callId: string, name: string, argumentsText: string }} toolCall */
function localToolCallFromAccumulatedOpenAIToolCall(toolCall) {
  if (!toolCall.callId || !toolCall.name) {
    return;
  }
  return {
    type: /** @type {const} */ ("toolCall"),
    callId: toolCall.callId,
    name: toolCall.name,
    input: parseToolCallInput(toolCall.argumentsText)
  };
}

/** @param {string} text */
function parseToolCallInput(text) {
  if (!text.trim()) {
    return {};
  }

  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Local tool call arguments must be a JSON object.");
  }

  return /** @type {Record<string, unknown>} */ (parsed);
}

/** @param {unknown} body */
export function readOpenAIResponseDelta(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (body);
  if (record.type === "response.output_text.delta" && typeof record.delta === "string") {
    return record.delta;
  }
  if (typeof record.output_text_delta === "string") {
    return record.output_text_delta;
  }
  return "";
}

/** @param {unknown} body */
export function readOpenAIResponseReasoningDelta(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (body);
  if ((record.type === "response.reasoning_summary_text.delta" || record.type === "response.reasoning_text.delta") && typeof record.delta === "string") {
    return record.delta;
  }
  return textFromKnownReasoningFields(record);
}

/** @param {unknown} body */
function readOpenAIResponseReasoningText(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (body);
  const direct = textFromKnownReasoningFields(record);
  if (direct) {
    return direct;
  }
  if (Array.isArray(record.output)) {
    return record.output.map((item) => outputReasoningTextFromResponseOutputItem(item)).filter(Boolean).join("\n\n");
  }
  return "";
}

/** @param {unknown} item */
function outputReasoningTextFromResponseOutputItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (item);
  if (record.type !== "reasoning") {
    return "";
  }
  const direct = textFromKnownReasoningFields(record);
  if (direct) {
    return direct;
  }
  if (Array.isArray(record.summary)) {
    return record.summary.map((summary) => {
      if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
        return "";
      }
      const summaryRecord = /** @type {Record<string, unknown>} */ (summary);
      return typeof summaryRecord.text === "string" ? summaryRecord.text : "";
    }).filter(Boolean).join("\n\n");
  }
  return "";
}

/** @param {Record<string, unknown> | undefined} record */
function textFromKnownReasoningFields(record) {
  if (!record) {
    return "";
  }
  return readFirstStringField(record, ["reasoning_content", "reasoning", "thinking", "thoughts", "reasoning_text", "reasoning_summary"]);
}

/**
 * @param {Record<string, unknown>} record
 * @param {string[]} fields
 */
function readFirstStringField(record, fields) {
  for (const field of fields) {
    if (typeof record[field] === "string") {
      return record[field];
    }
  }
  return "";
}

/** @param {unknown} body */
function readOpenAIResponseText(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (body);
  if (typeof record.output_text === "string") {
    return record.output_text;
  }
  if (Array.isArray(record.output)) {
    return record.output.map((item) => outputTextFromResponseOutputItem(item)).filter(Boolean).join("\n\n");
  }
  return "";
}

/** @param {unknown} item */
function outputTextFromResponseOutputItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return "";
  }
  const record = /** @type {Record<string, unknown>} */ (item);
  if (record.type === "message" && Array.isArray(record.content)) {
    return record.content.map((content) => {
      if (!content || typeof content !== "object" || Array.isArray(content)) {
        return "";
      }
      const contentRecord = /** @type {Record<string, unknown>} */ (content);
      return typeof contentRecord.text === "string" ? contentRecord.text : "";
    }).filter(Boolean).join("\n\n");
  }
  return "";
}

/** @param {Response} response */
function isEventStreamResponse(response) {
  return response.headers.get("content-type")?.includes("text/event-stream") ?? false;
}

/** @param {unknown} value */
function readNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * @param {Record<string, unknown>} value
 * @param {string[]} path
 */
function readNestedNumber(value, path) {
  let current = /** @type {unknown} */ (value);
  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return;
    }
    current = /** @type {Record<string, unknown>} */ (current)[key];
  }
  return readNumber(current);
}

/** @param {Record<string, unknown>} value */
function sortedKeys(value) {
  // eslint-disable-next-line unicorn/no-array-sort -- Locopi targets ES2022 while preserving deterministic diagnostics.
  return Object.keys(value).sort((left, right) => left.localeCompare(right));
}

/**
 * @param {Record<string, unknown>} value
 * @param {RegExp} keyPattern
 */
function readNumericFieldsMatching(value, keyPattern) {
  return sortedKeys(value)
    .filter((key) => keyPattern.test(key) && typeof value[key] === "number")
    .map((key) => `${key}:${value[key]}`);
}

/** @param {unknown} value */
function readBoolean(value) {
  return typeof value === "boolean" ? value : undefined;
}

/** @param {unknown[]} values */
function readBooleanUnion(...values) {
  const booleans = values.map((value) => readBoolean(value)).filter((value) => value !== undefined);
  if (booleans.includes(true)) {
    return true;
  }
  return booleans.length > 0 ? false : undefined;
}
