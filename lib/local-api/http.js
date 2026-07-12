/**
 * @param {string} baseUrl
 * @param {string} path
 */
export function joinUrl(baseUrl, path) {
  const base = baseUrl.replace(/\/+$/u, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

/**
 * @param {{ apiKey?: string, accept?: string }} [options]
 */
export function localRequestHeaders(options = {}) {
  /** @type {Record<string, string>} */
  const headers = {
    Accept: options.accept ?? "application/json",
    "Content-Type": "application/json"
  };

  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  return headers;
}

/**
 * @param {Response} response
 */
export async function assertOkResponse(response) {
  if (response.ok) {
    return;
  }

  /** @type {string} */
  let detail;
  try {
    detail = await response.text();
  } catch {
    detail = "";
  }

  const suffix = detail ? `: ${truncateText(redactLocalHttpErrorDetail(detail), 500)}` : "";
  throw new Error(`Local endpoint request failed with HTTP ${response.status} ${response.statusText}${suffix}`);
}

/**
 * @template T
 * @param {Response} response
 * @returns {Promise<T>}
 */
export async function readJsonResponse(response) {
  await assertOkResponse(response);
  return /** @type {T} */ (await response.json());
}

/**
 * @param {AbortSignal | undefined} signal
 * @param {number | undefined} idleTimeoutMs
 * @returns {{ signal?: AbortSignal, reset(): void, dispose(): void }}
 */
export function signalWithIdleTimeout(signal, idleTimeoutMs) {
  if (!idleTimeoutMs) {
    return { signal, reset() {}, dispose() {} };
  }

  const controller = new AbortController();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timeout;
  const abort = () => controller.abort(signal?.reason);
  const reset = () => {
    if (controller.signal.aborted) {
      return;
    }
    if (timeout) {
      clearTimeout(timeout);
    }
    timeout = setTimeout(() => controller.abort(new Error(`Local endpoint stream was idle for ${idleTimeoutMs}ms.`)), idleTimeoutMs);
  };

  if (signal?.aborted) {
    abort();
  } else {
    signal?.addEventListener("abort", abort, { once: true });
    reset();
  }

  return {
    signal: controller.signal,
    reset,
    dispose() {
      signal?.removeEventListener("abort", abort);
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  };
}

/**
 * @param {string} text
 * @param {number} maxLength
 */
function truncateText(text, maxLength) {
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

/** @param {string} text */
function redactLocalHttpErrorDetail(text) {
  return text
    .replaceAll(/(authorization\s*[:=]\s*bearer\s+)[^\s"']+/giu, "$1[redacted]")
    .replaceAll(/("Authorization"\s*:\s*"Bearer\s+)[^"]+(")/gu, "$1[redacted]$2")
    .replaceAll(/("apiKey"\s*:\s*")[^"]+(")/giu, "$1[redacted]$2")
    .replaceAll(/(api[_-]?key\s*[:=]\s*)[^\s"']+/giu, "$1[redacted]");
}
