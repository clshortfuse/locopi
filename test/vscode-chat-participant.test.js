import assert from "node:assert/strict";
import test from "node:test";

import { chatParticipantModelForRequest, createLocopiChatRequestHandler } from "../lib/vscode/chat-participant.js";
import { LOCOPI_OPENAI_ENDPOINTS, LOCOPI_PROVIDERS, readLocopiConfiguration } from "../lib/vscode/configuration.js";

/**
 * @param {Record<string, unknown>} [values]
 * @returns {import("../lib/vscode/configuration.js").ConfigurationApiLike}
 */
function configurationApi(values = {}) {
  return {
    workspace: {
      getConfiguration() {
        return {
          /**
           * @param {string} key
           * @param {unknown} defaultValue
           */
          get(key, defaultValue) {
            return Object.hasOwn(values, key) ? values[key] : defaultValue;
          },
          update() {
            return Promise.resolve();
          }
        };
      }
    }
  };
}

test("reads selected chat participant model source by default", () => {
  const configuration = readLocopiConfiguration(configurationApi());
  assert.equal(configuration.chatParticipantModelSource, "selected");
  assert.equal(configuration.editProgressIntervalMs, 30_000);
  assert.deepEqual(configuration.inlineCompletions, {
    enabled: false,
    model: "auto",
    maxPrefixCharacters: 6000,
    maxSuffixCharacters: 2000,
    timeoutMs: 10_000
  });
});

test("uses safe Unsloth Studio defaults and normalizes server tools", () => {
  const configuration = readLocopiConfiguration(configurationApi({
    provider: LOCOPI_PROVIDERS.unslothStudio,
    "unsloth.serverTools": ["python", "invalid", "python", "web_search"],
    "unsloth.sessionId": " session-1 "
  }));
  assert.equal(configuration.baseUrl, "http://localhost:8888/v1");
  assert.equal(configuration.authMode, "apiKey");
  assert.equal(configuration.inferenceProtocol, "auto");
  assert.equal(configuration.reasoningMode, "auto");
  assert.deepEqual(configuration.unslothServerTools, ["python", "web_search"]);
  assert.equal(configuration.unslothSessionId, "session-1");
});

test("normalizes inline completion configuration", () => {
  const configuration = readLocopiConfiguration(configurationApi({
    editProgressIntervalMs: 0,
    "inlineCompletions.enabled": true,
    "inlineCompletions.model": "local-coder",
    "inlineCompletions.maxPrefixCharacters": 100_000,
    "inlineCompletions.maxSuffixCharacters": -1,
    "inlineCompletions.timeoutMs": 0
  }));

  assert.equal(configuration.editProgressIntervalMs, undefined);
  assert.deepEqual(configuration.inlineCompletions, {
    enabled: true,
    model: "local-coder",
    maxPrefixCharacters: 50_000,
    maxSuffixCharacters: 0,
    timeoutMs: undefined
  });
});

test("uses selected Locopi model for chat participant requests", () => {
  const configuration = readLocopiConfiguration(configurationApi({
    model: "configured-model",
    chatParticipantModelSource: "selected"
  }));

  const selectedRequest = {
    model: {
      vendor: "locopi",
      id: "selected-model"
    }
  };
  assert.equal(chatParticipantModelForRequest(/** @type {import("vscode").ChatRequest} */ (selectedRequest), configuration), "selected-model");

  const copilotRequest = {
    model: {
      vendor: "copilot",
      id: "remote-model"
    }
  };
  assert.equal(chatParticipantModelForRequest(/** @type {import("vscode").ChatRequest} */ (copilotRequest), configuration), "configured-model");
});

test("uses configured model for chat participant requests when requested", () => {
  const configuration = readLocopiConfiguration(configurationApi({
    model: "configured-model",
    chatParticipantModelSource: "configured"
  }));

  const selectedRequest = {
    model: {
      vendor: "locopi",
      id: "selected-model"
    }
  };
  assert.equal(chatParticipantModelForRequest(/** @type {import("vscode").ChatRequest} */ (selectedRequest), configuration), "configured-model");
});

