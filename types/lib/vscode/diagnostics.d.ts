/**
 * @param {{ window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} vscode
 * @returns {LocopiLogger}
 */
export function createLocopiLogger(vscode: {
    window: {
        createOutputChannel(name: string): {
            appendLine(value: string): void;
            show?(): void;
            dispose(): void;
        };
    };
}): LocopiLogger;
/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @param {{ source: "chat" | "language-model", provider: string, model: string, baseUrl: string, endpoint?: string, instructionsMode: string, sourceInstructions?: string | undefined, resolvedInstructions?: string | undefined, offeredTools?: number, localTools?: number, toolMode?: string, toolNames?: readonly string[] }} context
 */
export function logLocopiRequestDiagnostics(logger: LocopiLogger, debugLevel: import("./configuration.js").LocopiConfiguration["debugLevel"], messages: import("../local-api/chat-messages.js").LocalChatMessage[], context: {
    source: "chat" | "language-model";
    provider: string;
    model: string;
    baseUrl: string;
    endpoint?: string;
    instructionsMode: string;
    sourceInstructions?: string | undefined;
    resolvedInstructions?: string | undefined;
    offeredTools?: number;
    localTools?: number;
    toolMode?: string;
    toolNames?: readonly string[];
}): void;
/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {string} text
 * @param {{ source: "chat" | "language-model", model: string, chunks: number, bytes: number }} state
 */
export function logLocopiStreamDeltaDiagnostics(logger: LocopiLogger, debugLevel: import("./configuration.js").LocopiConfiguration["debugLevel"], text: string, state: {
    source: "chat" | "language-model";
    model: string;
    chunks: number;
    bytes: number;
}): void;
/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {{ source: "chat" | "language-model", model: string, chunks: number, bytes: number, toolCalls?: number, usage?: import("../local-api/openai-compatible.js").LocalChatUsageSummary }} state
 */
export function logLocopiRequestComplete(logger: LocopiLogger, debugLevel: import("./configuration.js").LocopiConfiguration["debugLevel"], state: {
    source: "chat" | "language-model";
    model: string;
    chunks: number;
    bytes: number;
    toolCalls?: number;
    usage?: import("../local-api/openai-compatible.js").LocalChatUsageSummary;
}): void;
/**
 * @param {LocopiLogger} logger
 * @param {{ source: "chat" | "language-model", model: string, violation: import("../local-api/openai-compatible.js").RawLocalToolCallViolation }} context
 */
export function logLocopiRawToolCallViolation(logger: LocopiLogger, context: {
    source: "chat" | "language-model";
    model: string;
    violation: import("../local-api/openai-compatible.js").RawLocalToolCallViolation;
}): void;
/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {{ model: string, contextWindow: number, maxInputTokens: number, maxOutputTokens: number, source: string, fallbackStrategy: string, useModelDefault: boolean }} context
 */
export function logLocopiCompactionDiagnostics(logger: LocopiLogger, debugLevel: import("./configuration.js").LocopiConfiguration["debugLevel"], context: {
    model: string;
    contextWindow: number;
    maxInputTokens: number;
    maxOutputTokens: number;
    source: string;
    fallbackStrategy: string;
    useModelDefault: boolean;
}): void;
/**
 * @param {LocopiLogger} logger
 * @param {import("./configuration.js").LocopiConfiguration["debugLevel"]} debugLevel
 * @param {Error | string | object | null | undefined} error
 */
export function logLocopiFailureDiagnostics(logger: LocopiLogger, debugLevel: import("./configuration.js").LocopiConfiguration["debugLevel"], error: Error | string | object | null | undefined): void;
/** @param {string} text */
export function redactLocopiLogText(text: string): string;
export const LOCOPI_OUTPUT_CHANNEL_NAME: "Locopi";
/**
 * @typedef {object} LocopiLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} debug
 * @property {(message: string, error?: Error | string | object | null | undefined) => void} error
 * @property {() => void} show
 * @property {() => void} dispose
 */
/** @type {LocopiLogger} */
export const noopLocopiLogger: LocopiLogger;
export type LocopiLogger = {
    info: (message: string) => void;
    debug: (message: string) => void;
    error: (message: string, error?: Error | string | object | null | undefined) => void;
    show: () => void;
    dispose: () => void;
};
