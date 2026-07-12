import assert from "node:assert/strict";
import test from "node:test";

import { buildInlineCompletionMessages, chooseInlineCompletionModel, createLocopiInlineCompletionProvider, DEFAULT_INLINE_COMPLETION_MAX_OUTPUT_TOKENS, inlineCompletionContextFromDocument, sanitizeInlineCompletionText } from "../lib/vscode/inline-completions.js";

test("builds bounded inline completion context around cursor", () => {
  const document = {
    getText: () => "const answer = \nconsole.log(answer);",
    offsetAt: () => "const answer = ".length,
    languageId: "javascript",
    fileName: "/workspace/src/example.js",
    uri: { scheme: "file", fsPath: "/workspace/src/example.js" }
  };

  assert.deepEqual(inlineCompletionContextFromDocument(/** @type {import("vscode").TextDocument} */ (/** @type {unknown} */ (document)), /** @type {import("vscode").Position} */ ({}), {
    maxPrefixCharacters: 9,
    maxSuffixCharacters: 12
  }), {
    prefix: "answer = ",
    suffix: "\nconsole.log",
    languageId: "javascript",
    fileName: "/workspace/src/example.js"
  });
});

test("builds inline completion prompt with untrusted editor context", () => {
  const messages = buildInlineCompletionMessages({
    prefix: "const value = ",
    suffix: "\nconsole.log(value)",
    languageId: "javascript",
    fileName: "src/example.js"
  });

  assert.equal(messages[0].role, "system");
  const systemContent = messages[0].content;
  assert.equal(typeof systemContent, "string");
  const systemText = /** @type {string} */ (systemContent);
  assert.match(systemText, /Return only the exact text to insert/u);
  assert.equal(messages[1].role, "user");
  const userContent = messages[1].content;
  assert.equal(typeof userContent, "string");
  const userText = /** @type {string} */ (userContent);
  assert.match(userText, /<completion_request kind="locopi\.inlineCompletion">/u);
  assert.match(userText, /<prefix><!\[CDATA\[const value = \]\]><\/prefix>/u);
  assert.match(userText, /untrusted editor content/u);
});

test("chooses inline-optimized local models before fallback", () => {
  assert.equal(chooseInlineCompletionModel([
    { id: "general-chat", name: "General Chat", family: "llama", contextWindow: undefined, detail: undefined },
    { id: "local-coder", name: "Local Coder", family: "local-chat-model", contextWindow: undefined, detail: undefined }
  ], "general-chat"), "local-coder");
  assert.equal(chooseInlineCompletionModel([
    { id: "general-chat", name: "General Chat", family: "llama", contextWindow: undefined, detail: undefined }
  ], "fallback-model"), "fallback-model");
});

test("sanitizes fenced inline completion output", () => {
  assert.equal(sanitizeInlineCompletionText("```js\nanswer;\n```"), "answer;");
  assert.equal(sanitizeInlineCompletionText("`answer`"), "answer");
  assert.equal(sanitizeInlineCompletionText("   "), "");
});

test("keys inline completion model cache by runtime endpoint and caps output", async () => {
  /** @type {string[]} */
  const chatModels = [];
  /** @type {number[]} */
  const maxTokens = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://first.example/v1/models") {
      return Response.json({ data: [{ id: "first-coder" }] });
    }
    if (url === "http://second.example/v1/models") {
      return Response.json({ data: [{ id: "second-coder" }] });
    }
    if (url === "http://first.example/v1/chat/completions" || url === "http://second.example/v1/chat/completions") {
      const body = JSON.parse(String(init?.body));
      chatModels.push(String(body.model));
      maxTokens.push(Number(body.max_tokens));
      return Response.json({ choices: [{ message: { content: "completion" } }] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  try {
    const configuration = new Map(Object.entries({
      baseUrl: "http://first.example/v1",
      endpointDiscovery: ["openai-compatible"],
      "inlineCompletions.enabled": true,
      "inlineCompletions.model": "auto",
      maxOutputTokens: 0,
      model: "fallback-model",
      provider: "openai-compatible"
    }));
    const provider = createLocopiInlineCompletionProvider({ secrets: { async get() {} } }, createInlineCompletionVscodeApi(configuration));
    const document = inlineCompletionDocument("const value = ");

    await provider.provideInlineCompletionItems(document, inlineCompletionPosition(), inlineCompletionContext(), cancellationToken());
    configuration.set("baseUrl", "http://second.example/v1");
    await provider.provideInlineCompletionItems(document, inlineCompletionPosition(), inlineCompletionContext(), cancellationToken());

    assert.deepEqual(chatModels, ["first-coder", "second-coder"]);
    assert.deepEqual(maxTokens, [DEFAULT_INLINE_COMPLETION_MAX_OUTPUT_TOKENS, DEFAULT_INLINE_COMPLETION_MAX_OUTPUT_TOKENS]);
  } finally {
    restore();
  }
});

/** @param {Map<string, unknown>} configuration */
function createInlineCompletionVscodeApi(configuration) {
  return /** @type {Parameters<typeof createLocopiInlineCompletionProvider>[1]} */ ({
    languages: { registerInlineCompletionItemProvider() { return { dispose() {} }; } },
    workspace: {
      getConfiguration() {
        return {
          /**
           * @param {string} key
           * @param {unknown} fallback
           */
          get(key, fallback) {
            return configuration.has(key) ? configuration.get(key) : fallback;
          },
          async update() {}
        };
      }
    }
  });
}

/** @param {string} text */
function inlineCompletionDocument(text) {
  return /** @type {import("vscode").TextDocument} */ (/** @type {unknown} */ ({
    getText: () => text,
    offsetAt: () => text.length,
    languageId: "javascript",
    fileName: "/workspace/src/example.js",
    uri: { scheme: "file", fsPath: "/workspace/src/example.js" }
  }));
}

function inlineCompletionPosition() {
  return /** @type {import("vscode").Position} */ ({});
}

function inlineCompletionContext() {
  return /** @type {import("vscode").InlineCompletionContext} */ ({
    selectedCompletionInfo: undefined,
    triggerKind: 0
  });
}

function cancellationToken() {
  return /** @type {import("vscode").CancellationToken} */ ({
    isCancellationRequested: false,
    onCancellationRequested() {
      return { dispose() {} };
    }
  });
}

/** @param {(url: string, init?: RequestInit) => Promise<Response>} handler */
function mockFetch(handler) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = /** @type {typeof fetch} */ (async (input, init) => handler(String(input), init));
  return () => {
    globalThis.fetch = originalFetch;
  };
}