/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */
/**
 * @param {{ baseUrl: string, apiKey?: string, signal?: AbortSignal }} options
 * @returns {Promise<LocalModelSummary[]>}
 */
export function listOllamaModels(options: {
    baseUrl: string;
    apiKey?: string;
    signal?: AbortSignal;
}): Promise<LocalModelSummary[]>;
/**
 * @param {{ baseUrl: string, model: string, messages: LocalChatMessage[], apiKey?: string, maxOutputTokens?: number, temperature?: number, signal?: AbortSignal, idleTimeoutMs?: number }} options
 * @returns {AsyncGenerator<string>}
 */
export function streamOllamaChat(options: {
    baseUrl: string;
    model: string;
    messages: LocalChatMessage[];
    apiKey?: string;
    maxOutputTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
    idleTimeoutMs?: number;
}): AsyncGenerator<string>;
/** @param {unknown} event */
export function ollamaChatDelta(event: unknown): string;
export type LocalChatMessage = import("./chat-messages.js").LocalChatMessage;
export type LocalModelSummary = import("./openai-compatible.js").LocalModelSummary;