test("chat participant rejects a blank prompt without contacting the endpoint", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({});
  });
  try {
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (testVscodeApi({}))));
    /** @type {string[]} */
    const markdown = [];
    const result = await handler(
      /** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({ prompt: "   ", references: [], toolReferences: [] })),
      /** @type {import("vscode").ChatContext} */ ({ history: [] }),
      /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({ markdown(/** @type {string | import("vscode").MarkdownString} */ value) { markdown.push(String(value)); } })),
      cancellationToken()
    );
    assert.equal(requests, 0);
    assert.deepEqual(markdown, ["Send a prompt to Locopi."]);
    assert.deepEqual(result, {});
  } finally {
    restore();
  }
});

test("chat participant executes selected VS Code tools and streams follow-up text", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const expectedToolOutput = "file contents\n\n{\"ok\":true}\n\n{\"count\":1}\n\n[image/png data, 3 bytes]\n\n[application/pdf data]";
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return Response.json({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (bodies.length === 1) {
      assert.equal(body.tool_choice, "required");
      assert.deepEqual(body.tools, [{
        type: "function",
        function: {
          name: "read_file",
          description: "Read a file",
          parameters: { additionalProperties: false, properties: { filePath: { type: "string" } }, required: ["filePath"], type: "object" },
          strict: true
        }
      }]);
      return Response.json({ choices: [{ message: { tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: "{\"filePath\":\"test.js\"}" } }] } }] });
    }
    assert.equal(body.tool_choice, "auto");
    assert.deepEqual(body.messages.at(-2), { role: "assistant", content: "", tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: "{\"filePath\":\"test.js\"}" } }] });
    assert.deepEqual(body.messages.at(-1), { role: "tool", tool_call_id: "call-1", content: expectedToolOutput });
    return Response.json({ choices: [{ message: { content: "final answer" } }] });
  });

  try {
    /** @type {{ name: string, input: object, token: unknown }[]} */
    const invocations = [];
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ ({
      ...configurationApi({
        provider: LOCOPI_PROVIDERS.openaiCompatible,
        baseUrl: "http://localhost:1234/v1",
        openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
        endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible],
        model: "chat-model",
        toolStrict: true
      }),
      lm: {
        tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: { filePath: { type: "string" } }, required: ["filePath"] } }],
        /**
         * @param {string} name
         * @param {import("vscode").LanguageModelToolInvocationOptions<object>} options
         */
        async invokeTool(name, options) {
          invocations.push({ name, input: options.input, token: options.toolInvocationToken });
          return { content: [
            { value: "file contents" },
            { value: { ok: true } },
            { mimeType: "application/json; charset=utf-8", data: new TextEncoder().encode("{\"count\":1}") },
            { mimeType: "image/png", data: new Uint8Array([1, 2, 3]) },
            { mimeType: "application/pdf", data: undefined }
          ] };
        }
      },
      LanguageModelTextPart: class {},
      LanguageModelToolCallPart: class {},
      LanguageModelChatMessageRole: { Assistant: 2, User: 1 },
      LanguageModelChatToolMode: { Required: 1 },
      EventEmitter: class { event = () => ({ dispose() {} }); fire() {} },
      Uri: { parse: (/** @type {string} */ value) => ({ value }) },
      chat: { createChatParticipant() { return { dispose() {} }; } }
    })));

    /** @type {string[]} */
    const markdown = [];
    /** @type {string[]} */
    const progress = [];
    const result = await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Read test.js",
      command: undefined,
      references: [],
      model: { vendor: "locopi", id: "chat-model", name: "Chat Model" },
      toolReferences: [{ name: "read_file" }],
      toolInvocationToken: "tool-token"
    })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ ({
      markdown(/** @type {string | import("vscode").MarkdownString} */ value) { markdown.push(String(value)); },
      progress(value) { progress.push(value); }
    }), cancellationToken());

    assert.deepEqual(invocations, [{ name: "read_file", input: { filePath: "test.js" }, token: "tool-token" }]);
    assert.deepEqual(progress, ["Running read_file."]);
    assert.deepEqual(markdown, ["final answer"]);
    assert.equal(bodies.length, 2);
    assert.deepEqual(result?.metadata?.locopiReplay, {
      version: 1,
      visibleAssistantText: "final answer",
      messages: [
        { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: { filePath: "test.js" } }] },
        { role: "tool", toolCallId: "call-1", content: expectedToolOutput }
      ]
    });
  } finally {
    restore();
  }
});

