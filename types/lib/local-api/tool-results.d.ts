/**
 * Convert heterogeneous VS Code-style tool-result parts into deterministic
 * provider-neutral text without silently dropping JSON or binary data.
 *
 * @param {readonly unknown[]} parts
 * @returns {string}
 */
export function localToolResultText(parts: readonly unknown[]): string;
/**
 * @param {unknown} part
 * @returns {string}
 */
export function localToolResultPartText(part: unknown): string;
