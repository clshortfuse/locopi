import assert from "node:assert/strict";
import test from "node:test";

import { assertOkResponse, readJsonResponse, signalWithIdleTimeout } from "../lib/local-api/http.js";
import { createLocopiLogger, logLocopiCompactionDiagnostics, logLocopiFailureDiagnostics, logLocopiRawToolCallViolation, logLocopiRequestComplete, logLocopiRequestDiagnostics, logLocopiStreamDeltaDiagnostics } from "../lib/vscode/diagnostics.js";
import { formatLocopiErrorMessage, localErrorForLanguageModel } from "../lib/vscode/errors.js";

function memoryLogger() {
  /** @type {{ level: string, message: string, error?: unknown }[]} */
  const entries = [];
  /** @type {import("../lib/vscode/diagnostics.js").LocopiLogger} */
  const logger = {
    info(message) {
      entries.push({ level: "info", message });
    },
    debug(message) {
      entries.push({ level: "debug", message });
    },
    error(message, error) {
      entries.push({ level: "error", message, error });
    },
    show() {},
    dispose() {}
  };
  return {
    entries,
    logger
  };
}

test("formats friendly Locopi errors", () => {
  assert.match(formatLocopiErrorMessage(new Error("Local endpoint request failed with HTTP 404 Not Found")), /provider, base URL, endpoint mode, and selected model/u);
  assert.match(formatLocopiErrorMessage(new Error("fetch failed ECONNREFUSED")), /could not connect/u);
  assert.match(formatLocopiErrorMessage(new Error("Local endpoint stream was idle for 120000ms.")), /stopped responding/u);
  assert.match(formatLocopiErrorMessage(new Error("Local endpoint stream was idle for 120000ms.")), /selected model is loaded/u);
  assert.equal(formatLocopiErrorMessage(new Error("LM Studio model \"Chat Model\" is not loaded. Load it in LM Studio before retrying.")), "LM Studio model \"Chat Model\" is not loaded. Load it in LM Studio before retrying.");
  assert.match(formatLocopiErrorMessage(new SyntaxError("Unexpected token < in JSON")), /invalid JSON/u);
  const wrapped = localErrorForLanguageModel("boom");
  assert.equal(wrapped.message, "Locopi request failed: boom");
  assert.equal(wrapped.cause, "boom");

  const LanguageModelError = {
    Blocked: (/** @type {string} */ message) => Object.assign(new Error(message), { code: "Blocked" }),
    NoPermissions: (/** @type {string} */ message) => Object.assign(new Error(message), { code: "NoPermissions" }),
    NotFound: (/** @type {string} */ message) => Object.assign(new Error(message), { code: "NotFound" })
  };
  assert.equal(localErrorForLanguageModel(new Error("HTTP 401 Unauthorized"), undefined, /** @type {never} */ ({ LanguageModelError })).code, "NoPermissions");
  assert.equal(localErrorForLanguageModel(new Error("HTTP 404 Not Found"), undefined, /** @type {never} */ ({ LanguageModelError })).code, "NotFound");
  assert.equal(localErrorForLanguageModel(new Error("HTTP 429 Too Many Requests"), undefined, /** @type {never} */ ({ LanguageModelError })).code, "Blocked");
  const cancelled = new AbortController();
  cancelled.abort();
  assert.equal(localErrorForLanguageModel(new Error("aborted"), cancelled.signal, /** @type {never} */ ({ LanguageModelError })).code, "Blocked");
});

