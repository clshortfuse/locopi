/**
 * @typedef {object} InlineCompletionContextSnippet
 * @property {string} prefix
 * @property {string} suffix
 * @property {string} languageId
 * @property {string} fileName
 */
/**
 * @typedef {object} LocopiInlineCompletionConfiguration
 * @property {boolean} enabled
 * @property {string} model
 * @property {number} maxPrefixCharacters
 * @property {number} maxSuffixCharacters
 * @property {number | undefined} timeoutMs
 */
/**
 * @typedef {object} VscodeInlineCompletionApi
 * @property {{ registerInlineCompletionItemProvider(selector: import("vscode").DocumentSelector, provider: import("vscode").InlineCompletionItemProvider): { dispose(): void } }} languages
 * @property {typeof import("vscode").InlineCompletionItem} [InlineCompletionItem]
 * @property {typeof import("vscode").Range} [Range]
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"]} workspace
 */
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {VscodeInlineCompletionApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiInlineCompletionProvider(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: VscodeInlineCompletionApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): void;
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 * @param {VscodeInlineCompletionApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger, modelCatalogCacheTtlMs?: number }} [options]
 * @returns {import("vscode").InlineCompletionItemProvider}
 */
export function createLocopiInlineCompletionProvider(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
}, vscode: VscodeInlineCompletionApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
    modelCatalogCacheTtlMs?: number;
}): import("vscode").InlineCompletionItemProvider;
/**
 * @param {InlineCompletionContextSnippet} snippet
 * @returns {import("../local-api/chat-messages.js").LocalChatMessage[]}
 */
export function buildInlineCompletionMessages(snippet: InlineCompletionContextSnippet): import("../local-api/chat-messages.js").LocalChatMessage[];
/**
 * @param {import("../local-api/openai-compatible.js").LocalModelSummary[]} models
 * @param {string} fallbackModel
 */
export function chooseInlineCompletionModel(models: import("../local-api/openai-compatible.js").LocalModelSummary[], fallbackModel: string): string;
/**
 * @param {import("vscode").TextDocument} document
 * @param {import("vscode").Position} position
 * @param {{ maxPrefixCharacters: number, maxSuffixCharacters: number }} options
 * @returns {InlineCompletionContextSnippet | undefined}
 */
export function inlineCompletionContextFromDocument(document: import("vscode").TextDocument, position: import("vscode").Position, options: {
    maxPrefixCharacters: number;
    maxSuffixCharacters: number;
}): InlineCompletionContextSnippet | undefined;
/** @param {string} text */
export function sanitizeInlineCompletionText(text: string): string;
export const LOCOPI_INLINE_COMPLETION_MODEL_AUTO: "auto";
export const LOCOPI_INLINE_COMPLETION_MODEL_CATALOG_CACHE_TTL_MS: 60000;
export const DEFAULT_INLINE_COMPLETION_MAX_OUTPUT_TOKENS: 256;
export type InlineCompletionContextSnippet = {
    prefix: string;
    suffix: string;
    languageId: string;
    fileName: string;
};
export type LocopiInlineCompletionConfiguration = {
    enabled: boolean;
    model: string;
    maxPrefixCharacters: number;
    maxSuffixCharacters: number;
    timeoutMs: number | undefined;
};
export type VscodeInlineCompletionApi = {
    languages: {
        registerInlineCompletionItemProvider(selector: import("vscode").DocumentSelector, provider: import("vscode").InlineCompletionItemProvider): {
            dispose(): void;
        };
    };
    InlineCompletionItem?: typeof import("vscode").InlineCompletionItem | undefined;
    Range?: typeof import("vscode").Range | undefined;
    workspace: import("./configuration.js").ConfigurationApiLike["workspace"];
};
