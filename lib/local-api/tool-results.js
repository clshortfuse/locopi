const TEXT_DECODER = new TextDecoder();

/**
 * Convert heterogeneous VS Code-style tool-result parts into deterministic
 * provider-neutral text without silently dropping JSON or binary data.
 *
 * @param {readonly unknown[]} parts
 * @returns {string}
 */
export function localToolResultText(parts) {
  return parts.map((part) => localToolResultPartText(part)).filter(Boolean).join("\n\n");
}

/**
 * @param {unknown} part
 * @returns {string}
 */
export function localToolResultPartText(part) {
  if (!part || typeof part !== "object") {
    return "";
  }

  if ("value" in part) {
    if (typeof part.value === "string") {
      return part.value;
    }
    if (part.value !== undefined) {
      return stringifyToolResultValue(part.value);
    }
  }

  if ("data" in part || "mimeType" in part) {
    return textFromToolResultDataPart(part);
  }

  return "";
}

/** @param {unknown} value */
function stringifyToolResultValue(value) {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/** @param {object} part */
function textFromToolResultDataPart(part) {
  const rawMimeType = "mimeType" in part && typeof part.mimeType === "string" && part.mimeType.trim()
    ? part.mimeType.trim()
    : "application/octet-stream";
  const data = "data" in part && part.data instanceof Uint8Array ? part.data : undefined;
  if (!data) {
    return `[${rawMimeType} data]`;
  }
  if (isTextLikeMimeType(rawMimeType)) {
    return TEXT_DECODER.decode(data);
  }
  return `[${rawMimeType} data, ${data.byteLength} bytes]`;
}

/** @param {string} mimeType */
function isTextLikeMimeType(mimeType) {
  const essence = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return essence.startsWith("text/") || essence === "application/json" || essence.endsWith("+json");
}