test("chat participant treats task_complete as terminal", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return Response.json({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({
      choices: [{
        message: {
          tool_calls: [{
            id: "call-complete",
            type: "function",
            function: { name: "task_complete", arguments: "{\"summary\":\"Implemented and verified.\"}" }
          }]
        }
      }]
    });
  });

  try {
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (testVscodeApi({
      provider: LOCOPI_PROVIDERS.openaiCompatible,
      baseUrl: "http://localhost:1234/v1",
      openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
      endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible],
      model: "chat-model"
    }, {
      tools: [{ name: "task_complete", description: "Complete the task", inputSchema: { type: "object", properties: { summary: { type: "string" } } } }],
      async invokeTool() {
        return { content: [] };
      }
    }))));
    /** @type {string[]} */
    const markdown = [];
    const result = await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Finish",
      references: [],
      model: { vendor: "locopi", id: "chat-model" },
      toolReferences: [{ name: "task_complete" }]
    })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
      markdown(/** @type {string | import("vscode").MarkdownString} */ value) { markdown.push(String(value)); },
      progress() {}
    })), cancellationToken());

    assert.equal(bodies.length, 1);
    assert.deepEqual(markdown, ["Implemented and verified."]);
    assert.deepEqual(result?.metadata?.locopiReplay, {
      version: 1,
      visibleAssistantText: "Implemented and verified.",
      messages: [
        { role: "assistant", content: "", toolCalls: [{ callId: "call-complete", name: "task_complete", input: { summary: "Implemented and verified." } }] },
        { role: "tool", toolCallId: "call-complete", content: "" }
      ]
    });
  } finally {
    restore();
  }
});

test("chat participant renders reasoning as thinking progress", async () => {
  const restore = mockFetch(async (url) => {
    if (url.endsWith("/models")) {
      return Response.json({ data: [{ id: "chat-model" }] });
    }
    return Response.json({ choices: [{ message: { reasoning_content: "considering", content: "answer" } }] });
  });
  class ChatResponseThinkingProgressPart {
    /**
     * @param {string} value
     * @param {string | undefined} id
     * @param {Record<string, unknown> | undefined} metadata
     */
    constructor(value, id, metadata) {
      this.value = value;
      this.id = id;
      this.metadata = metadata;
    }
  }

  try {
    const vscode = { ...testVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "chat-model", endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible] }), ChatResponseThinkingProgressPart };
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (vscode)));
    /** @type {ChatResponseThinkingProgressPart[]} */
    const pushed = [];
    /** @type {string[]} */
    const markdown = [];
    await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({ prompt: "Think", references: [], model: { vendor: "locopi", id: "chat-model" }, toolReferences: [] })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
      /** @param {string | import("vscode").MarkdownString} value */
      markdown(value) { markdown.push(String(value)); },
      progress() {},
      /** @param {ChatResponseThinkingProgressPart} part */
      push(part) { pushed.push(part); }
    })), cancellationToken());

    assert.deepEqual(markdown, ["answer"]);
    assert.deepEqual(pushed.map((part) => ({ value: part.value, metadata: part.metadata })), [
      { value: "considering", metadata: { locopi_hidden_progress: "reasoning" } },
      { value: "", metadata: { locopi_hidden_progress: "reasoning", vscode_reasoning_done: true } }
    ]);
  } finally {
    restore();
  }
});

