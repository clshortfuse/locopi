import { streamLocalChatParts } from "../local-api/client.js";
import { createLocopiChatReplayMetadata, localMessagesFromChatContext } from "../local-api/chat-messages.js";
import { localToolResultText } from "../local-api/tool-results.js";
import { locopiHiddenProgressMetadata } from "../local-api/visible-text.js";
import { abortIfCancellationRequested, abortSignalFromCancellationToken, VSCODE_CANCELLATION_MESSAGE } from "./cancellation.js";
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
      throwIfChatCancellationRequested(abort, token);
      if (!request.prompt.trim()) {
        stream.markdown("Send a prompt to Locopi.");
        return {};
      }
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
      /** @type {{ source: "chat", model: string, chunks: number, bytes: number, toolCalls: number, visibleText: string, responseId?: string }} */
      const state = { source: "chat", model: requestModel, chunks: 0, bytes: 0, toolCalls: 0, visibleText: "" };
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
      throwIfChatCancellationRequested(abort, token);
      if (state.chunks === 0) {
        const fallbackText = emptyLocalResponseText(messages);
        state.chunks = 1;
        state.bytes = fallbackText.length;
        logger.info(`Local model returned an empty response. source=chat model=${requestModel}`);
        stream.markdown(fallbackText);
      }
      logLocopiRequestComplete(logger, runtime.configuration.debugLevel, state);
      return { metadata: {
        locopiReplay: createLocopiChatReplayMetadata(messages.slice(replayStart), state.visibleText),
        ...(runtime.configuration.lmstudioStatefulChat && state.responseId ? { locopiServerState: { version: 1, provider: runtime.configuration.provider, baseUrl: runtime.configuration.baseUrl, model: requestModel, responseId: state.responseId } } : {})
      } };
    } catch (error) {
      if (abort.signal.aborted) {
        logger.info("VS Code cancelled the Locopi chat request.");
      } else {
        logLocopiFailureDiagnostics(logger, debugLevel, error instanceof Error ? error : String(error));
      }
      stream.markdown(formatLocopiErrorMessage(error, abort.signal));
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
    if ((state.version === undefined || state.version === 1) && state.provider === runtime.configuration.provider && state.baseUrl === runtime.configuration.baseUrl && state.model === model && typeof state.responseId === "string") {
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
 * @param {{ runtime: import("./runtime.js").LocopiRuntime, messages: import("../local-api/chat-messages.js").LocalChatMessage[], request: import("vscode").ChatRequest, stream: import("vscode").ChatResponseStream, token: import("vscode").CancellationToken, vscode: VscodeChatApi, model: string, state: { source: "chat", model: string, chunks: number, bytes: number, toolCalls: number, visibleText: string, responseId?: string }, previousResponseId?: string, logger: import("./diagnostics.js").LocopiLogger, abort: import("./cancellation.js").AbortSignalRegistration, tools: import("../local-api/openai-compatible.js").LocalChatTool[], userTools: readonly import("vscode").LanguageModelToolInformation[], defaultSubagentModel: string | undefined }} options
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
        throwIfChatCancellationRequested(options.abort, options.token);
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
      throwIfChatCancellationRequested(options.abort, options.token);
      options.stream.progress?.(`Running ${toolCall.name}.`);
      const result = await options.vscode.lm.invokeTool(toolCall.name, {
        toolInvocationToken: options.request.toolInvocationToken,
        input: toolCall.input
      }, options.token);
      throwIfChatCancellationRequested(options.abort, options.token);
      options.messages.push({ role: "tool", toolCallId: toolCall.callId, content: localToolResultText(result.content) });
    }

    if (toolCalls.length === 1 && toolCalls[0].name === "task_complete") {
      const summary = taskCompleteSummaryFromInput(toolCalls[0].input);
      const alreadyVisible = summary ? options.state.visibleText.includes(summary) : Boolean(options.state.visibleText.trim());
      if (summary && !alreadyVisible) {
        emitChatTextPart(options, summary);
      }
      if (summary || alreadyVisible) {
        options.logger.info(`Chat completed after terminal task_complete result. source=chat summaryPresent=${Boolean(summary)} alreadyVisible=${alreadyVisible}`);
        return;
      }
      options.logger.info("Chat terminal task_complete result had no visible summary; requesting a model follow-up. source=chat");
    }
  }
}

/** @param {Record<string, unknown>} input */
function taskCompleteSummaryFromInput(input) {
  return typeof input.summary === "string" ? input.summary.trim() : "";
}

/**
 * @param {import("./cancellation.js").AbortSignalRegistration} abort
 * @param {import("vscode").CancellationToken} token
 */
function throwIfChatCancellationRequested(abort, token) {
  if (abortIfCancellationRequested(abort, token)) {
    throw new Error(VSCODE_CANCELLATION_MESSAGE);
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
      if (reportNativePart(text, undefined, locopiHiddenProgressMetadata("reasoning"))) {
        nativeOpen = true;
        return;
      }
      stream.markdown(text);
    },
    finish() {
      if (nativeOpen && NativeThinkingPart) {
        reportNativePart("", "", locopiHiddenProgressMetadata("reasoning", { vscode_reasoning_done: true }));
      }
      nativeOpen = false;
    }
  };
}

/**
 * @param {{ stream: import("vscode").ChatResponseStream, state: { source: "chat", model: string, chunks: number, bytes: number, visibleText: string }, logger: import("./diagnostics.js").LocopiLogger, runtime: import("./runtime.js").LocopiRuntime }} options
 * @param {string} text
 */
function emitChatTextPart(options, text) {
  if (!text) {
    return;
  }
  options.state.chunks += 1;
  options.state.bytes += text.length;
  options.state.visibleText += text;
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