test("writes diagnostics at configured debug levels", () => {
  const { entries, logger } = memoryLogger();
  logLocopiRequestDiagnostics(logger, "metadata", [{ role: "system", content: "Be local" }, { role: "user", content: "Hi" }], {
    source: "language-model",
    provider: "openai-compatible",
    model: "local model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace",
    sourceInstructions: "source",
    resolvedInstructions: "resolved",
    offeredTools: 2,
    localTools: 1,
    toolMode: "auto",
    toolNames: ["read_file"]
  });
  logLocopiStreamDeltaDiagnostics(logger, "events", "hello", { source: "language-model", model: "local model", chunks: 1, bytes: 5 });
  logLocopiRequestComplete(logger, "metadata", {
    source: "language-model",
    model: "local model",
    chunks: 1,
    bytes: 5,
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: undefined,
      totalTokens: 120,
      cachedTokens: 75,
      cacheStatus: "hit",
      cacheHitRatio: 75,
      usageKeys: ["prompt_tokens", "completion_tokens"],
      cacheFields: []
    }
  });
  logLocopiCompactionDiagnostics(logger, "metadata", {
    model: "local model",
    source: "model",
    contextWindow: 16_000,
    maxInputTokens: 12_000,
    maxOutputTokens: 4000,
    fallbackStrategy: "ninety-percent",
    useModelDefault: true
  });
  logLocopiFailureDiagnostics(logger, "off", new Error("hidden"));
  assert.equal(entries.filter((entry) => entry.level === "debug").length, 4);
  assert.match(entries.find((entry) => entry.message.includes("Locopi request prepared."))?.message ?? "", /requestKind=normal.*offeredTools=2 localTools=1 toolMode=auto toolNames=read_file/u);
  assert.match(entries.find((entry) => entry.message.includes("Locopi request completed."))?.message ?? "", /cacheHitRatio=75\.0%/u);
  assert.match(entries.at(-1)?.message ?? "", /Set locopi.debugLevel/u);
});

test("classifies compaction and conversation-summary request diagnostics", () => {
  const { entries, logger } = memoryLogger();
  const baseContext = {
    source: /** @type {const} */ ("language-model"),
    provider: "openai-compatible",
    model: "local model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace"
  };
  logLocopiRequestDiagnostics(logger, "metadata", [
    { role: "system", content: "Be local." },
    { role: "user", content: "<conversation-summary>\nOld work was summarized.\n</conversation-summary>" }
  ], baseContext);
  logLocopiRequestDiagnostics(logger, "metadata", [
    { role: "user", content: "The conversation has grown too large for the context window and must be compacted now." }
  ], baseContext);

  const prepared = entries.filter((entry) => entry.message.includes("Locopi request prepared.")).map((entry) => entry.message);
  assert.match(prepared[0], /requestKind=conversation-summary/u);
  assert.match(prepared[1], /requestKind=compaction/u);
});

test("summarizes image payloads without logging raw base64", () => {
  const { entries, logger } = memoryLogger();
  logLocopiRequestDiagnostics(logger, "metadata", [{
    role: "user",
    content: [
      { type: "text", text: "What is in this image?" },
      { type: "image", mimeType: "image/png", data: Buffer.from("red pixel").toString("base64") }
    ]
  }], {
    source: "language-model",
    provider: "openai-compatible",
    model: "vision model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace"
  });
  const line = entries.find((entry) => entry.message.includes("Locopi request prepared."))?.message ?? "";
  assert.match(line, /imageMessages=1/u);
  assert.match(line, /images=1/u);
  assert.match(line, /imageBytes=9/u);
  assert.match(line, /imageDigests=image\/png:9:sha256:[a-f0-9]{12}/u);
  assert.doesNotMatch(line, /cmVkIHBpeGVs/u);
});

test("redacts raw image data from payload diagnostics", () => {
  const { entries, logger } = memoryLogger();
  const rawImageData = Buffer.from("red pixel").toString("base64");
  logLocopiRequestDiagnostics(logger, "payloads", [{
    role: "user",
    content: [
      { type: "text", text: "What is in this image?" },
      { type: "image", mimeType: "image/png", data: rawImageData },
      { type: "text", text: `data:image/png;base64,${rawImageData}` }
    ]
  }], {
    source: "language-model",
    provider: "openai-compatible",
    model: "vision model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace"
  });
  const output = entries.map((entry) => entry.message).join("\n");
  assert.doesNotMatch(output, new RegExp(rawImageData, "u"));
  assert.match(output, /\[redacted:image\/png:9:sha256:[a-f0-9]{12}\]/u);
  assert.match(output, /data:image\/png;base64,\[redacted:image\/png:9:sha256:[a-f0-9]{12}\]/u);
});

