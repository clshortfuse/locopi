/**
 * @param {unknown} error
 * @param {AbortSignal | undefined} [signal]
 */
export function formatLocopiErrorMessage(error, signal) {
  const message = errorMessage(error);
  const status = httpStatusFromMessage(message);

  if (signal?.aborted || /cancelled|canceled/iu.test(message)) {
    return "Locopi request was cancelled.";
  }

  if (status === 401 || status === 403) {
    return "Locopi could not authenticate with the local endpoint. Check locopi.authMode and the stored API key.";
  }

  if (status === 404) {
    return "Locopi received HTTP 404 from the local endpoint. Check the provider, base URL, endpoint mode, and selected model.";
  }

  if (status === 429) {
    return "The local endpoint rate-limited Locopi. Wait briefly or reduce concurrent requests.";
  }

  if (status && status >= 500) {
    return `The local endpoint failed with HTTP ${status}. Check the local server logs for details.`;
  }

  if (/fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|connect\s+ECONN/u.test(message)) {
    return "Locopi could not connect to the local endpoint. Check that the local server is running and the configured base URL is correct.";
  }

  if (/LM Studio model .+ is not loaded|No LM Studio model is loaded/u.test(message)) {
    return message;
  }

  if (/idle for \d+ms|aborted|AbortError/u.test(message)) {
    return "The local endpoint stopped responding before the request completed. If you are using LM Studio, make sure the selected model is loaded. Otherwise, increase locopi.streamIdleTimeoutMs or check the local server.";
  }

  if (/Unexpected token|not valid JSON|JSON/u.test(message)) {
    return "The local endpoint returned an invalid JSON or stream payload. Check that the selected provider and endpoint mode match the server.";
  }

  return `Locopi request failed: ${message || "unknown error"}`;
}

/**
 * @param {unknown} error
 * @param {AbortSignal | undefined} [signal]
 * @param {{ LanguageModelError: typeof import("vscode").LanguageModelError } | undefined} [vscode]
 * @returns {Error & { code?: string }}
 */
export function localErrorForLanguageModel(error, signal, vscode) {
  const message = errorMessage(error);
  const status = httpStatusFromMessage(message);
  if (vscode?.LanguageModelError) {
    if (signal?.aborted || /cancelled|canceled/iu.test(message)) {
      return vscode.LanguageModelError.Blocked("Locopi request was cancelled.");
    }
    if (status === 401 || status === 403 || /unauthorized|forbidden|permission/iu.test(message)) {
      return vscode.LanguageModelError.NoPermissions(formatLocopiErrorMessage(error, signal));
    }
    if (status === 404 || /model .+ not found|model .+ does not exist/iu.test(message)) {
      return vscode.LanguageModelError.NotFound("The requested Locopi model or local endpoint route was not found.");
    }
    if (status === 429 || /rate limit|quota|idle for \d+ms/iu.test(message)) {
      return vscode.LanguageModelError.Blocked(formatLocopiErrorMessage(error, signal));
    }
  }
  return new Error(formatLocopiErrorMessage(error, signal), { cause: error });
}

/** @param {unknown} error */
function errorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string" ? error : String(error ?? "");
}

/** @param {string} message */
function httpStatusFromMessage(message) {
  const match = /HTTP\s+(\d{3})/u.exec(message);
  return match ? Number(match[1]) : undefined;
}