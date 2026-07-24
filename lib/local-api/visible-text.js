export const LOCOPI_HIDDEN_PROGRESS_METADATA_KEY = "locopi_hidden_progress";

/**
 * @param {unknown} part
 * @returns {boolean}
 */
export function isLocopiHiddenProgressPart(part) {
  const metadata = vscodePartMetadata(part);
  return Boolean(metadata && (
    typeof metadata[LOCOPI_HIDDEN_PROGRESS_METADATA_KEY] === "string"
    || metadata.vscode_reasoning_done === true
  ));
}

/**
 * @param {unknown} part
 * @returns {Record<string, unknown> | undefined}
 */
export function vscodePartMetadata(part) {
  if (!part || typeof part !== "object" || !("metadata" in part)) {
    return;
  }
  const metadata = part.metadata;
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? /** @type {Record<string, unknown>} */ (metadata)
    : undefined;
}

/**
 * @param {string} reason
 * @param {Record<string, unknown>} [metadata]
 */
export function locopiHiddenProgressMetadata(reason, metadata = {}) {
  return { ...metadata, [LOCOPI_HIDDEN_PROGRESS_METADATA_KEY]: reason };
}