test("warns when image-like attachments are mentioned without image payloads", () => {
  const { entries, logger } = memoryLogger();
  logLocopiRequestDiagnostics(logger, "metadata", [{ role: "user", content: "Please inspect file.png on the right side." }], {
    source: "language-model",
    provider: "openai-compatible",
    model: "local model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace"
  });
  assert.match(entries.find((entry) => entry.level === "info")?.message ?? "", /no image payload parts were received/u);
});

test("logs tool-call violations without raw arguments", () => {
  const { entries, logger } = memoryLogger();
  logLocopiRawToolCallViolation(logger, {
    source: "language-model",
    model: "local model",
    violation: {
      reason: "no-offered-tools",
      action: "suppressed",
      name: "read_file",
      index: 1
    }
  });
  const line = entries.find((entry) => entry.level === "info")?.message ?? "";
  assert.match(line, /tool call/u);
  assert.match(line, /tool=read_file/u);
  assert.match(line, /reason=no-offered-tools/u);
  assert.doesNotMatch(line, /filePath|example\.js/u);
});

test("redacts secrets in output channel logger", () => {
  /** @type {string[]} */
  const lines = [];
  const logger = createLocopiLogger({
    window: {
      createOutputChannel() {
        return {
          appendLine(value) {
            lines.push(value);
          },
          show() {},
          dispose() {}
        };
      }
    }
  });
  const jwt = "eyJheader.payload.signature";
  logger.info("apiKey=info-secret token=info-token");
  logger.debug(`url=https://localhost/?session=session-secret&api_key=query-secret jwt=${jwt}`);
  logger.error("Authorization: Bearer message-secret", { Authorization: "Bearer object-secret", apiKey: "object-secret", refresh_token: "refresh-secret" });
  const output = lines.join("\n");
  for (const secret of ["info-secret", "info-token", "session-secret", "query-secret", jwt, "message-secret", "object-secret", "refresh-secret"]) {
    assert.doesNotMatch(output, new RegExp(secret, "u"));
  }
  assert.match(output, /Authorization: \[redacted\]/u);
  assert.match(output, /"apiKey": "\[redacted\]"/u);
});

test("omits oversized payload diagnostics", () => {
  const { entries, logger } = memoryLogger();
  const largeText = "x".repeat(30_000);
  logLocopiRequestDiagnostics(logger, "payloads", [{ role: "user", content: largeText }], {
    source: "language-model",
    provider: "openai-compatible",
    model: "local model",
    baseUrl: "http://localhost:1234/v1",
    endpoint: "chat-completions",
    instructionsMode: "replace"
  });
  const output = entries.map((entry) => entry.message).join("\n");
  assert.match(output, /reason=payload-size-limit/u);
  assert.doesNotMatch(output, new RegExp("x".repeat(1000), "u"));
});

test("handles HTTP response helpers", async () => {
  await assertOkResponse(new Response("ok", { status: 200 }));
  await assert.rejects(assertOkResponse(new Response("not found", { status: 404, statusText: "Not Found" })), /HTTP 404 Not Found: not found/u);
  assert.deepEqual(await readJsonResponse(Response.json({ ok: true })), { ok: true });

  const secretDetail = JSON.stringify({ authorization: "Bearer response-secret", refresh_token: "refresh-secret", url: "https://localhost/?api_key=query-secret" });
  await assert.rejects(assertOkResponse(new Response(secretDetail, { status: 500, statusText: "Failure" })), (error) => {
    const message = error instanceof Error ? error.message : String(error);
    assert.doesNotMatch(message, /response-secret|refresh-secret|query-secret/u);
    assert.match(message, /\[redacted\]/u);
    return true;
  });
});

test("bridges idle timeout and parent abort signals", () => {
  const parent = new AbortController();
  const bridged = signalWithIdleTimeout(parent.signal, 1000);
  parent.abort(new Error("cancelled"));
  assert.equal(bridged.signal?.aborted, true);
  bridged.dispose();
  const passthrough = signalWithIdleTimeout(parent.signal, 0);
  assert.equal(passthrough.signal, parent.signal);
  passthrough.dispose();
});
