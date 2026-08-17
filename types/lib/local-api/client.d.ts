/** @typedef {import("../vscode/runtime.js").LocopiRuntime} LocopiRuntime */
/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */
/** @typedef {import("./openai-compatible.js").LocalModelSummary} LocalModelSummary */
/** @typedef {import("./openai-compatible.js").LocalChatResponsePart} LocalChatResponsePart */
/** @typedef {import("./openai-compatible.js").LocalChatTool} LocalChatTool */
/** @typedef {import("./openai-compatible.js").RawLocalToolCallViolation} RawLocalToolCallViolation */
/**
 * @param {LocopiRuntime} runtime
 * @param {AbortSignal | undefined} [signal]
 * @returns {Promise<LocalModelSummary[]>}
 */
export function listLocalModels(runtime: LocopiRuntime, signal?: AbortSignal | undefined): Promise<LocalModelSummary[]>;
/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string | undefined} [modelId]
 * @param {AbortSignal | undefined} [signal]
 * @returns {AsyncGenerator<string>}
 */
export function streamLocalChat(runtime: LocopiRuntime, messages: LocalChatMessage[], modelId?: string | undefined, signal?: AbortSignal | undefined): AsyncGenerator<string>;
/**
 * @param {LocopiRuntime} runtime
 * @param {LocalChatMessage[]} messages
 * @param {string | undefined} [modelId]
 * @param {{ signal?: AbortSignal, tools?: LocalChatTool[], toolMode?: "auto" | "required", maxOutputTokens?: number, temperature?: number, reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, 'auto'>, previousResponseId?: string, store?: boolean, onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void }} [options]
 * @returns {AsyncGenerator<LocalChatResponsePart>}
 */
export function streamLocalChatParts(runtime: LocopiRuntime, messages: LocalChatMessage[], modelId?: string | undefined, options?: {
    signal?: AbortSignal;
    tools?: LocalChatTool[];
    toolMode?: "auto" | "required";
    maxOutputTokens?: number;
    temperature?: number;
    reasoningEffort?: Exclude<import("../vscode/configuration.js").LocopiReasoningEffort, "auto">;
    previousResponseId?: string;
    store?: boolean;
    onRawToolCallViolation?: (violation: RawLocalToolCallViolation) => void;
}): AsyncGenerator<LocalChatResponsePart>;
/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 * @param {boolean} hasTools
 * @returns {import("../vscode/configuration.js").LocopiInferenceProtocol[]}
 */
export function inferenceProtocolOrder(configuration: import("../vscode/configuration.js").LocopiConfiguration, hasTools?: boolean): import("../vscode/configuration.js").LocopiInferenceProtocol[];
/**
 * @param {LocopiRuntime} runtime
 * @param {AbortSignal | undefined} [signal]
 */
export function resolveLmStudioRestBaseUrl(runtime: LocopiRuntime, signal?: AbortSignal | undefined): Promise<string>;
/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function openAICompatibleDiscoveryBaseUrls(configuration: import("../vscode/configuration.js").LocopiConfiguration): string[];
/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function lmStudioRestDiscoveryBaseUrls(configuration: import("../vscode/configuration.js").LocopiConfiguration): string[];
/**
 * @param {import("../vscode/configuration.js").LocopiConfiguration} configuration
 */
export function ollamaDiscoveryBaseUrls(configuration: import("../vscode/configuration.js").LocopiConfiguration): string[];
export type LocopiRuntime = import("../vscode/runtime.js").LocopiRuntime;
export type LocalChatMessage = import("./chat-messages.js").LocalChatMessage;
export type LocalModelSummary = import("./openai-compatible.js").LocalModelSummary;
export type LocalChatResponsePart = import("./openai-compatible.js").LocalChatResponsePart;
export type LocalChatTool = import("./openai-compatible.js").LocalChatTool;
export type RawLocalToolCallViolation = import("./openai-compatible.js").RawLocalToolCallViolation;
