/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi & { window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} vscode
 */
export function activateWithVscode(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi & {
    window: {
        createOutputChannel(name: string): {
            appendLine(value: string): void;
            show?(): void;
            dispose(): void;
        };
    };
}): void;
/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi} vscode
 * @param {{ logger: import("./diagnostics.js").LocopiLogger }} options
 */
export function activateLocopiOptionalFeaturesWithVscode(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi, options: {
    logger: import("./diagnostics.js").LocopiLogger;
}): void;
