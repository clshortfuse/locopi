/**
 * @param {string} baseUrl
 * @param {string} path
 */
export function joinUrl(baseUrl: string, path: string): string;
/**
 * @param {{ apiKey?: string, accept?: string }} [options]
 */
export function localRequestHeaders(options?: {
    apiKey?: string;
    accept?: string;
}): Record<string, string>;
/**
 * @param {Response} response
 */
export function assertOkResponse(response: Response): Promise<void>;
/**
 * @template T
 * @param {Response} response
 * @returns {Promise<T>}
 */
export function readJsonResponse<T>(response: Response): Promise<T>;
/**
 * @param {AbortSignal | undefined} signal
 * @param {number | undefined} idleTimeoutMs
 * @returns {{ signal?: AbortSignal, reset(): void, dispose(): void }}
 */
export function signalWithIdleTimeout(signal: AbortSignal | undefined, idleTimeoutMs: number | undefined): {
    signal?: AbortSignal;
    reset(): void;
    dispose(): void;
};
