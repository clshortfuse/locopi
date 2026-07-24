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
export function registerLocopiChatParticipant(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: VscodeChatApi & import("./language-model-provider.js").VscodeLanguageModelApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): void;
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 * @param {VscodeChatApi & import("./language-model-provider.js").VscodeLanguageModelApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 * @returns {import("vscode").ChatRequestHandler}
 */
export function createLocopiChatRequestHandler(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
}, vscode: VscodeChatApi & import("./language-model-provider.js").VscodeLanguageModelApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): import("vscode").ChatRequestHandler;
/**
 * @param {import("vscode").ChatRequest} request
 * @param {import("./configuration.js").LocopiConfiguration} configuration
 */
export function chatParticipantModelForRequest(request: import("vscode").ChatRequest, configuration: import("./configuration.js").LocopiConfiguration): string;
export type VscodeChatApi = {
    chat: {
        createChatParticipant(id: string, handler: import("vscode").ChatRequestHandler): {
            dispose(): void;
            iconPath?: unknown;
        };
    };
    lm: {
        tools: readonly import("vscode").LanguageModelToolInformation[];
        invokeTool(name: string, options: import("vscode").LanguageModelToolInvocationOptions<object>, token?: import("vscode").CancellationToken): Thenable<import("vscode").LanguageModelToolResult>;
    };
    ChatResponseThinkingProgressPart?: (new (value: string, id?: string, metadata?: Record<string, unknown>) => unknown) | undefined;
};
