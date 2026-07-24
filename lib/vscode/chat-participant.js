import { streamLocalChatParts } from "../local-api/client.js";
import { localMessagesFromChatContext } from "../local-api/chat-messages.js";
import { abortIfCancellationRequested, abortSignalFromCancellationToken } from "./cancellation.js";
import { locopiProviderBaseUrl, resolveChatInstructions, resolveVscodeLanguageModelTools } from "./configuration.js";
import { logLocopiFailureDiagnostics, logLocopiRawToolCallViolation, logLocopiRequestComplete, logLocopiRequestDiagnostics, logLocopiStreamDeltaDiagnostics, noopLocopiLogger } from "./diagnostics.js";
import { formatLocopiErrorMessage } from "./errors.js";
import { emptyLocalResponseText, LOCOPI_LANGUAGE_MODEL_VENDOR } from "./language-model-provider.js";
import { readLocopiRuntime } from "./runtime.js";
import { languageModelQualifiedName, localToolsFromVscodeTools, stripUnsupportedLocalToolSchemaMetadata, withDefaultRunSubagentToolModel, withOptionalNullToolArgumentsRemoved } from "./tool-bridge.js";
import { createLocopiEditToolProgressReporter } from "./tool-progress.js";

const MAX_CHAT_TOOL_FOLLOW_UPS = 8;

