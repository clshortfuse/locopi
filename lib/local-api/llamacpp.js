import { joinUrl } from "./http.js";

/**
 * @typedef {object} LlamaCppServerProps
 * @property {{ n_ctx?: number }} [default_generation_settings]
 * @property {{ vision?: boolean, audio?: boolean }} [modalities]
 * @property {{ supports_object_arguments?: boolean, supports_tool_calls?: boolean, supports_tools?: boolean }} [chat_template_caps]
 */

/**
 * @param {Record<string, unknown>} response
 * @param {unknown[]} data
 * @param {unknown[]} details
 */
export function isLikelyLlamaCppModelList(response, data, details) {
  return [response, ...data, ...details].some((value) => {
    const record = asRecord(value);
    const meta = asRecord(record?.meta);
    const detail = asRecord(record?.details);
    return firstString(record?.owned_by) === "llamacpp"
      || readNumber(meta?.n_ctx) !== undefined
      || firstString(detail?.format) === "gguf";
  });
}

/** @param {string} baseUrl */
export function llamaCppPropsUrl(baseUrl) {
  return joinUrl(llamaCppServerRootUrl(baseUrl), "/props?autoload=false");
}

/** @param {string} baseUrl */
function llamaCppServerRootUrl(baseUrl) {
  try {
    const url = new URL(baseUrl);
    const pathname = url.pathname.replace(/\/+$/u, "");
    if (pathname.endsWith("/v1")) {
      url.pathname = pathname.slice(0, -3) || "/";
    }
    return url.toString().replace(/\/+$/u, "");
  } catch {
    return baseUrl.replace(/\/v1\/?$/u, "");
  }
}

/** @param {unknown} value */
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : undefined;
}

/** @param {unknown[]} values */
function firstString(...values) {
  return values.find((value) => typeof value === "string" && value.trim())?.toString();
}

/** @param {unknown} value */
function readNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}