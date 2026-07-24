/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalChatResponsePart} LocalChatResponsePart */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */
/**
 * @param {{ baseUrl: string, apiKey?: string, signal?: AbortSignal }} options
 * @returns {Promise<LocalModelSummary[]>}
 */
export function listLmStudioRestModels(options: {
    baseUrl: string;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<LocalModelSummary[]>;
/**
 * @param {{ baseUrl: string, model: string, contextLength?: number, evalBatchSize?: number, flashAttention?: boolean, numExperts?: number, offloadKvCacheToGpu?: boolean, echoLoadConfig?: boolean, apiKey?: string, signal?: AbortSignal }} options
 */
export function loadLmStudioRestModel(options: {
    baseUrl: string;
    model: string;
    contextLength?: number;
    evalBatchSize?: number;
    flashAttention?: boolean;
    numExperts?: number;
    offloadKvCacheToGpu?: boolean;
    echoLoadConfig?: boolean;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<any>;
/**
 * @param {{ baseUrl: string, instanceId: string, apiKey?: string, signal?: AbortSignal }} options
 */
export function unloadLmStudioRestModel(options: {
    baseUrl: string;
    instanceId: string;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<any>;
/**
 * @param {{ baseUrl: string, model: string, quantization?: string, apiKey?: string, signal?: AbortSignal }} options
 */
export function downloadLmStudioRestModel(options: {
    baseUrl: string;
    model: string;
    quantization?: string;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<any>;
/**
 * @param {{ baseUrl: string, jobId: string, apiKey?: string, signal?: AbortSignal }} options
 */
export function getLmStudioRestModelDownloadStatus(options: {
    baseUrl: string;
    jobId: string;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<any>;
/**
 * @param {{ baseUrl: string, model: string, messages: LocalChatMessage[], apiKey?: string, maxOutputTokens?: number, temperature?: number, reasoningMode?: import("../vscode/configuration.js").LocopiReasoningMode, contextLength?: number, store?: boolean, previousResponseId?: string, integrations?: (string | Record<string, unknown>)[], signal?: AbortSignal, idleTimeoutMs?: number }} options
 * @returns {AsyncGenerator<import("./openai-compatible.js").LocalChatResponsePart>}
 */
export function streamLmStudioRestChatParts(options: {
    baseUrl: string;
    model: string;
    messages: LocalChatMessage[];
    apiKey?: string;
    maxOutputTokens?: number;
    temperature?: number;
    reasoningMode?: import("../vscode/configuration.js").LocopiReasoningMode;
    contextLength?: number;
    store?: boolean;
    previousResponseId?: string;
    integrations?: (string | Record<string, unknown>)[];
    signal?: AbortSignal;
    idleTimeoutMs?: number;
}): AsyncGenerator<import("./openai-compatible.js").LocalChatResponsePart>;
/** @param {unknown} event */
export function lmStudioRestEventDelta(event: unknown): string;
export type LocalChatMessage = import("./chat-messages.js").LocalChatMessage;
export type LocalChatResponsePart = import("./openai-compatible.js").LocalChatResponsePart;
export type LocalModelSummary = import("./openai-compatible.js").LocalModelSummary;
