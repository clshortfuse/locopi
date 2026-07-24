/**
 * @typedef {object} CancellationTokenLike
 * @property {boolean} isCancellationRequested
 * @property {(listener: () => void) => { dispose(): void }} onCancellationRequested
 */
/**
 * @typedef {object} AbortSignalRegistration
 * @property {AbortSignal} signal
 * @property {AbortController} controller
 * @property {"initial" | "event" | "poll" | undefined} cancellationSource
 * @property {() => void} dispose
 */
/**
 * @param {CancellationTokenLike} token
 * @returns {AbortSignalRegistration}
 */
export function abortSignalFromCancellationToken(token: CancellationTokenLike): AbortSignalRegistration;
/**
 * Handles cancellation tokens whose event did not fire but whose requested flag
 * has flipped by the time stream work resumes.
 *
 * @param {AbortSignalRegistration} registration
 * @param {CancellationTokenLike} token
 */
export function abortIfCancellationRequested(registration: AbortSignalRegistration, token: CancellationTokenLike): boolean;
/**
 * @param {"initial" | "event" | "poll" | undefined} source
 */
export function vscodeCancellationSourceLabel(source: "initial" | "event" | "poll" | undefined): "already requested" | "token flag observed" | "event received";
export const VSCODE_CANCELLATION_MESSAGE: "VS Code request was cancelled.";
export type CancellationTokenLike = {
    isCancellationRequested: boolean;
    onCancellationRequested: (listener: () => void) => {
        dispose(): void;
    };
};
export type AbortSignalRegistration = {
    signal: AbortSignal;
    controller: AbortController;
    cancellationSource: "initial" | "event" | "poll" | undefined;
    dispose: () => void;
};