for (const denialPoint of ["property access", "construction"]) {
  test(`chat participant uses markdown when native Chat thinking-part ${denialPoint} is denied`, async () => {
    const restore = mockFetch(async (url) => {
      if (url.endsWith("/models")) {
        return Response.json({ data: [{ id: "chat-model" }] });
      }
      return Response.json({ choices: [{ message: { reasoning_content: "considering", content: "answer" } }] });
    });
    /** @type {string[]} */
    const logs = [];

    try {
      const vscode = testVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "chat-model", endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible] });
      if (denialPoint === "property access") {
        Object.defineProperty(vscode, "ChatResponseThinkingProgressPart", {
          get() {
            throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: languageModelThinkingPart");
          }
        });
      } else {
        Object.defineProperty(vscode, "ChatResponseThinkingProgressPart", {
          value: class {
            constructor() {
              throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: languageModelThinkingPart");
            }
          }
        });
      }
      const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (vscode)), {
        logger: { info(message) { logs.push(message); }, debug() {}, error() {}, show() {}, dispose() {} }
      });
      /** @type {string[]} */
      const markdown = [];
      /** @type {string[]} */
      const progress = [];

      const result = await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({ prompt: "Think", references: [], model: { vendor: "locopi", id: "chat-model" }, toolReferences: [] })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
        markdown(/** @type {string | import("vscode").MarkdownString} */ value) { markdown.push(String(value)); },
        progress(/** @type {string} */ value) { progress.push(value); },
        push() {}
      })), cancellationToken());

      assert.deepEqual(markdown, ["considering", "answer"]);
      assert.deepEqual(progress, []);
      assert.deepEqual(result?.metadata?.locopiReplay, { version: 1, visibleAssistantText: "answer", messages: [] });
      assert.ok(logs.some((message) => message.includes("using markdown fallback") && message.includes("CANNOT use API proposal: languageModelThinkingPart")));
    } finally {
      restore();
    }
  });
}

test("chat participant continues stateful LM Studio native responses", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/models") {
      return new Response("not found", { status: 404 });
    }
    if (url === "http://localhost:1234/api/v1/models") {
      return Response.json({ models: [{ type: "llm", key: "chat-model", loaded_instances: [{ id: "instance-1" }] }] });
    }
    assert.equal(url, "http://localhost:1234/api/v1/chat");
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ response_id: "response-2", output: [{ type: "message", content: "continued" }], stats: { input_tokens: 2, total_output_tokens: 1 } });
  });

  try {
    const vscode = testVscodeApi({
      provider: LOCOPI_PROVIDERS.lmstudioRest,
      baseUrl: "http://localhost:1234",
      inferenceProtocol: "lmstudio-rest",
      endpointDiscovery: [LOCOPI_PROVIDERS.lmstudioRest],
      model: "chat-model",
      "lmstudio.statefulChat": true
    });
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (vscode)));
    /** @type {string[]} */
    const markdown = [];
    const result = await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Continue",
      references: [],
      model: { vendor: "locopi", id: "chat-model" },
      toolReferences: []
    })), /** @type {import("vscode").ChatContext} */ (/** @type {unknown} */ ({ history: [
      { prompt: "First" },
      {
        response: [{ value: { value: "first answer" } }],
        result: { metadata: { locopiServerState: { provider: LOCOPI_PROVIDERS.lmstudioRest, baseUrl: "http://localhost:1234", model: "chat-model", responseId: "response-1" } } }
      }
    ] })), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
      /** @param {string | import("vscode").MarkdownString} value */
      markdown(value) { markdown.push(String(value)); },
      progress() {}
    })), cancellationToken());

    assert.equal(requestBody?.previous_response_id, "response-1");
    assert.equal(requestBody?.input, "Continue");
    assert.deepEqual(markdown, ["continued"]);
    assert.deepEqual(result?.metadata?.locopiServerState, {
      version: 1,
      provider: LOCOPI_PROVIDERS.lmstudioRest,
      baseUrl: "http://localhost:1234",
      model: "chat-model",
      responseId: "response-2"
    });
  } finally {
    restore();
  }
});

test("chat participant surfaces empty local responses", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return Response.json({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return Response.json({ choices: [{ message: { content: "" } }] });
  });

  try {
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (testVscodeApi({
      provider: LOCOPI_PROVIDERS.openaiCompatible,
      baseUrl: "http://localhost:1234/v1",
      openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
      endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible],
      model: "chat-model"
    }))));

    /** @type {string[]} */
    const markdown = [];
    await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Say something",
      command: undefined,
      references: [],
      model: { vendor: "locopi", id: "chat-model", name: "Chat Model" },
      toolReferences: [],
      toolInvocationToken: "tool-token"
    })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ ({
      markdown(value) { markdown.push(String(value)); }
    }), cancellationToken());

    assert.deepEqual(markdown, ["The local model returned an empty response."]);
  } finally {
    restore();
  }
});

