/**
 * @param {unknown} error
 * @param {AbortSignal | undefined} [signal]
 */
export function formatLocopiErrorMessage(error: unknown, signal?: AbortSignal | undefined): string;
/**
 * @param {unknown} error
 * @param {AbortSignal | undefined} [signal]
 * @param {{ LanguageModelError: typeof import("vscode").LanguageModelError } | undefined} [vscode]
 * @returns {Error & { code?: string }}
 */
export function localErrorForLanguageModel(error: unknown, signal?: AbortSignal | undefined, vscode?: {
    LanguageModelError: typeof import("vscode").LanguageModelError;
} | undefined): Error & {
    code?: string;
};
