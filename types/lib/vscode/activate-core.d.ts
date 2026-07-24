/** @typedef {import("./language-model-provider.js").VscodeLanguageModelApi & { window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} VscodeCoreActivationApi */
/**
 * Register the local-provider boundary before initializing optional host features.
 *
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[], globalState?: { get(key: string): unknown, update(key: string, value: readonly string[]): Thenable<void> | Promise<void> } }} context
 * @param {VscodeCoreActivationApi} vscode
 */
export function activateLocopiCoreWithVscode(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
    subscriptions: {
        dispose(): void;
    }[];
    globalState?: {
        get(key: string): unknown;
        update(key: string, value: readonly string[]): Thenable<void> | Promise<void>;
    };
}, vscode: VscodeCoreActivationApi): import("./diagnostics.js").LocopiLogger;
export type VscodeCoreActivationApi = import("./language-model-provider.js").VscodeLanguageModelApi & {
    window: {
        createOutputChannel(name: string): {
            appendLine(value: string): void;
            show?(): void;
            dispose(): void;
        };
    };
};
