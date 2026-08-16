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
export function listOpenAICompatibleModels(options: OpenAICompatibleOptions): Promise<LocalModelSummary[]>;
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
export function streamOpenAICompatibleChat(options: StreamOpenAICompatibleChatOptions): AsyncGenerator<string>;
/**
 * @param {StreamOpenAICompatibleChatOptions} options
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
export function streamOpenAICompatibleChatParts(options: StreamOpenAICompatibleChatOptions): AsyncGenerator<LocalChatResponsePart>;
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
export function repairRawLocalToolCallTextParts(parts: AsyncIterable<LocalChatResponsePart>, tools: LocalChatTool[] | undefined, options?: {
    onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void;
}): AsyncGenerator<LocalChatResponsePart>;
/** @param {unknown} value */
export function readLocalUsageSummary(value: unknown): {
    inputTokens: number | undefined;
    outputTokens: number | undefined;
    reasoningTokens: number | undefined;
    totalTokens: number | undefined;
    cachedTokens: number | undefined;
    cacheStatus: "unknown" | "hit" | "miss";
    cacheHitRatio: number | undefined;
    usageKeys: string[];
    cacheFields: string[];
} | undefined;
/**
 * The Response id from a streamed event (`response.id`) or a terminal body (`id`).
 *
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function readOpenAIResponseId(value: unknown): string | undefined;
/** @param {unknown} body */
export function readOpenAIChatCompletionDelta(body: unknown): string;
/** @param {unknown} body */
export function readOpenAIChatCompletionReasoningDelta(body: unknown): string;
/** @param {unknown} body */
export function readOpenAIResponseDelta(body: unknown): string;
/** @param {unknown} body */
export function readOpenAIResponseReasoningDelta(body: unknown): string;
export type LocalChatMessage = import("./chat-messages.js").LocalChatMessage;
export type LocopiOpenAIEndpoint = import("../vscode/configuration.js").LocopiOpenAIEndpoint;
export type LocalChatTool = {
    name: string;
    description: string;
    inputSchema?: object | undefined;
    strict?: boolean | undefined;
};
export type LocalChatTextResponsePart = {
    type: "text";
    text: string;
};
export type LocalChatReasoningResponsePart = {
    type: "reasoning";
    text: string;
};
export type LocalChatToolCallResponsePart = {
    type: "toolCall";
    callId: string;
    name: string;
    input: Record<string, unknown>;
};
export type LocalChatToolCallProgressPart = {
    type: "toolCallProgress";
    callId: string;
    name: string;
    argumentsText: string;
};
export type RawLocalToolCallViolation = {
    reason: "no-offered-tools" | "tool-not-offered";
    action: "suppressed";
    name: string;
    index: number;
};
export type LocalChatUsageSummary = {
    inputTokens: number | undefined;
    outputTokens: number | undefined;
    reasoningTokens: number | undefined;
    totalTokens: number | undefined;
    cachedTokens: number | undefined;
    cacheStatus: "hit" | "miss" | "unknown";
    cacheHitRatio: number | undefined;
    usageKeys: string[];
    cacheFields: string[];
};
export type LocalChatUsageResponsePart = {
    type: "usage";
    usage: LocalChatUsageSummary;
};
export type LocalChatProgressResponsePart = {
    type: "progress";
    message: string;
};
export type LocalChatMetadataResponsePart = {
    type: "metadata";
    responseId?: string | undefined;
};
export type LocalChatResponsePart = LocalChatTextResponsePart | LocalChatReasoningResponsePart | LocalChatToolCallResponsePart | LocalChatToolCallProgressPart | LocalChatUsageResponsePart | LocalChatProgressResponsePart | LocalChatMetadataResponsePart;
export type LocalModelSummary = {
    id: string;
    name: string;
    kind?: "llm" | "embedding" | undefined;
    family?: string | undefined;
    detail?: string | undefined;
    contextWindow?: number | undefined;
    vision?: boolean | undefined;
    toolCalling?: boolean | undefined;
    /**
     * reasoning_effort levels the endpoint accepts
     */
    reasoningEfforts?: string[] | undefined;
    loaded?: boolean | undefined;
    instanceId?: string | undefined;
};
export type OpenAICompatibleOptions = {
    baseUrl: string;
    apiKey?: string | undefined;
    signal?: AbortSignal | undefined;
};
export type StreamOpenAICompatibleChatOptions = {
    baseUrl: string;
    endpoint: LocopiOpenAIEndpoint;
    model: string;
    messages: LocalChatMessage[];
    apiKey?: string | undefined;
    maxOutputTokens?: number | undefined;
    temperature?: number | undefined;
    signal?: AbortSignal | undefined;
    idleTimeoutMs?: number | undefined;
    tools?: LocalChatTool[] | undefined;
    toolMode?: "auto" | "required" | undefined;
    enableThinking?: boolean | undefined;
    reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, "auto"> | undefined;
    serverTools?: import("../vscode/configuration.js").LocopiUnslothServerTool[] | undefined;
    serverToolSessionId?: string | undefined;
    onRawToolCallViolation?: ((violation: RawLocalToolCallViolation) => void) | undefined;
};
