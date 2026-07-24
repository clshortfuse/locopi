/**
 * @param {unknown} part
 * @returns {boolean}
 */
export function isLocopiHiddenProgressPart(part: unknown): boolean;
/**
 * @param {unknown} part
 * @returns {Record<string, unknown> | undefined}
 */
export function vscodePartMetadata(part: unknown): Record<string, unknown> | undefined;
/**
 * @param {string} reason
 * @param {Record<string, unknown>} [metadata]
 */
export function locopiHiddenProgressMetadata(reason: string, metadata?: Record<string, unknown>): {
    locopi_hidden_progress: string;
};
export const LOCOPI_HIDDEN_PROGRESS_METADATA_KEY: "locopi_hidden_progress";