/**
 * @typedef {object} VscodeChatApi
 * @property {{ createChatParticipant(id: string, handler: import("vscode").ChatRequestHandler): { dispose(): void, iconPath?: unknown } }} chat
 * @property {{ tools: readonly import("vscode").LanguageModelToolInformation[], invokeTool(name: string, options: import("vscode").LanguageModelToolInvocationOptions<object>, token?: import("vscode").CancellationToken): Thenable<import("vscode").LanguageModelToolResult> }} lm
 * @property {{ new(value: string, id?: string, metadata?: Record<string, unknown>): unknown }} [ChatResponseThinkingProgressPart]
 */

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {VscodeChatApi & import("./language-model-provider.js").VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiChatParticipant(context, vscode, options = {}) {
  const logger = options.logger ?? noopLocopiLogger;
  const participant = vscode.chat.createChatParticipant("locopi.chat", createLocopiChatRequestHandler(context, vscode, { logger }));
  context.subscriptions.push(participant);
}

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 * @param {VscodeChatApi & import("./language-model-provider.js").VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 * @returns {import("vscode").ChatRequestHandler}
 */
export function createLocopiChatRequestHandler(context, vscode, options = {}) {
  const logger = options.logger ?? noopLocopiLogger;
  return async (request, chatContext, stream, token) => {
    const abort = abortSignalFromCancellationToken(token);
    /** @type {import("./configuration.js").LocopiDebugLevel} */
    let debugLevel = "off";
    try {
      const runtime = await readLocopiRuntime(context, vscode);
      debugLevel = runtime.configuration.debugLevel;
      const instructions = resolveChatInstructions(undefined, runtime.configuration);
      const messages = localMessagesFromChatContext(
        chatContext,
        request.prompt,
        instructions
      );
      const replayStart = messages.length;
      const requestModel = chatParticipantModelForRequest(request, runtime.configuration);
      const previousServerState = runtime.configuration.lmstudioStatefulChat ? chatServerState(chatContext, runtime, requestModel) : undefined;
      /** @type {{ source: "chat", model: string, chunks: number, bytes: number, toolCalls: number, responseId?: string }} */
      const state = { source: "chat", model: requestModel, chunks: 0, bytes: 0, toolCalls: 0 };
      const userTools = resolveVscodeLanguageModelTools(languageModelToolsFromChatRequest(request, vscode), runtime.configuration);
      const strippedToolSchemaMetadata = stripUnsupportedLocalToolSchemaMetadata(userTools);
      if (strippedToolSchemaMetadata > 0) {
        logger.info(`VS Code tool schema metadata stripped before local request. source=chat count=${strippedToolSchemaMetadata}`);
      }
      const tools = localToolsFromVscodeTools(userTools, { strict: runtime.configuration.toolStrict });
      logLocopiRequestDiagnostics(logger, runtime.configuration.debugLevel, messages, {
        source: "chat",
        provider: runtime.configuration.provider,
        model: requestModel,
        baseUrl: locopiProviderBaseUrl(runtime.configuration),
        endpoint: runtime.configuration.provider === "openai-compatible" ? runtime.configuration.openaiEndpoint : undefined,
        instructionsMode: runtime.configuration.chatInstructionsPlacement,
        resolvedInstructions: instructions,
        offeredTools: userTools.length,
        localTools: tools.length,
        toolMode: userTools.length > 0 ? "required" : "auto",
        toolNames: tools.map((tool) => tool.name)
      });

      await streamChatWithToolFollowUps({
        runtime,
        messages,
        request,
        stream,
        token,
        vscode,
        model: requestModel,
        state,
        previousResponseId: previousServerState,
        logger,
        abort,
        tools,
        userTools,
        defaultSubagentModel: chatRequestLanguageModelQualifiedName(request, requestModel)
      });
      if (state.chunks === 0) {
        const fallbackText = emptyLocalResponseText(messages);
        state.chunks = 1;
        state.bytes = fallbackText.length;
        logger.info(`Local model returned an empty response. source=chat model=${requestModel}`);
        stream.markdown(fallbackText);
      }
      logLocopiRequestComplete(logger, runtime.configuration.debugLevel, state);
      return { metadata: {
        locopiReplay: chatReplayMessages(messages.slice(replayStart)),
        ...(runtime.configuration.lmstudioStatefulChat && state.responseId ? { locopiServerState: { provider: runtime.configuration.provider, baseUrl: runtime.configuration.baseUrl, model: requestModel, responseId: state.responseId } } : {})
      } };
    } catch (error) {
      logLocopiFailureDiagnostics(logger, debugLevel, error instanceof Error ? error : String(error));
      stream.markdown(formatLocopiErrorMessage(error));
      return {};
    } finally {
      abort.dispose();
    }
  };
}

/**
 * @param {import("vscode").ChatContext} chatContext
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {string} model
 */
function chatServerState(chatContext, runtime, model) {
  for (let index = chatContext.history.length - 1; index >= 0; index -= 1) {
    const turn = chatContext.history[index];
    if (!turn) {
      continue;
    }
    if (!("result" in turn)) {
      continue;
    }
    const metadata = turn.result?.metadata;
    const value = metadata && typeof metadata === "object" ? metadata.locopiServerState : undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const state = /** @type {Record<string, unknown>} */ (value);
    if (state.provider === runtime.configuration.provider && state.baseUrl === runtime.configuration.baseUrl && state.model === model && typeof state.responseId === "string") {
      return state.responseId;
    }
  }
}

/**
 * @param {import("vscode").ChatRequest} request
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 */
export function chatParticipantModelForRequest(request, configuration) {
  if (configuration.chatParticipantModelSource === "configured") {
    return configuration.model;
  }

  return request.model?.vendor === LOCOPI_LANGUAGE_MODEL_VENDOR && request.model.id
    ? request.model.id
    : configuration.model;
}

/**
 * @param {{ runtime: import("./runtime.js").LocopiRuntime, messages: import("../local-api/chat-messages.js").LocalChatMessage[], request: import("vscode").ChatRequest, stream: import("vscode").ChatResponseStream, token: import("vscode").CancellationToken, vscode: VscodeChatApi, model: string, state: { source: "chat", model: string, chunks: number, bytes: number, toolCalls: number, responseId?: string }, previousResponseId?: string, logger: import("./diagnostics.js").LocopiLogger, abort: import("./cancellation.js").AbortSignalRegistration, tools: import("../local-api/openai-compatible.js").LocalChatTool[], userTools: readonly import("vscode").LanguageModelToolInformation[], defaultSubagentModel: string | undefined }} options
 */
async function streamChatWithToolFollowUps(options) {
  let followUpCount = 0;
  const reasoningProgress = createChatReasoningProgressReporter(options.stream, options.vscode, options.logger);
  while (followUpCount <= MAX_CHAT_TOOL_FOLLOW_UPS) {
    /** @type {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart[]} */
    const toolCalls = [];
    const editToolProgress = createLocopiEditToolProgressReporter({
      editProgressIntervalMs: options.runtime.configuration.editProgressIntervalMs,
      report(message) {
        options.stream.progress?.(message);
      }
    });
    const toolMode = followUpCount === 0 && options.userTools.length > 0 ? "required" : "auto";
    try {
      for await (const part of streamLocalChatParts(options.runtime, options.messages, options.model, {
        signal: options.abort.signal,
        tools: options.tools,
        toolMode,
        previousResponseId: followUpCount === 0 ? options.previousResponseId : undefined,
        store: options.runtime.configuration.lmstudioStatefulChat,
        onRawToolCallViolation: (violation) => logLocopiRawToolCallViolation(options.logger, {
          source: options.state.source,
          model: options.model,
          violation
        })
      })) {
        if (abortIfCancellationRequested(options.abort, options.token)) {
          return;
        }
        if (part.type === "usage") {
          continue;
        }
        if (part.type === "metadata") {
          options.state.responseId = part.responseId;
          continue;
        }
        if (part.type === "progress") {
          options.stream.progress?.(part.message);
          continue;
        }
        if (part.type === "toolCallProgress") {
          editToolProgress.accept(part);
          continue;
        }
        if (part.type === "reasoning") {
          options.state.chunks += 1;
          options.state.bytes += part.text.length;
          logLocopiStreamDeltaDiagnostics(options.logger, options.runtime.configuration.debugLevel, part.text, options.state);
          reasoningProgress.report(part.text);
          continue;
        }
        if (part.type === "toolCall") {
          reasoningProgress.finish();
          const prunedToolCall = withOptionalNullToolArgumentsRemoved(part, options.userTools);
          const toolCall = withDefaultRunSubagentToolModel(prunedToolCall, options.defaultSubagentModel);
          editToolProgress.finish(toolCall);
          toolCalls.push(toolCall);
          options.state.toolCalls += 1;
          continue;
        }
        reasoningProgress.finish();
        emitChatTextPart(options, part.text);
      }
    } finally {
      editToolProgress.dispose();
      reasoningProgress.finish();
    }

    if (toolCalls.length === 0) {
      reasoningProgress.finish();
      return;
    }

    followUpCount += 1;
    if (followUpCount > MAX_CHAT_TOOL_FOLLOW_UPS) {
      throw new Error(`Local chat tool follow-up limit exceeded (${MAX_CHAT_TOOL_FOLLOW_UPS}).`);
    }

    options.messages.push({ role: "assistant", content: "", toolCalls: toolCalls.map((toolCall) => ({ callId: toolCall.callId, name: toolCall.name, input: toolCall.input })) });
    for (const toolCall of toolCalls) {
      if (abortIfCancellationRequested(options.abort, options.token)) {
        return;
      }
      options.stream.progress?.(`Running ${toolCall.name}.`);
      const result = await options.vscode.lm.invokeTool(toolCall.name, {
        toolInvocationToken: options.request.toolInvocationToken,
        input: toolCall.input
      }, options.token);
      options.messages.push({ role: "tool", toolCallId: toolCall.callId, content: textFromToolResult(result) });
    }
  }
}

/**
 * @param {import("vscode").ChatResponseStream} stream
 * @param {Pick<VscodeChatApi, "ChatResponseThinkingProgressPart">} vscode
 * @param {import("./diagnostics.js").LocopiLogger} logger
 */
function createChatReasoningProgressReporter(stream, vscode, logger) {
  let nativeOpen = false;
  /** @type {{ new(value: string, id?: string, metadata?: Record<string, unknown>): unknown } | undefined} */
  let NativeThinkingPart;
  try {
    NativeThinkingPart = vscode.ChatResponseThinkingProgressPart;
  } catch (error) {
    logger.info(`Locopi native Chat thinking parts are unavailable; using markdown fallback. error=${error instanceof Error ? error.message : String(error)}`);
  }

  /**
   * @param {string} value
   * @param {string} [id]
   * @param {Record<string, unknown>} [metadata]
   */
  const reportNativePart = (value, id, metadata) => {
    if (!NativeThinkingPart) {
      return false;
    }
    try {
      stream.push(/** @type {import("vscode").ChatResponsePart} */ (new NativeThinkingPart(value, id, metadata)));
      return true;
    } catch (error) {
      NativeThinkingPart = undefined;
      logger.info(`Locopi native Chat thinking parts are unavailable; using markdown fallback. error=${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  return {
    /** @param {string} text */
    report(text) {
      if (!text) {
        return;
      }
      if (reportNativePart(text)) {
        nativeOpen = true;
        return;
      }
      stream.markdown(text);
    },
    finish() {
      if (nativeOpen && NativeThinkingPart) {
        reportNativePart("", "", { vscode_reasoning_done: true });
      }
      nativeOpen = false;
    }
  };
}

/** @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages */
function chatReplayMessages(messages) {
  return messages.filter((message) => message.role === "tool" || (message.role === "assistant" && message.toolCalls?.length));
}

/**
 * @param {{ stream: import("vscode").ChatResponseStream, state: { source: "chat", model: string, chunks: number, bytes: number }, logger: import("./diagnostics.js").LocopiLogger, runtime: import("./runtime.js").LocopiRuntime }} options
 * @param {string} text
 */
function emitChatTextPart(options, text) {
  if (!text) {
    return;
  }
  options.state.chunks += 1;
  options.state.bytes += text.length;
  logLocopiStreamDeltaDiagnostics(options.logger, options.runtime.configuration.debugLevel, text, options.state);
  options.stream.markdown(text);
}

/**
 * @param {import("vscode").ChatRequest} request
 * @param {Pick<VscodeChatApi, "lm">} vscode
 */
function languageModelToolsFromChatRequest(request, vscode) {
  if (!request.toolReferences || request.toolReferences.length === 0) {
    return [];
  }

  const requestedNames = new Set(request.toolReferences.map((toolReference) => toolReference.name));
  return vscode.lm.tools.filter((tool) => requestedNames.has(tool.name));
}

/**
 * @param {import("vscode").ChatRequest} request
 * @param {string} fallbackModelId
 */
function chatRequestLanguageModelQualifiedName(request, fallbackModelId) {
  const requestModel = request.model?.vendor === LOCOPI_LANGUAGE_MODEL_VENDOR
    ? request.model
    : { id: fallbackModelId, name: fallbackModelId };
  return languageModelQualifiedName(requestModel, LOCOPI_LANGUAGE_MODEL_VENDOR);
}

/** @param {import("vscode").LanguageModelToolResult} result */
function textFromToolResult(result) {
  return result.content.map((part) => textFromToolResultPart(part)).filter(Boolean).join("\n\n").trim();
}

/** @param {import("vscode").LanguageModelToolResult["content"][number]} part */
function textFromToolResultPart(part) {
  if (!part || typeof part !== "object") {
    return "";
  }
  if ("value" in part && typeof part.value === "string") {
    return part.value;
  }
  if ("data" in part && "mimeType" in part && part.data instanceof Uint8Array) {
    const mimeType = typeof part.mimeType === "string" ? part.mimeType : "";
    if (mimeType.startsWith("text/") || mimeType.includes("json")) {
      return new TextDecoder().decode(part.data);
    }
  }
  return "";
}
