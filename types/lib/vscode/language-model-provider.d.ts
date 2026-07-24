/**
 * @typedef {object} VscodeLanguageModelApi
 * @property {{ registerLanguageModelChatProvider(vendor: string, provider: import("vscode").LanguageModelChatProvider): { dispose(): void }, selectChatModels?: (selector?: { vendor?: string }) => Thenable<readonly import("vscode").LanguageModelChat[]> }} lm
 * @property {typeof import("vscode").LanguageModelTextPart} LanguageModelTextPart
 * @property {{ new(value: string | string[], id?: string, metadata?: Record<string, unknown>): unknown }} [LanguageModelThinkingPart]
 * @property {typeof import("vscode").LanguageModelToolCallPart} LanguageModelToolCallPart
 * @property {typeof import("vscode").LanguageModelDataPart} LanguageModelDataPart
 * @property {typeof import("vscode").LanguageModelError} LanguageModelError
 * @property {typeof import("vscode").LanguageModelChatMessageRole} LanguageModelChatMessageRole
 * @property {typeof import("vscode").LanguageModelChatToolMode} LanguageModelChatToolMode
 * @property {typeof import("vscode").Uri} Uri
 * @property {{ new(): import("vscode").EventEmitter<void> }} EventEmitter
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"] & { fs?: { readFile(uri: import("vscode").Uri): Thenable<Uint8Array> | Promise<Uint8Array> }, onDidChangeConfiguration?(listener: (event: { affectsConfiguration(section: string): boolean }) => unknown): { dispose(): void } }} workspace
 */
/** @typedef {{ prompt_tokens: number, completion_tokens: number, total_tokens: number, prompt_tokens_details?: { cached_tokens: number }, completion_tokens_details?: { reasoning_tokens: number } }} VscodeLanguageModelUsagePayload */
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiLanguageModelProvider(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: VscodeLanguageModelApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): void;
export function refreshLocopiLanguageModels(): void;
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions?: { dispose(): void }[] }} context
 * @param {VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 * @returns {import("vscode").LanguageModelChatProvider}
 */
export function createLocopiLanguageModelProvider(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions?: {
        dispose(): void;
    }[];
}, vscode: VscodeLanguageModelApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): import("vscode").LanguageModelChatProvider;
/**
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 */
export function emptyLocalResponseText(messages: import("../local-api/chat-messages.js").LocalChatMessage[]): string;
/**
 * Locopi mirrors Cocopi's image handling: consume direct VS Code image data
 * parts from user messages, but do not dereference chat response resource URIs
 * from message text. Those URIs commonly come from historical tool results and
 * replaying them as fresh image input makes every follow-up request pay the
 * image cost again.
 *
 * @param {import("../local-api/chat-messages.js").LocalChatMessage[]} messages
 * @param {VscodeLanguageModelApi} _vscode
 * @param {import("./diagnostics.js").LocopiLogger} [_logger]
 * @returns {Promise<import("../local-api/chat-messages.js").LocalChatMessage[]>}
 */
export function hydrateLocalMessagesWithVscodeImageResources(messages: import("../local-api/chat-messages.js").LocalChatMessage[], _vscode: VscodeLanguageModelApi, _logger?: import("./diagnostics.js").LocopiLogger): Promise<import("../local-api/chat-messages.js").LocalChatMessage[]>;
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 * @param {import("./diagnostics.js").LocopiLogger} [logger]
 * @returns {import("vscode").LanguageModelChatInformation}
 */
export function languageModelInformationFromLocalModel(model: import("../local-api/openai-compatible.js").LocalModelSummary, configuration: import("./configuration.js").LocopiConfiguration, logger?: import("./diagnostics.js").LocopiLogger): import("vscode").LanguageModelChatInformation;
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary} model
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 */
export function languageModelTokenLimits(model: import("../local-api/openai-compatible.js").LocalModelSummary, configuration: import("./configuration.js").LocopiConfiguration): {
    contextWindow: number;
    defaultInputTokens: number;
    maxInputTokens: number;
    maxOutputTokens: number;
    source: string;
};
export { LOCOPI_LANGUAGE_MODEL_VENDOR } from "./fail-closed-language-model-provider.js";
export const VSCODE_LANGUAGE_MODEL_USAGE_MIME: "usage";
export type VscodeLanguageModelApi = {
    lm: {
        registerLanguageModelChatProvider(vendor: string, provider: import("vscode").LanguageModelChatProvider): {
            dispose(): void;
        };
        selectChatModels?: (selector?: {
            vendor?: string;
        }) => Thenable<readonly import("vscode").LanguageModelChat[]>;
    };
    LanguageModelTextPart: typeof import("vscode").LanguageModelTextPart;
    LanguageModelThinkingPart?: (new (value: string | string[], id?: string, metadata?: Record<string, unknown>) => unknown) | undefined;
    LanguageModelToolCallPart: typeof import("vscode").LanguageModelToolCallPart;
    LanguageModelDataPart: typeof import("vscode").LanguageModelDataPart;
    LanguageModelError: typeof import("vscode").LanguageModelError;
    LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole;
    LanguageModelChatToolMode: typeof import("vscode").LanguageModelChatToolMode;
    Uri: typeof import("vscode").Uri;
    EventEmitter: {
        new (): import("vscode").EventEmitter<void>;
    };
    workspace: import("./configuration.js").ConfigurationApiLike["workspace"] & {
        fs?: {
            readFile(uri: import("vscode").Uri): Thenable<Uint8Array> | Promise<Uint8Array>;
        };
        onDidChangeConfiguration?(listener: (event: {
            affectsConfiguration(section: string): boolean;
        }) => unknown): {
            dispose(): void;
        };
    };
};
export type VscodeLanguageModelUsagePayload = {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    prompt_tokens_details?: {
        cached_tokens: number;
    };
    completion_tokens_details?: {
        reasoning_tokens: number;
    };
};