test("chat participant reports cancellation without an empty-response fallback", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  });

  try {
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (testVscodeApi({
      provider: LOCOPI_PROVIDERS.openaiCompatible,
      baseUrl: "http://localhost:1234/v1",
      model: "chat-model"
    }))));
    /** @type {string[]} */
    const markdown = [];

    await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Cancel",
      references: [],
      model: { vendor: "locopi", id: "chat-model" },
      toolReferences: []
    })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
      markdown(/** @type {string | import("vscode").MarkdownString} */ value) { markdown.push(String(value)); },
      progress() {}
    })), cancellationToken(true));

    assert.equal(requests, 0);
    assert.deepEqual(markdown, ["Locopi request was cancelled."]);
  } finally {
    restore();
  }
});

test("chat participant surfaces empty local responses after tool results", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return Response.json({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (bodies.length === 1) {
      return Response.json({ choices: [{ message: { tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: "{\"filePath\":\"test.js\"}" } }] } }] });
    }
    return Response.json({ choices: [{ message: { content: "" } }] });
  });

  try {
    const handler = createLocopiChatRequestHandler({ secrets: { async get() {} } }, /** @type {Parameters<typeof createLocopiChatRequestHandler>[1]} */ (/** @type {unknown} */ (testVscodeApi({
      provider: LOCOPI_PROVIDERS.openaiCompatible,
      baseUrl: "http://localhost:1234/v1",
      openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
      endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible],
      model: "chat-model",
      toolStrict: true
    }, {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: { filePath: { type: "string" } }, required: ["filePath"] } }],
      async invokeTool() {
        return { content: [{ value: "file contents" }] };
      }
    }))));

    /** @type {string[]} */
    const markdown = [];
    await handler(/** @type {import("vscode").ChatRequest} */ (/** @type {unknown} */ ({
      prompt: "Read test.js",
      command: undefined,
      references: [],
      model: { vendor: "locopi", id: "chat-model", name: "Chat Model" },
      toolReferences: [{ name: "read_file" }],
      toolInvocationToken: "tool-token"
    })), /** @type {import("vscode").ChatContext} */ ({ history: [] }), /** @type {import("vscode").ChatResponseStream} */ (/** @type {unknown} */ ({
      /** @param {string} value */
      markdown(value) { markdown.push(String(value)); },
      progress() {}
    })), cancellationToken());

    assert.deepEqual(markdown, ["The local model returned an empty response after the last tool result.\n\nfile contents"]);
  } finally {
    restore();
  }
});

/** @param {(url: string, init?: RequestInit) => Promise<Response>} handler */
function mockFetch(handler) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = /** @type {typeof fetch} */ (async (input, init) => handler(String(input), init));
  return () => {
    globalThis.fetch = originalFetch;
  };
}

/** @param {boolean} [requested] */
function cancellationToken(requested = false) {
  return /** @type {import("vscode").CancellationToken} */ ({
    isCancellationRequested: requested,
    onCancellationRequested() {
      return { dispose() {} };
    }
  });
}

/**
 * @param {Record<string, unknown>} configuration
 * @param {{ tools?: unknown[], invokeTool?: VscodeLmApi["invokeTool"] }} [lm]
 */
function testVscodeApi(configuration, lm = {}) {
  return {
    ...configurationApi(configuration),
    lm: {
      tools: lm.tools ?? [],
      /**
       * @param {string} name
       * @param {import("vscode").LanguageModelToolInvocationOptions<object>} options
       * @param {import("vscode").CancellationToken} [token]
       */
      async invokeTool(name, options, token) {
        if (lm.invokeTool) {
          return lm.invokeTool(name, options, token);
        }
        return { content: [] };
      }
    },
    LanguageModelTextPart: class {},
    LanguageModelToolCallPart: class {},
    LanguageModelChatMessageRole: { Assistant: 2, User: 1 },
    LanguageModelChatToolMode: { Required: 1 },
    EventEmitter: class { event = () => ({ dispose() {} }); fire() {} },
    Uri: { parse: (/** @type {string} */ value) => ({ value }) },
    chat: { createChatParticipant() { return { dispose() {} }; } }
  };
}

/** @typedef {{ invokeTool: (name: string, options: import("vscode").LanguageModelToolInvocationOptions<object>, token?: import("vscode").CancellationToken) => Thenable<import("vscode").LanguageModelToolResult> | Promise<import("vscode").LanguageModelToolResult> }} VscodeLmApi */
