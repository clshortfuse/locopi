/**
 * @param {unknown} error
 */
export function formatLocopiErrorMessage(error) {
  const message = errorMessage(error);
  const status = httpStatusFromMessage(message);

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
 */
export function localErrorForLanguageModel(error) {
  return new Error(formatLocopiErrorMessage(error), { cause: error });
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