/**
 * Register Locopi's provider boundary before any optional extension modules load.
 *
 * @param {FailClosedContext} context
 * @param {FailClosedVscodeApi} vscode
 * @param {{ logger?: FailClosedLogger }} [options]
 */
export function registerFailClosedLocopiLanguageModelProvider(context: FailClosedContext, vscode: FailClosedVscodeApi, options?: {
    logger?: FailClosedLogger;
}): {
    provider: import("vscode").LanguageModelChatProvider<import("vscode").LanguageModelChatInformation>;
    /** @param {FailClosedLogger} value */
    setLogger(value: FailClosedLogger): void;
    /** @param {import("vscode").LanguageModelChatProvider} value */
    setDelegate(value: import("vscode").LanguageModelChatProvider): void;
};
/**
 * Keep known local model IDs routed through Locopi. If discovery rejects or
 * forgets an ID, the host must not silently substitute a non-local provider.
 * Delegate request failures propagate unchanged for normal host retry handling.
 *
 * @param {FailClosedContext} context
 * @param {FailClosedVscodeApi} vscode
 * @param {{ logger?: FailClosedLogger }} [options]
 */
export function createFailClosedLocopiLanguageModelProvider(context: FailClosedContext, vscode: FailClosedVscodeApi, options?: {
    logger?: FailClosedLogger;
}): {
    provider: import("vscode").LanguageModelChatProvider<import("vscode").LanguageModelChatInformation>;
    /** @param {FailClosedLogger} value */
    setLogger(value: FailClosedLogger): void;
    /** @param {import("vscode").LanguageModelChatProvider} value */
    setDelegate(value: import("vscode").LanguageModelChatProvider): void;
};
export const LOCOPI_LANGUAGE_MODEL_VENDOR: "locopi";
export type FailClosedLogger = {
    debug(message: string): void;
    info(message: string): void;
    error(message: string, error?: Error | string): void;
    dispose(): void;
};
export type FailClosedContext = {
    subscriptions: {
        dispose(): void;
    }[];
    globalState?: {
        get(key: string): unknown;
        update(key: string, value: readonly string[]): Thenable<void> | Promise<void>;
    };
};
export type FailClosedVscodeApi = {
    lm: {
        registerLanguageModelChatProvider(vendor: string, provider: import("vscode").LanguageModelChatProvider): {
            dispose(): void;
        };
    };
    LanguageModelTextPart: typeof import("vscode").LanguageModelTextPart;
    workspace: {
        getConfiguration(section?: string): {
            get(key: string, defaultValue: string): unknown;
        };
    };
};
