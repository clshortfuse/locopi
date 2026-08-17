import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createLocopiChatReplayMetadata, EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT, localMessageImages, localMessagesFromChatContext, localMessagesFromVscodeLanguageModelMessages, messagesToTranscript, repairLocalToolReplay, sourceInstructionsFromVscodeLanguageModelMessages, splitSystemMessages } from "../lib/local-api/chat-messages.js";
import { downloadLmStudioRestModel, getLmStudioRestModelDownloadStatus, listLmStudioRestModels, lmStudioRestEventDelta, loadLmStudioRestModel, streamLmStudioRestChatParts, unloadLmStudioRestModel } from "../lib/local-api/lmstudio-rest.js";
import { listOllamaModels, ollamaChatDelta, streamOllamaChat } from "../lib/local-api/ollama.js";
import { inferenceProtocolOrder, listLocalModels, lmStudioRestDiscoveryBaseUrls, ollamaDiscoveryBaseUrls, openAICompatibleDiscoveryBaseUrls, streamLocalChatParts } from "../lib/local-api/client.js";
import { listOpenAICompatibleModels, readLocalUsageSummary, readOpenAIChatCompletionDelta, readOpenAIChatCompletionReasoningDelta, readOpenAIResponseDelta, readOpenAIResponseReasoningDelta } from "../lib/local-api/openai-compatible.js";
import { conversationDigest, rememberConversationContinuation, resetConversationContinuations, resolveConversationContinuation } from "../lib/local-api/continuation.js";
import { emptyLocalResponseText, hydrateLocalMessagesWithVscodeImageResources, languageModelInformationFromLocalModel, languageModelTokenLimits } from "../lib/vscode/language-model-provider.js";
import { LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS, LOCOPI_COMPACTION_FALLBACK_STRATEGIES, LOCOPI_DEBUG_LEVELS, LOCOPI_DISCOVERY_SOURCES, LOCOPI_INFERENCE_PROTOCOLS, LOCOPI_OPENAI_ENDPOINTS, LOCOPI_PROVIDERS, reasoningEffortFromValue, resolveChatInstructions } from "../lib/vscode/configuration.js";

const VSCODE_STUB = {
  LanguageModelChatMessageRole: {
    Assistant: 2,
    User: 1
  }
};

test("extracts OpenAI chat completion deltas", () => {
  assert.equal(readOpenAIChatCompletionDelta({ choices: [{ delta: { content: "hello" } }] }), "hello");
  assert.equal(readOpenAIChatCompletionDelta({ choices: [{ delta: {} }] }), "");
});

test("extracts OpenAI chat completion reasoning deltas", () => {
  assert.equal(readOpenAIChatCompletionReasoningDelta({ choices: [{ delta: { reasoning_content: "thinking" } }] }), "thinking");
  assert.equal(readOpenAIChatCompletionReasoningDelta({ choices: [{ delta: { reasoning: "thinking" } }] }), "thinking");
  assert.equal(readOpenAIChatCompletionReasoningDelta({ choices: [{ delta: { thinking: "thinking" } }] }), "thinking");
  assert.equal(readOpenAIChatCompletionReasoningDelta({ choices: [{ delta: {} }] }), "");
});

test("extracts local usage cache summaries", () => {
  assert.deepEqual(readLocalUsageSummary({
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: { cached_tokens: 75 }
    }
  }), {
    inputTokens: 100,
    outputTokens: 20,
    reasoningTokens: undefined,
    totalTokens: 120,
    cachedTokens: 75,
    cacheStatus: "hit",
    cacheHitRatio: 75,
    usageKeys: ["completion_tokens", "prompt_tokens", "prompt_tokens_details", "total_tokens"],
    cacheFields: []
  });

  assert.equal(readLocalUsageSummary({ response: { usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } } })?.totalTokens, 5);
});

test("extracts OpenAI Responses deltas", () => {
  assert.equal(readOpenAIResponseDelta({ type: "response.output_text.delta", delta: "hello" }), "hello");
  assert.equal(readOpenAIResponseDelta({ type: "response.created" }), "");
});

test("extracts OpenAI Responses reasoning deltas", () => {
  assert.equal(readOpenAIResponseReasoningDelta({ type: "response.reasoning_summary_text.delta", delta: "thinking" }), "thinking");
  assert.equal(readOpenAIResponseReasoningDelta({ type: "response.reasoning_text.delta", delta: "thinking" }), "thinking");
  assert.equal(readOpenAIResponseReasoningDelta({ reasoning: "thinking" }), "thinking");
  assert.equal(readOpenAIResponseReasoningDelta({ type: "response.created" }), "");
});

test("extracts LM Studio REST message deltas", () => {
  assert.equal(lmStudioRestEventDelta({ type: "message.delta", content: "hello" }), "hello");
  assert.equal(lmStudioRestEventDelta({ type: "chat.start" }), "");
});

test("streams rich LM Studio native chat events and continuation state", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const events = [
    { type: "model_load.start" },
    { type: "model_load.progress", progress: 0.5 },
    { type: "reasoning.delta", content: "Think" },
    { type: "message.delta", content: "Answer" },
    {
      type: "chat.end",
      result: {
        response_id: "response-2",
        output: [{ type: "reasoning", content: "Think" }, { type: "message", content: "Answer" }],
        stats: { input_tokens: 12, total_output_tokens: 5, reasoning_output_tokens: 2 }
      }
    }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async (url, init) => {
    assert.equal(url, "http://localhost:1234/api/v1/chat");
    requestBody = JSON.parse(String(init?.body));
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLmStudioRestChatParts({
      baseUrl: "http://localhost:1234/api/v1",
      model: "local-chat-model",
      messages: [
        { role: "system", content: "Be precise." },
        { role: "assistant", content: "Old response" },
        { role: "user", content: [{ type: "text", text: "New prompt" }, { type: "image", mimeType: "image/png", data: "aW1hZ2U=" }] }
      ],
      maxOutputTokens: 256,
      temperature: 0.2,
      reasoningMode: "on",
      previousResponseId: "response-1",
      integrations: ["mcp/playwright"]
    })) {
      parts.push(part);
    }

    assert.deepEqual(requestBody, {
      model: "local-chat-model",
      input: [
        { type: "message", content: "New prompt" },
        { type: "image", data_url: "data:image/png;base64,aW1hZ2U=" }
      ],
      stream: true,
      store: true,
      system_prompt: "Be precise.",
      max_output_tokens: 256,
      temperature: 0.2,
      reasoning: "on",
      previous_response_id: "response-1",
      integrations: ["mcp/playwright"]
    });
    assert.deepEqual(parts, [
      { type: "progress", message: "Loading LM Studio model…" },
      { type: "progress", message: "Loading LM Studio model… 50%" },
      { type: "reasoning", text: "Think" },
      { type: "text", text: "Answer" },
      {
        type: "usage",
        usage: {
          inputTokens: 12,
          outputTokens: 5,
          reasoningTokens: 2,
          totalTokens: 17,
          cachedTokens: undefined,
          cacheStatus: "unknown",
          cacheHitRatio: undefined,
          usageKeys: ["input_tokens", "total_output_tokens", "reasoning_output_tokens"],
          cacheFields: []
        }
      },
      { type: "metadata", responseId: "response-2" }
    ]);
  } finally {
    restore();
  }
});

test("supports LM Studio native model listing and lifecycle endpoints", async () => {
  /** @type {{ url: string, body?: unknown }[]} */
  const requests = [];
  const restore = mockFetch(async (url, init) => {
    requests.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (url.endsWith("/models")) {
      return jsonResponse({ models: [
        {
          type: "llm",
          key: "repo/model",
          display_name: "Model",
          architecture: "local-family",
          params_string: "7B",
          quantization: { name: "Q4_K_M" },
          max_context_length: 65_536,
          capabilities: { vision: true, trained_for_tool_use: true },
          loaded_instances: [{ id: "instance-1", config: { context_length: 32_768 } }]
        },
        { type: "embedding", key: "embed-model" }
      ] });
    }
    if (url.includes("/download/status/")) {
      return jsonResponse({ status: "completed" });
    }
    return jsonResponse({ ok: true, job_id: "job-1" });
  });
  try {
    assert.deepEqual(await listLmStudioRestModels({ baseUrl: "http://localhost:1234/api/v1" }), [{
      id: "repo/model",
      name: "Model",
      kind: "llm",
      family: "local-family",
      detail: "7B · Q4_K_M",
      contextWindow: 32_768,
      vision: true,
      toolCalling: true,
      loaded: true,
      instanceId: "instance-1"
    }]);
    await loadLmStudioRestModel({ baseUrl: "http://localhost:1234/api/v1", model: "repo/model", contextLength: 32_768, flashAttention: true, echoLoadConfig: true });
    await unloadLmStudioRestModel({ baseUrl: "http://localhost:1234/api/v1", instanceId: "instance-1" });
    await downloadLmStudioRestModel({ baseUrl: "http://localhost:1234/api/v1", model: "repo/model", quantization: "Q4_K_M" });
    assert.deepEqual(await getLmStudioRestModelDownloadStatus({ baseUrl: "http://localhost:1234/api/v1", jobId: "owner/model Q4" }), { status: "completed" });
    assert.deepEqual(requests.slice(1), [
      { url: "http://localhost:1234/api/v1/models/load", body: { model: "repo/model", context_length: 32_768, flash_attention: true, echo_load_config: true } },
      { url: "http://localhost:1234/api/v1/models/unload", body: { instance_id: "instance-1" } },
      { url: "http://localhost:1234/api/v1/models/download", body: { model: "repo/model", quantization: "Q4_K_M" } },
      { url: "http://localhost:1234/api/v1/models/download/status/owner%2Fmodel%20Q4" }
    ]);
  } finally {
    restore();
  }
});

test("selects capability-aware inference protocol orders", () => {
  assert.deepEqual(inferenceProtocolOrder(testConfiguration({ provider: LOCOPI_PROVIDERS.lmstudioRest }), false), ["responses", "chat-completions", "lmstudio-rest"]);
  assert.deepEqual(inferenceProtocolOrder(testConfiguration({ provider: LOCOPI_PROVIDERS.lmstudioRest }), true), ["responses", "chat-completions"]);
  assert.deepEqual(inferenceProtocolOrder(testConfiguration({ provider: LOCOPI_PROVIDERS.unslothStudio }), false), ["responses", "chat-completions"]);
  assert.deepEqual(inferenceProtocolOrder(testConfiguration({ provider: LOCOPI_PROVIDERS.lmstudioRest, inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.lmstudioRest }), true), ["lmstudio-rest"]);
  assert.throws(() => inferenceProtocolOrder(testConfiguration({ provider: LOCOPI_PROVIDERS.unslothStudio, inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.lmstudioRest })), /requires the lmstudio-rest provider/u);
});

test("sends explicit Unsloth reasoning and server-tool options", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:8888/v1/models") {
      assert.equal(/** @type {Record<string, string>} */ (init?.headers ?? {}).Authorization, "Bearer sk-unsloth-test");
      return jsonResponse({ data: [{ id: "unsloth-model" }] });
    }
    assert.equal(url, "http://localhost:8888/v1/responses");
    requestBody = JSON.parse(String(init?.body));
    return sseResponse("data: {\"type\":\"response.output_text.delta\",\"delta\":\"done\"}\n\n");
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: "sk-unsloth-test",
      configuration: testConfiguration({
        provider: LOCOPI_PROVIDERS.unslothStudio,
        baseUrl: "http://localhost:8888/v1",
        inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.responses,
        reasoningMode: "on",
        unslothServerTools: ["python", "web_search"],
        unslothSessionId: "session-1"
      })
    }, [{ role: "user", content: "Research this." }], "unsloth-model")) {
      parts.push(part);
    }
    assert.equal(requestBody?.enable_thinking, true);
    assert.equal(requestBody?.enable_tools, true);
    assert.deepEqual(requestBody?.enabled_tools, ["python", "web_search"]);
    assert.equal(requestBody?.session_id, "session-1");
    assert.deepEqual(parts, [{ type: "text", text: "done" }]);
  } finally {
    restore();
  }
});

test("extracts Ollama chat deltas", () => {
  assert.equal(ollamaChatDelta({ message: { role: "assistant", content: "hello" }, done: false }), "hello");
  assert.equal(ollamaChatDelta({ done: true }), "");
});

test("lists Ollama models with native metadata", async () => {
  const restore = mockFetch(async (url, init) => {
    assert.equal(url, "http://localhost:11434/api/tags");
    assert.equal(/** @type {Record<string, string>} */ (init?.headers ?? {}).Authorization, "Bearer test-key");
    return jsonResponse({
      models: [
        { name: "local-chat:latest", details: { family: "llama" } },
        { model: "local-coder:latest" },
        { details: { family: "missing-name" } },
        "not-a-model"
      ]
    });
  });
  try {
    const models = await listOllamaModels({ baseUrl: "http://localhost:11434", apiKey: "test-key" });

    assert.deepEqual(models, [
      { id: "local-chat:latest", name: "local-chat:latest", family: "llama" },
      { id: "local-coder:latest", name: "local-coder:latest", family: undefined }
    ]);
  } finally {
    restore();
  }
});

test("streams Ollama chat with options and image payloads", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    assert.equal(url, "http://localhost:11434/api/chat");
    assert.equal(/** @type {Record<string, string>} */ (init?.headers ?? {}).Authorization, "Bearer test-key");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonLinesResponse([
      { message: { role: "assistant", content: "hel" }, done: false },
      { message: { role: "assistant", content: "lo" }, done: true }
    ]);
  });
  try {
    const chunks = [];
    for await (const text of streamOllamaChat({
      baseUrl: "http://localhost:11434",
      model: "local-vision:latest",
      messages: [{
        role: "user",
        content: [
          { type: "text", text: "Describe this image." },
          { type: "image", data: "base64-image", mimeType: "image/png" }
        ]
      }],
      apiKey: "test-key",
      maxOutputTokens: 64,
      temperature: 0.25
    })) {
      chunks.push(text);
    }

    assert.deepEqual(chunks, ["hel", "lo"]);
    assert.deepEqual(bodies, [{
      model: "local-vision:latest",
      messages: [{ role: "user", content: "Describe this image.", images: ["base64-image"] }],
      stream: true,
      options: { num_predict: 64, temperature: 0.25 }
    }]);
  } finally {
    restore();
  }
});

test("splits system messages and creates transcript", () => {
  const split = splitSystemMessages([
    { role: "system", content: "Be terse." },
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello" }
  ]);
  assert.equal(split.system, "Be terse.");
  assert.equal(messagesToTranscript(split.messages), "USER: Hi\n\nASSISTANT: Hello");
});

test("drops VS Code source instructions unless configured otherwise", () => {
  const messages = [
    { role: 1, name: undefined, content: [{ value: "You are an expert AI programming assistant. <instructions>Keep hidden.</instructions>" }] },
    { role: 1, name: undefined, content: [{ value: "Actual prompt" }] }
  ];
  const source = sourceInstructionsFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB);
  assert.equal(source, "You are an expert AI programming assistant. <instructions>Keep hidden.</instructions>");
  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "user", content: "Actual prompt" }
  ]);
});

test("does not duplicate tool results as user messages", () => {
  const messages = [
    { role: 2, name: undefined, content: [{ callId: "call-1", name: "edit_file", input: { filePath: "test.js" } }] },
    { role: 1, name: undefined, content: [{ callId: "call-1", content: [{ value: "The file was edited." }] }] }
  ];
  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "edit_file", input: { filePath: "test.js" } }] },
    { role: "tool", toolCallId: "call-1", content: "The file was edited." }
  ]);
});

test("preserves JSON-like and binary tool results in language model replay", () => {
  const messages = [
    { role: 2, name: undefined, content: [{ callId: "call-1", name: "inspect", input: {} }] },
    { role: 1, name: undefined, content: [{ callId: "call-1", content: [
      { value: { ok: true } },
      { mimeType: "application/problem+json; charset=utf-8", data: new TextEncoder().encode("{\"detail\":\"bad\"}") },
      { mimeType: "image/png", data: new Uint8Array([1, 2, 3]) },
      { mimeType: "application/pdf" }
    ] }] }
  ];
  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "inspect", input: {} }] },
    { role: "tool", toolCallId: "call-1", content: "{\"ok\":true}\n\n{\"detail\":\"bad\"}\n\n[image/png data, 3 bytes]\n\n[application/pdf data]" }
  ]);
});

test("omits explicitly hidden language model progress from assistant replay", () => {
  const messages = [{
    role: 2,
    name: undefined,
    content: [
      { value: "private reasoning", metadata: { locopi_hidden_progress: "reasoning" } },
      { value: "tool still running", metadata: { locopi_hidden_progress: "tool-progress" } },
      { value: "visible answer" }
    ]
  }];
  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "assistant", content: "visible answer" }
  ]);
});

test("drops Locopi empty response fallback from language model replay", () => {
  const messages = [
    { role: 2, name: undefined, content: [{ value: `${EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT}\n\nThe following files were successfully edited: test.js` }] },
    { role: 1, name: undefined, content: [{ value: "next prompt" }] }
  ];
  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "user", content: "next prompt" }
  ]);
});

test("drops Locopi empty response fallback from chat participant replay", () => {
  const context = {
    history: [{
      response: [{ value: { value: `${EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT}\n\nTool output` } }]
    }]
  };
  assert.deepEqual(localMessagesFromChatContext(/** @type {import("vscode").ChatContext} */ (/** @type {unknown} */ (context)), "next prompt"), [
    { role: "user", content: "next prompt" }
  ]);
});

test("restores validated chat participant tool replay metadata", () => {
  const messages = localMessagesFromChatContext(/** @type {import("vscode").ChatContext} */ (/** @type {unknown} */ ({ history: [
    { prompt: "Read a file" },
    {
      response: [{ value: { value: "Done" } }],
      result: {
        metadata: {
          locopiReplay: [
            { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: { filePath: "test.js" } }] },
            { role: "tool", toolCallId: "call-1", content: "contents" },
            { role: "tool", toolCallId: 42, content: "invalid" }
          ]
        }
      }
    }
  ] })), "Continue");

  assert.deepEqual(messages, [
    { role: "user", content: "Read a file" },
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: { filePath: "test.js" } }] },
    { role: "tool", toolCallId: "call-1", content: "contents" },
    { role: "assistant", content: "Done" },
    { role: "user", content: "Continue" }
  ]);
});

test("uses versioned authoritative visible chat replay and rejects future versions", () => {
  const versioned = localMessagesFromChatContext(/** @type {import("vscode").ChatContext} */ (/** @type {unknown} */ ({ history: [{
    response: [
      { value: { value: "private reasoning", metadata: { locopi_hidden_progress: "reasoning" } } },
      { value: { value: "host-rendered answer" } }
    ],
    result: { metadata: { locopiReplay: {
      version: 1,
      visibleAssistantText: "authoritative answer",
      messages: [
        { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: {} }] },
        { role: "tool", toolCallId: "call-1", content: "contents" }
      ]
    } } }
  }] })), "Continue");
  assert.deepEqual(versioned, [
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: {} }] },
    { role: "tool", toolCallId: "call-1", content: "contents" },
    { role: "assistant", content: "authoritative answer" },
    { role: "user", content: "Continue" }
  ]);

  const future = localMessagesFromChatContext(/** @type {import("vscode").ChatContext} */ (/** @type {unknown} */ ({ history: [{
    response: [{ value: { value: "visible fallback" } }],
    result: { metadata: { locopiReplay: { version: 99, visibleAssistantText: "must not replay", messages: [] } } }
  }] })), "");
  assert.deepEqual(future, [{ role: "assistant", content: "visible fallback" }]);
});

test("bounds versioned replay by UTF-8 bytes without splitting tool exchanges", () => {
  /** @type {import("../lib/local-api/chat-messages.js").LocalChatMessage[]} */
  const messages = [];
  for (let index = 0; index < 100; index += 1) {
    messages.push(
      { role: "assistant", content: "", toolCalls: [{ callId: `call-${index}`, name: "read_file", input: { index } }] },
      { role: "tool", toolCallId: `call-${index}`, content: `result-${index}:${"x".repeat(10_000)}` }
    );
  }
  const replay = createLocopiChatReplayMetadata(messages, "😀".repeat(100_000));
  assert.ok(new TextEncoder().encode(JSON.stringify(replay)).byteLength <= 256 * 1024);
  assert.equal(replay.version, 1);
  assert.equal(replay.messages.at(-1)?.toolCallId, "call-99");
  assert.ok(replay.messages.length > 0);
  assert.equal(replay.messages.length % 2, 0);
  for (let index = 0; index < replay.messages.length; index += 2) {
    assert.equal(replay.messages[index]?.role, "assistant");
    assert.equal(replay.messages[index + 1]?.role, "tool");
    assert.equal(replay.messages[index]?.toolCalls?.[0]?.callId, replay.messages[index + 1]?.toolCallId);
  }
});

test("keeps VS Code compaction summaries in language model replay", () => {
  const summary = "<conversation-summary>\nOld work was summarized.\n</conversation-summary>";
  const messages = [
    { role: 1, name: undefined, content: [{ value: "read package metadata" }] },
    { role: 2, name: undefined, content: [{ value: "package metadata loaded" }] },
    { role: 1, name: undefined, content: [{ value: summary }] },
    { role: 1, name: undefined, content: [{ value: "continue" }] }
  ];

  assert.deepEqual(localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB), [
    { role: "user", content: "read package metadata" },
    { role: "assistant", content: "package metadata loaded" },
    { role: "user", content: `${summary}\n\ncontinue` }
  ]);
});

test("converts VS Code image data parts to local image content", () => {
  const messages = [
    { role: 1, name: undefined, content: [{ value: "Describe it." }, { mimeType: "image/png", data: new Uint8Array([1, 2, 3, 4]) }] }
  ];
  const localMessages = localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB);
  assert.equal(localMessages.length, 1);
  assert.deepEqual(localMessageImages(localMessages[0]), [{ type: "image", mimeType: "image/png", data: "AQIDBA==" }]);
  assert.equal(messagesToTranscript(localMessages), "USER: Describe it.");
});

test("ignores VS Code image data parts on assistant messages", () => {
  const messages = [
    { role: 2, name: undefined, content: [{ value: "Here is an image." }, { mimeType: "image/png", data: new Uint8Array([1, 2, 3, 4]) }] }
  ];
  const localMessages = localMessagesFromVscodeLanguageModelMessages(/** @type {import("vscode").LanguageModelChatRequestMessage[]} */ (messages), VSCODE_STUB);
  assert.equal(localMessages.length, 1);
  assert.deepEqual(localMessageImages(localMessages[0]), []);
  assert.equal(messagesToTranscript(localMessages), "ASSISTANT: Here is an image.");
});

test("does not hydrate VS Code chat response image resources from message text", async () => {
  const uri = "vscode-chat-response-resource://local/tool/123/4/file.png";
  const vscode = /** @type {Parameters<typeof hydrateLocalMessagesWithVscodeImageResources>[1]} */ (/** @type {unknown} */ ({
    ...VSCODE_STUB,
    Uri: { parse: (/** @type {string} */ value) => ({ value }) },
    workspace: {
      fs: {
        async readFile() {
          throw new Error("chat response image resources should not be hydrated");
        }
      }
    }
  }));
  const localMessages = await hydrateLocalMessagesWithVscodeImageResources([
    { role: "tool", toolCallId: "123", content: `Done. [Image was previously shown to you. Image URI: ${uri}]` },
    { role: "assistant", content: "Here is the image." },
    { role: "user", content: `What is on the right side? ${uri}` }
  ], vscode);
  assert.deepEqual(localMessageImages(localMessages.at(-1) ?? { role: "user", content: "" }), []);
});

test("does not hydrate historical tool image resources onto follow-up messages", async () => {
  const uri = "vscode-chat-response-resource://local/tool/123/4/file.png";
  const vscode = /** @type {Parameters<typeof hydrateLocalMessagesWithVscodeImageResources>[1]} */ (/** @type {unknown} */ ({
    ...VSCODE_STUB,
    Uri: { parse: (/** @type {string} */ value) => ({ value }) },
    workspace: {
      fs: {
        async readFile() {
          throw new Error("historical tool images should not be read");
        }
      }
    }
  }));
  const localMessages = await hydrateLocalMessagesWithVscodeImageResources([
    { role: "tool", toolCallId: "123", content: `Done. [Image was previously shown to you. Image URI: ${uri}]` },
    { role: "assistant", content: "Here is the image." },
    { role: "user", content: "What is on the right side?" }
  ], vscode);
  assert.deepEqual(localMessageImages(localMessages.at(-1) ?? { role: "user", content: "" }), []);
});

test("repairs orphaned tool replay entries", () => {
  assert.deepEqual(repairLocalToolReplay([
    { role: "assistant", content: "", toolCalls: [{ callId: "kept", name: "read_file", input: {} }, { callId: "orphan", name: "edit_file", input: {} }] },
    { role: "tool", toolCallId: "kept", content: "file contents" },
    { role: "tool", toolCallId: "never-called", content: "orphan output" },
    { role: "user", content: "next prompt" }
  ]), [
    { role: "assistant", content: "", toolCalls: [{ callId: "kept", name: "read_file", input: {} }] },
    { role: "tool", toolCallId: "kept", content: "file contents" },
    { role: "user", content: "next prompt" }
  ]);
});

test("repairs interleaved and duplicate tool replay globally", () => {
  assert.deepEqual(repairLocalToolReplay([
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: {} }, { callId: "call-1", name: "duplicate", input: {} }] },
    { role: "assistant", content: "interleaved progress" },
    { role: "tool", toolCallId: "call-1", content: "contents" },
    { role: "tool", toolCallId: "call-1", content: "duplicate output" }
  ]), [
    { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: {} }] },
    { role: "tool", toolCallId: "call-1", content: "contents" },
    { role: "assistant", content: "interleaved progress" }
  ]);
});

test("resolves Locopi instruction replacements and placement", () => {
  /** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */
  const baseConfiguration = {
    provider: LOCOPI_PROVIDERS.openaiCompatible,
    model: "local-model",
    baseUrl: "http://localhost:1234/v1",
    inferenceProtocol: "auto",
    openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
    endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES],
    authMode: /** @type {const} */ ("none"),
    autoLoadModels: true,
    maxOutputTokens: 0,
    maxInputTokens: 0,
    temperature: undefined,
    reasoningMode: "auto",
    streamIdleTimeoutMs: 120_000,
    editProgressIntervalMs: 30_000,
    inlineCompletions: { enabled: false, model: "auto", maxPrefixCharacters: 6000, maxSuffixCharacters: 2000, timeoutMs: 10_000 },
    chatParticipantModelSource: "selected",
    imageInput: "auto",
    toolCalling: "auto",
    toolStrict: true,
    lmstudioStatefulChat: true,
    lmstudioMcpPlugins: [],
    unslothServerTools: [],
    unslothSessionId: "",
    useModelDefaultCompactionLimit: true,
    compactionFallbackStrategy: LOCOPI_COMPACTION_FALLBACK_STRATEGIES.ninetyPercent,
    debugLevel: LOCOPI_DEBUG_LEVELS.off,
    chatInstructions: "Custom instructions.",
    chatInstructionsPlacement: LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS.off,
    chatRegexFlags: "g",
    chatInstructionsRegexReplacements: { "Microsoft preamble": "Local preamble" },
    chatToolDescriptionRegexReplacements: {}
  };
  assert.equal(resolveChatInstructions("Microsoft preamble", baseConfiguration), "Local preamble");
  assert.equal(resolveChatInstructions("Microsoft preamble", { ...baseConfiguration, chatInstructionsPlacement: LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS.replace }), "Custom instructions.");
  assert.equal(resolveChatInstructions("Microsoft preamble", { ...baseConfiguration, chatInstructionsPlacement: LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS.append }), "Local preamble\n\nCustom instructions.");
});

test("resolves model and fallback compaction token limits", () => {
  /** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */
  const configuration = {
    provider: LOCOPI_PROVIDERS.openaiCompatible,
    model: "local-model",
    baseUrl: "http://localhost:1234/v1",
    inferenceProtocol: "auto",
    openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
    endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES],
    authMode: "none",
    autoLoadModels: true,
    maxOutputTokens: 0,
    maxInputTokens: 0,
    temperature: undefined,
    reasoningMode: "auto",
    streamIdleTimeoutMs: 120_000,
    editProgressIntervalMs: 30_000,
    inlineCompletions: { enabled: false, model: "auto", maxPrefixCharacters: 6000, maxSuffixCharacters: 2000, timeoutMs: 10_000 },
    chatParticipantModelSource: "selected",
    imageInput: "auto",
    toolCalling: "auto",
    toolStrict: true,
    lmstudioStatefulChat: true,
    lmstudioMcpPlugins: [],
    unslothServerTools: [],
    unslothSessionId: "",
    useModelDefaultCompactionLimit: true,
    compactionFallbackStrategy: LOCOPI_COMPACTION_FALLBACK_STRATEGIES.ninetyPercent,
    debugLevel: LOCOPI_DEBUG_LEVELS.off,
    chatInstructions: "",
    chatInstructionsPlacement: LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS.off,
    chatRegexFlags: "g",
    chatInstructionsRegexReplacements: {},
    chatToolDescriptionRegexReplacements: {}
  };
  assert.deepEqual(languageModelTokenLimits({ id: "ctx", name: "ctx", contextWindow: 32_000 }, configuration), {
    contextWindow: 32_000,
    defaultInputTokens: 14_054,
    maxInputTokens: 14_054,
    maxOutputTokens: 16_384,
    source: "model-fallback"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "huge", name: "huge", contextWindow: 262_144 }, configuration), {
    contextWindow: 262_144,
    defaultInputTokens: 221_184,
    maxInputTokens: 221_184,
    maxOutputTokens: 16_384,
    source: "model-fallback"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "huge", name: "huge", contextWindow: 262_144 }, { ...configuration, maxInputTokens: 32_768 }), {
    contextWindow: 262_144,
    defaultInputTokens: 32_768,
    maxInputTokens: 32_768,
    maxOutputTokens: 16_384,
    source: "model-capped"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "huge", name: "huge", contextWindow: 262_144 }, { ...configuration, useModelDefaultCompactionLimit: false }), {
    contextWindow: 128_000,
    defaultInputTokens: 100_454,
    maxInputTokens: 100_454,
    maxOutputTokens: 16_384,
    source: "fallback"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "ctx", name: "ctx", contextWindow: 32_000 }, { ...configuration, maxOutputTokens: 4096 }), {
    contextWindow: 32_000,
    defaultInputTokens: 25_113,
    maxInputTokens: 25_113,
    maxOutputTokens: 4096,
    source: "model-fallback"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "fallback", name: "fallback" }, { ...configuration, useModelDefaultCompactionLimit: false }), {
    contextWindow: 128_000,
    defaultInputTokens: 100_454,
    maxInputTokens: 100_454,
    maxOutputTokens: 16_384,
    source: "fallback"
  });
  assert.deepEqual(languageModelTokenLimits({ id: "fallback", name: "fallback" }, { ...configuration, useModelDefaultCompactionLimit: false, compactionFallbackStrategy: LOCOPI_COMPACTION_FALLBACK_STRATEGIES.full }), {
    contextWindow: 128_000,
    defaultInputTokens: 111_616,
    maxInputTokens: 111_616,
    maxOutputTokens: 16_384,
    source: "fallback"
  });
});

test("derives metadata discovery URLs from server and endpoint base URLs", () => {
  const configuration = {
    baseUrl: "http://localhost:1234/v1",
  };
  assert.deepEqual(openAICompatibleDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (configuration)), ["http://localhost:1234/v1"]);
  assert.deepEqual(lmStudioRestDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (configuration)), []);
  assert.deepEqual(ollamaDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (configuration)), []);

  const rootConfiguration = { ...configuration, baseUrl: "http://localhost:1234" };
  assert.deepEqual(openAICompatibleDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (rootConfiguration)), ["http://localhost:1234", "http://localhost:1234/v1"]);
  assert.deepEqual(lmStudioRestDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (rootConfiguration)), ["http://localhost:1234", "http://localhost:1234/api/v1"]);
  assert.deepEqual(ollamaDiscoveryBaseUrls(/** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ (rootConfiguration)), ["http://localhost:1234"]);
});

test("discovers OpenAI-compatible base URLs by models response shape instead of path suffix", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ data: [] });
    }
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    return jsonResponse({ models: [] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234",
        endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible]
      })
    });
    assert.deepEqual(models.map(({ id, name }) => ({ id, name })), [{ id: "chat-model", name: "chat-model" }]);
  } finally {
    restore();
  }
});

test("reads llama.cpp OpenAI-compatible model modalities from companion metadata", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/props?autoload=false") {
      return Response.json({}, { status: 404 });
    }
    assert.equal(url, "http://localhost:1234/v1/models");
    return jsonResponse({
      object: "list",
      data: [{
        id: "example/local-vision-model-GGUF:Q4_TEST",
        object: "model",
        owned_by: "llamacpp",
        meta: {
          n_ctx: 8192,
          n_ctx_train: 131_072
        }
      }],
      models: [{
        name: "Local Vision Model",
        model: "example/local-vision-model-GGUF:Q4_TEST",
        capabilities: ["completion", "multimodal"],
        architecture: {
          input_modalities: ["text", "image"],
          output_modalities: ["text"]
        },
        details: {
          family: "local-vision"
        }
      }]
    });
  });
  try {
    const models = await listOpenAICompatibleModels({ baseUrl: "http://localhost:1234/v1" });
    assert.deepEqual(models, [{
      id: "example/local-vision-model-GGUF:Q4_TEST",
      name: "Local Vision Model",
      family: "local-vision",
      detail: "llamacpp · input: text, image · output: text",
      contextWindow: 8192,
      vision: true,
      toolCalling: undefined
    }]);

    const information = languageModelInformationFromLocalModel(models[0], testConfiguration());
    assert.equal(information.detail, "$(locopi) llamacpp · input: text, image · output: text");
    assert.equal(information.capabilities?.imageInput, true);
    assert.equal(Reflect.get(information, "isBYOK"), true);
  } finally {
    restore();
  }
});

test("reads llama.cpp tool support from server props", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/props?autoload=false") {
      return jsonResponse({
        default_generation_settings: {
          n_ctx: 262_144
        },
        modalities: {
          vision: false,
          audio: false
        },
        chat_template_caps: {
          supports_object_arguments: true,
          supports_tool_calls: true,
          supports_tools: true
        }
      });
    }
    assert.equal(url, "http://localhost:1234/v1/models");
    return jsonResponse({
      object: "list",
      data: [{
        id: "local-llamacpp-model.gguf",
        object: "model",
        owned_by: "llamacpp",
        meta: {
          n_ctx: 262_144,
          n_ctx_train: 262_144
        }
      }],
      models: [{
        name: "local-llamacpp-model.gguf",
        model: "local-llamacpp-model.gguf",
        capabilities: ["completion"],
        details: {
          format: "gguf"
        }
      }]
    });
  });
  try {
    const models = await listOpenAICompatibleModels({ baseUrl: "http://localhost:1234/v1" });
    assert.deepEqual(models, [{
      id: "local-llamacpp-model.gguf",
      name: "local-llamacpp-model.gguf",
      family: "llamacpp",
      detail: "llamacpp · completion",
      contextWindow: 262_144,
      vision: false,
      toolCalling: true
    }]);
    assert.deepEqual(urls, ["http://localhost:1234/v1/models", "http://localhost:1234/props?autoload=false"]);

    const information = languageModelInformationFromLocalModel(models[0], testConfiguration());
    assert.equal(information.capabilities?.imageInput, false);
    assert.equal(information.capabilities?.toolCalling, true);
    assert.equal(Reflect.get(information, "isBYOK"), true);
  } finally {
    restore();
  }
});

test("sends reasoning_effort on OpenAI-compatible chat completions", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse({ data: [{ id: "q38" }] });
    }
    assert.equal(url, "http://localhost:8080/v1/chat/completions");
    requestBody = JSON.parse(String(init?.body));
    return sseResponse("data: {\"choices\":[{\"delta\":{\"content\":\"done\"}}]}\n\n");
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:8080/v1",
        inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.chatCompletions
      })
    }, [{ role: "user", content: "Think briefly." }], "q38", { reasoningEffort: "low" })) {
      parts.push(part);
    }
    assert.equal(requestBody?.reasoning_effort, "low");
    assert.deepEqual(parts, [{ type: "text", text: "done" }]);
  } finally {
    restore();
  }
});

test("keeps assistant thinking parts out of replayed content", () => {
  // A string-valued thinking part is structurally identical to a text part, which is how
  // reasoning leaks into content when it is not detected.
  class LanguageModelThinkingPart {
    /** @param {string | string[]} value */
    constructor(value) {
      this.value = value;
    }
  }
  const vscode = {
    LanguageModelChatMessageRole: VSCODE_STUB.LanguageModelChatMessageRole,
    LanguageModelThinkingPart
  };
  const messages = [
    { role: 1, content: [{ value: "Refactor this." }] },
    {
      role: 2,
      content: [
        new LanguageModelThinkingPart("I should use early returns."),
        { value: "Here is the refactor." }
      ]
    },
    { role: 1, content: [{ value: "Now explain it." }] }
  ];

  const local = localMessagesFromVscodeLanguageModelMessages(
    /** @type {never} */ (messages),
    /** @type {never} */ (vscode)
  );
  const assistant = local.find((message) => message.role === "assistant");
  assert.equal(assistant?.content, "Here is the refactor.", "reasoning must not be merged into content");

  // An array-valued thinking part must be excluded too.
  const arrayLocal = localMessagesFromVscodeLanguageModelMessages(
    /** @type {never} */ ([{ role: 2, content: [new LanguageModelThinkingPart(["a", "b"]), { value: "answer" }] }]),
    /** @type {never} */ (vscode)
  );
  assert.equal(arrayLocal[0]?.content, "answer");
});

test("continues a conversation server-side and sends only the new items", async () => {
  resetConversationContinuations();
  /** @type {Record<string, unknown>[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse({ data: [{ id: "q38" }] });
    }
    assert.ok(url.endsWith("/responses"), `expected the responses endpoint, got ${url}`);
    bodies.push(JSON.parse(String(init?.body)));
    return sseResponse(
      "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_abc\"}}\n\n"
      + "data: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\n\n"
      // The completed event is what makes the response continuable; the id on `response.created`
      // belongs to a response the endpoint has not finished storing yet.
      + "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_abc\"}}\n\n"
    );
  });

  const configuration = testConfiguration({
    baseUrl: "http://localhost:8080/v1",
    inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.responses,
    openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses
  });

  try {
    // Turn 1: nothing known yet, so the full history goes out with no continuation.
    const first = [{ role: "user", content: "reverse a string" }];
    for await (const part of streamLocalChatParts({ apiKey: undefined, configuration }, /** @type {never} */ (first), "q38")) {
      void part;
    }
    assert.equal(bodies[0].previous_response_id, undefined);
    assert.equal(bodies[0].store, true);

    // Turn 2: history starts with turn 1, so only the NEW items should be sent. The assistant turn
    // is dropped because the endpoint already holds its own copy of what it generated.
    const second = [
      { role: "user", content: "reverse a string" },
      { role: "assistant", content: "s[::-1]" },
      { role: "user", content: "make it a one-liner" }
    ];
    for await (const part of streamLocalChatParts({ apiKey: undefined, configuration }, /** @type {never} */ (second), "q38")) {
      void part;
    }
    assert.equal(bodies[1].previous_response_id, "resp_abc");
    assert.equal(bodies[1].input, "make it a one-liner", "only the new user turn should be sent");
  } finally {
    restore();
  }
});

test("an unfinished response is not remembered for continuation", async () => {
  // A stream that stops before `response.completed` -- a cancelled turn, or a client that gave up
  // during a long prefill -- leaves the endpoint holding nothing to continue from. Recording its id
  // anyway made the NEXT turn ask to continue from it, which the endpoint answered with a full
  // reset: one cancellation turned into a complete re-prefill, and at ~100k tokens that is another
  // minute of silence which could itself be cancelled.
  resetConversationContinuations();
  /** @type {Record<string, unknown>[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse({ data: [{ id: "q38" }] });
    }
    bodies.push(JSON.parse(String(init?.body)));
    // Created and a delta, but no completion.
    return sseResponse(
      "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_unfinished\"}}\n\n"
      + "data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n"
    );
  });

  const configuration = testConfiguration({
    baseUrl: "http://localhost:8080/v1",
    inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.responses,
    openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses
  });

  try {
    const first = [{ role: "user", content: "reverse a string" }];
    for await (const part of streamLocalChatParts({ apiKey: undefined, configuration }, /** @type {never} */ (first), "q38")) {
      void part;
    }

    const second = [
      { role: "user", content: "reverse a string" },
      { role: "assistant", content: "partial" },
      { role: "user", content: "make it a one-liner" }
    ];
    for await (const part of streamLocalChatParts({ apiKey: undefined, configuration }, /** @type {never} */ (second), "q38")) {
      void part;
    }

    assert.equal(bodies[1].previous_response_id, undefined,
      "an unfinished response must not be offered as a continuation point");
    assert.ok(Array.isArray(bodies[1].input), "the full history should be sent instead");
  } finally {
    restore();
  }
});

test("continuation falls back to the full history when the conversation is unknown", async () => {
  resetConversationContinuations();
  /** @type {Record<string, unknown>[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse({ data: [{ id: "q38" }] });
    }
    bodies.push(JSON.parse(String(init?.body)));
    return sseResponse("data: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\n\n");
  });
  try {
    // A rewritten/compacted history matches nothing: send everything rather than splice the wrong
    // conversation onto the request.
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:8080/v1",
        inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.responses,
        openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses
      })
    }, /** @type {never} */ ([
      { role: "user", content: "unrelated" },
      { role: "assistant", content: "reply" },
      { role: "user", content: "next" }
    ]), "q38")) {
      void part;
    }
    assert.equal(bodies[0].previous_response_id, undefined);
    assert.ok(Array.isArray(bodies[0].input), "the whole history should be sent as typed items");
  } finally {
    restore();
  }
});

test("conversation digest and continuation resolution", () => {
  resetConversationContinuations();
  const turn1 = /** @type {never} */ ([{ role: "user", content: "a" }]);
  const turn2 = /** @type {never} */ ([
    { role: "user", content: "a" },
    { role: "assistant", content: "b", toolCalls: [{ callId: "c1", name: "t", input: {} }] },
    { role: "tool", toolCallId: "c1", content: "result" },
    { role: "user", content: "c" }
  ]);

  // Digest is content-sensitive: a different tool result must not match.
  assert.notEqual(conversationDigest(turn1), conversationDigest(turn2));
  assert.equal(conversationDigest(turn1), conversationDigest(/** @type {never} */ ([{ role: "user", content: "a" }])));

  assert.equal(resolveConversationContinuation(turn2), undefined, "nothing remembered yet");

  rememberConversationContinuation(turn1, "resp_1");
  const resolved = resolveConversationContinuation(turn2);
  assert.equal(resolved?.previousResponseId, "resp_1");
  // Leading assistant turn stripped; the tool result and the new user turn remain.
  assert.deepEqual(resolved?.delta.map((message) => message.role), ["tool", "user"]);

  // A delta containing only assistant turns has nothing new to send, so it declines rather than
  // issuing a request the endpoint cannot advance.
  const assistantOnly = resolveConversationContinuation(/** @type {never} */ ([
    { role: "user", content: "a" },
    { role: "assistant", content: "only assistant" }
  ]));
  assert.equal(assistantOnly, undefined);
});

test("exposes thinking effort inline in the chat input, not buried in the config panel", () => {
  const information = languageModelInformationFromLocalModel(
    { id: "q38", name: "q38", contextWindow: 262_144 },
    testConfiguration()
  );
  const schema = /** @type {{ properties?: Record<string, Record<string, unknown>> }} */ (
    Reflect.get(information, "configurationSchema")
  );
  const effort = /** @type {Record<string, unknown>} */ (schema?.properties?.reasoningEffort);
  assert.ok(effort, "the model must advertise a thinking-effort option");
  // "navigation" is what VS Code renders beside the model name; anything else hides it in the
  // model configuration panel where users will not find it.
  assert.equal(effort.group, "navigation");
  assert.equal(effort.title, "Thinking Effort");
  const values = /** @type {string[]} */ (effort.enum);
  const labels = /** @type {string[]} */ (effort.enumItemLabels);
  const descriptions = /** @type {string[]} */ (effort.enumDescriptions);
  assert.deepEqual(values, ["auto", "none", "minimal", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(labels, ["Auto", "None", "Minimal", "Low", "Medium", "High", "Extra High"]);
  assert.equal(values.length, labels.length);
  assert.equal(values.length, descriptions.length);
  assert.equal(effort.default, "auto");
});

test("offers only the thinking-effort levels the endpoint advertises", () => {
  // NInfer's template accepts none/low/medium/xhigh and rejects minimal/high with a 400, so
  // offering the full set turns the menu into a source of failed requests.
  const advertised = languageModelInformationFromLocalModel(
    { id: "q38", name: "q38", contextWindow: 262_144, reasoningEfforts: ["xhigh", "none", "low", "medium"] },
    testConfiguration()
  );
  const schema = /** @type {{ properties?: Record<string, Record<string, unknown>> }} */ (
    Reflect.get(advertised, "configurationSchema")
  );
  const effort = /** @type {Record<string, unknown>} */ (schema?.properties?.reasoningEffort);
  // Menu order is canonical, not the order the endpoint happened to list.
  assert.deepEqual(effort.enum, ["auto", "none", "low", "medium", "xhigh"]);
  assert.deepEqual(effort.enumItemLabels, ["Auto", "None", "Low", "Medium", "Extra High"]);
  assert.equal(/** @type {string[]} */ (effort.enumDescriptions).length, 5);

  // An unknown level is ignored rather than offered.
  const partial = languageModelInformationFromLocalModel(
    { id: "q38", name: "q38", reasoningEfforts: ["low", "nonsense"] },
    testConfiguration()
  );
  const partialSchema = /** @type {{ properties?: Record<string, Record<string, unknown>> }} */ (
    Reflect.get(partial, "configurationSchema")
  );
  assert.deepEqual(partialSchema?.properties?.reasoningEffort?.enum, ["auto", "low"]);
});

test("sends the per-request reasoning effort from the model configuration UI", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse({ data: [{ id: "q38" }] });
    }
    requestBody = JSON.parse(String(init?.body));
    return sseResponse("data: {\"choices\":[{\"delta\":{\"content\":\"done\"}}]}\n\n");
  });
  try {
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:8080/v1",
        inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.chatCompletions
      })
    }, [{ role: "user", content: "Be quick." }], "q38", { reasoningEffort: "none" })) {
      void part;
    }
    assert.equal(requestBody?.reasoning_effort, "none");
  } finally {
    restore();
  }
});

test("parses per-request reasoning effort values from the model configuration UI", () => {
  assert.equal(reasoningEffortFromValue("medium"), "medium");
  // "auto" is the UI's inherit option and must not reach the wire.
  assert.equal(reasoningEffortFromValue("auto"), undefined);
  // Untrusted values collapse to "send nothing" rather than being forwarded blindly.
  assert.equal(reasoningEffortFromValue("enormous"), undefined);
  assert.equal(reasoningEffortFromValue(7), undefined);
  assert.equal(reasoningEffortFromValue(null), undefined);
  // How absence actually arrives: a stored configuration object with no such key.
  const storedConfiguration = /** @type {Record<string, unknown>} */ ({});
  assert.equal(reasoningEffortFromValue(storedConfiguration.reasoningEffort), undefined);
});

test("prefers llama.cpp loaded context over GGUF training context", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/props?autoload=false") {
      return jsonResponse({
        default_generation_settings: {
          n_ctx: 65_536
        }
      });
    }
    assert.equal(url, "http://localhost:1234/v1/models");
    return jsonResponse({
      object: "list",
      data: [{
        id: "local-llamacpp-model.gguf",
        object: "model",
        owned_by: "llamacpp",
        meta: {
          n_ctx_train: 262_144
        }
      }]
    });
  });
  try {
    const models = await listOpenAICompatibleModels({ baseUrl: "http://localhost:1234/v1" });
    assert.equal(models[0]?.contextWindow, 65_536);
  } finally {
    restore();
  }
});

test("reads llama.cpp metadata from a captured running-server fixture", async () => {
  const fixture = await readJsonFixture("llamacpp-running-server-metadata.json");
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/props?autoload=false") {
      return jsonResponse(/** @type {{ props: unknown }} */ (fixture).props);
    }
    assert.equal(url, "http://localhost:1234/v1/models");
    return jsonResponse(/** @type {{ models: unknown }} */ (fixture).models);
  });
  try {
    const models = await listOpenAICompatibleModels({ baseUrl: "http://localhost:1234/v1" });
    assert.deepEqual(models, [{
      id: "local-llamacpp-running-model.gguf",
      name: "local-llamacpp-running-model.gguf",
      family: "llamacpp",
      detail: "llamacpp · completion, multimodal",
      contextWindow: 262_144,
      vision: true,
      toolCalling: true
    }]);
    assert.deepEqual(urls, ["http://localhost:1234/v1/models", "http://localhost:1234/props?autoload=false"]);
  } finally {
    restore();
  }
});

test("uses selected discovery sources as a checkbox-style override", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    return jsonResponse({ data: [{ id: "chat-model" }] });
  });
  try {
    await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({ endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible] })
    });
    assert.deepEqual(urls, ["http://localhost:1234/models"]);
  } finally {
    restore();
  }
});

test("does not leak models from any separate Ollama server", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ error: "Unexpected endpoint or method. (GET /models)" });
    }
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    if (url === "http://localhost:1234/api/v1/models") {
      return jsonResponse({ models: [] });
    }
    if (url === "http://localhost:1234/api/tags") {
      return jsonResponse({ models: [] });
    }
    return jsonResponse({ models: [{ name: "unexpected-separate-server-model" }] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234",
        endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES]
      })
    });
    assert.deepEqual(models.map(({ id }) => id), ["chat-model"]);
    assert.deepEqual(urls, ["http://localhost:1234/models", "http://localhost:1234/v1/models", "http://localhost:1234/models", "http://localhost:1234/api/v1/models", "http://localhost:1234/api/tags"]);
  } finally {
    restore();
  }
});

test("keeps native metadata-only discovered models when OpenAI-compatible has none", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/models" || url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [] });
    }
    if (url === "http://localhost:1234/api/v1/models") {
      return jsonResponse({ models: [{ type: "llm", key: "vision-model", display_name: "Vision Model", capabilities: { vision: true, trained_for_tool_use: true } }] });
    }
    return jsonResponse({ models: [] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234",
        endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible, LOCOPI_PROVIDERS.lmstudioRest]
      })
    });
    assert.deepEqual(models.map(({ id, name, vision, toolCalling }) => ({ id, name, vision, toolCalling })), [{ id: "vision-model", name: "Vision Model", vision: true, toolCalling: true }]);
  } finally {
    restore();
  }
});

test("layers LM Studio metadata from the single server root", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ error: "Unexpected endpoint or method. (GET /models)" });
    }
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    if (url === "http://localhost:1234/api/tags") {
      return jsonResponse({ models: [] });
    }
    assert.equal(url, "http://localhost:1234/api/v1/models");
    return jsonResponse({ models: [{ type: "llm", key: "chat-model", max_context_length: 262_144, capabilities: { vision: true, trained_for_tool_use: true } }] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234",
        endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES]
      })
    });
    assert.deepEqual(models.map(({ id, contextWindow, vision, toolCalling }) => ({ id, contextWindow, vision, toolCalling })), [{ id: "chat-model", contextWindow: 262_144, vision: true, toolCalling: true }]);
    assert.deepEqual(urls, ["http://localhost:1234/models", "http://localhost:1234/v1/models", "http://localhost:1234/models", "http://localhost:1234/api/v1/models", "http://localhost:1234/api/tags"]);
  } finally {
    restore();
  }
});

test("derives LM Studio native metadata from the single server root", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ error: "Unexpected endpoint or method. (GET /models)" });
    }
    assert.equal(url, "http://localhost:1234/api/v1/models");
    return jsonResponse({ models: [{ type: "llm", key: "chat-model", max_context_length: 262_144, capabilities: { vision: true, trained_for_tool_use: true } }] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234",
        endpointDiscovery: [LOCOPI_PROVIDERS.openaiCompatible, LOCOPI_PROVIDERS.lmstudioRest]
      })
    });
    assert.deepEqual(models.map(({ id, contextWindow, vision, toolCalling }) => ({ id, contextWindow, vision, toolCalling })), [{ id: "chat-model", contextWindow: 262_144, vision: true, toolCalling: true }]);
    assert.deepEqual(urls, ["http://localhost:1234/models", "http://localhost:1234/v1/models", "http://localhost:1234/models", "http://localhost:1234/api/v1/models"]);
  } finally {
    restore();
  }
});

test("does not climb from a forced OpenAI /v1 path to unconfigured native sibling metadata", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    assert.equal(url, "http://localhost:1234/v1/models");
    return jsonResponse({ data: [{ id: "chat-model" }] });
  });
  try {
    const models = await listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration({
        baseUrl: "http://localhost:1234/v1",
        endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES]
      })
    });
    assert.deepEqual(models.map(({ id, vision }) => ({ id, vision })), [{ id: "chat-model", vision: undefined }]);
    assert.deepEqual(urls, ["http://localhost:1234/v1/models"]);
  } finally {
    restore();
  }
});

test("auto-loads unloaded LM Studio models by default before chat", async () => {
  /** @type {string[]} */
  const requests = [];
  const restore = mockFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    requests.push(`${method} ${url}`);
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ error: "Unexpected endpoint or method. (GET /models)" });
    }
    if (url === "http://localhost:1234/api/v1/models") {
      return jsonResponse({
        models: [
          { type: "llm", key: "chat-model", display_name: "Chat Model", loaded_instances: [], capabilities: { vision: true, trained_for_tool_use: true } }
        ]
      });
    }
    if (url === "http://localhost:1234/api/v1/models/load") {
      assert.equal(method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), { model: "chat-model" });
      return jsonResponse({ type: "llm", instance_id: "chat-model", status: "loaded" });
    }
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    assert.equal(method, "POST");
    assert.equal(JSON.parse(String(init?.body)).model, "chat-model");
    return jsonResponse({ choices: [{ message: { content: "hello" } }] });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234" })
    }, [{ role: "user", content: "Hi" }], "chat-model")) {
      parts.push(part);
    }
    assert.deepEqual(parts, [{ type: "text", text: "hello" }]);
    assert.deepEqual(requests, [
      "GET http://localhost:1234/models",
      "GET http://localhost:1234/api/v1/models",
      "POST http://localhost:1234/api/v1/models/load",
      "GET http://localhost:1234/models",
      "GET http://localhost:1234/v1/models",
      "POST http://localhost:1234/v1/chat/completions"
    ]);
  } finally {
    restore();
  }
});

test("fails fast when LM Studio reports the selected model is not loaded and auto-load is disabled", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url === "http://localhost:1234/models") {
      return jsonResponse({ error: "Unexpected endpoint or method. (GET /models)" });
    }
    assert.equal(url, "http://localhost:1234/api/v1/models");
    return jsonResponse({
      models: [
        { type: "llm", key: "chat-model", display_name: "Chat Model", loaded_instances: [], capabilities: { vision: true, trained_for_tool_use: true } },
        { type: "llm", key: "loaded-model", display_name: "Loaded Model", loaded_instances: [{ id: "loaded-model" }] }
      ]
    });
  });
  try {
    await assert.rejects(async () => {
      for await (const _part of streamLocalChatParts({
        apiKey: undefined,
        configuration: testConfiguration({ baseUrl: "http://localhost:1234", autoLoadModels: false })
      }, [{ role: "user", content: "Hi" }], "chat-model")) {
        assert.fail(`unexpected streamed part ${JSON.stringify(_part)}`);
      }
    }, /LM Studio model "Chat Model" is not loaded.*Loaded Model/u);
    assert.deepEqual(urls, ["http://localhost:1234/models", "http://localhost:1234/api/v1/models"]);
  } finally {
    restore();
  }
});

test("falls back across OpenAI endpoint signatures at request time", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url, init) => {
    urls.push(url);
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    if (url === "http://localhost:1234/v1/responses") {
      return jsonResponse({ error: "Unexpected endpoint or method. (POST /v1/responses)" });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    assert.equal(JSON.parse(String(init?.body)).model, "chat-model");
    return jsonResponse({ choices: [{ message: { content: "hello" } }] });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Hi" }], "chat-model")) {
      parts.push(part);
    }
    assert.deepEqual(parts, [{ type: "text", text: "hello" }]);
    assert.deepEqual(urls, [
      "http://localhost:1234/v1/models",
      "http://localhost:1234/v1/responses",
      "http://localhost:1234/v1/chat/completions"
    ]);
  } finally {
    restore();
  }
});

test("streams OpenAI-compatible separated reasoning before answer text", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return jsonResponse({ choices: [{ message: { reasoning_content: "think first", content: "final answer" } }] });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Hi" }], "chat-model")) {
      parts.push(part);
    }
    assert.deepEqual(parts, [
      { type: "reasoning", text: "think first" },
      { type: "text", text: "final answer" }
    ]);
  } finally {
    restore();
  }
});

test("sends a safe default max token cap to OpenAI-compatible chat completions", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({ choices: [{ message: { content: "hello" } }] });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Hi" }], "chat-model")) {
      parts.push(part);
    }
    assert.deepEqual(parts, [{ type: "text", text: "hello" }]);
    assert.equal(/** @type {{ max_tokens?: unknown }} */ (bodies[0]).max_tokens, 16_384);
  } finally {
    restore();
  }
});

test("sends a safe default max token cap to OpenAI-compatible responses", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({ output_text: "hello" });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Hi" }], "chat-model")) {
      parts.push(part);
    }
    assert.deepEqual(parts, [{ type: "text", text: "hello" }]);
    assert.equal(/** @type {{ max_output_tokens?: unknown }} */ (bodies[0]).max_output_tokens, 16_384);
  } finally {
    restore();
  }
});

test("keeps OpenAI-compatible responses image inputs wrapped in user messages", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "vision-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({ output_text: "described" });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{
      role: "user",
      content: [
        { type: "text", text: "Describe this image." },
        { type: "image", mimeType: "image/png", data: "aW1hZ2U=" }
      ]
    }], "vision-model")) {
      parts.push(part);
    }

    assert.deepEqual(parts, [{ type: "text", text: "described" }]);
    assert.deepEqual(/** @type {{ input?: unknown }} */ (bodies[0]).input, [{
      role: "user",
      content: [
        { type: "input_text", text: "Describe this image." },
        { type: "input_image", image_url: "data:image/png;base64,aW1hZ2U=" }
      ]
    }]);
  } finally {
    restore();
  }
});

test("sends tools and tool replay items to OpenAI-compatible responses", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({
      output: [{ type: "function_call", call_id: "call-2", name: "read_file", arguments: "{\"filePath\":\"next.js\"}" }]
    });
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [
      { role: "assistant", content: "", toolCalls: [{ callId: "call-1", name: "read_file", input: { filePath: "test.js" } }] },
      { role: "tool", toolCallId: "call-1", content: "file contents" },
      { role: "user", content: "Read the next file." }
    ], "chat-model", {
      toolMode: "required",
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: { filePath: { type: "string" } } }, strict: true }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, [{ type: "toolCall", callId: "call-2", name: "read_file", input: { filePath: "next.js" } }]);
    assert.deepEqual(/** @type {{ tools?: unknown, tool_choice?: unknown }} */ (bodies[0]).tools, [{
      type: "function",
      name: "read_file",
      description: "Read a file",
      parameters: { type: "object", properties: { filePath: { type: "string" } } },
      strict: true
    }]);
    assert.equal(/** @type {{ tool_choice?: unknown }} */ (bodies[0]).tool_choice, "required");
    assert.deepEqual(/** @type {{ input?: unknown }} */ (bodies[0]).input, [
      { type: "function_call", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"test.js\"}" },
      { type: "function_call_output", call_id: "call-1", output: "file contents" },
      { role: "user", content: "Read the next file." }
    ]);
  } finally {
    restore();
  }
});

test("streams OpenAI-compatible responses tool calls", async () => {
  const event = JSON.stringify({
    type: "response.output_item.done",
    item: { type: "function_call", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"test.js\"}" }
  });
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    return sseResponse(`data: ${event}\n\n`);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Read a file." }], "chat-model", {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, [{ type: "toolCall", callId: "call-1", name: "read_file", input: { filePath: "test.js" } }]);
  } finally {
    restore();
  }
});

test("recovers completed-only OpenAI-compatible response payloads", async () => {
  const completed = {
    type: "response.completed",
    response: {
      status: "completed",
      output: [
        { type: "reasoning", summary: [{ type: "summary_text", text: "considered" }] },
        { type: "message", content: [{ type: "output_text", text: "finished" }] },
        { type: "function_call", id: "fc-1", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"test.js\"}" }
      ],
      usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 }
    }
  };
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    return sseResponse(`data: ${JSON.stringify(completed)}\n\n`);
  });

  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Finish." }], "chat-model", {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts.filter((part) => part.type !== "usage"), [
      { type: "reasoning", text: "considered" },
      { type: "text", text: "finished" },
      { type: "toolCall", callId: "call-1", name: "read_file", input: { filePath: "test.js" } }
    ]);
    assert.equal(parts.find((part) => part.type === "usage")?.usage.totalTokens, 7);
  } finally {
    restore();
  }
});

test("recovers missing completed OpenAI-compatible tool calls per call ID", async () => {
  const events = [
    {
      type: "response.output_item.done",
      item: { type: "function_call", id: "fc-1", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"first.js\"}" }
    },
    {
      type: "response.completed",
      response: {
        status: "completed",
        output: [
          { type: "function_call", id: "fc-1", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"first.js\"}" },
          { type: "function_call", id: "fc-2", call_id: "call-2", name: "read_file", arguments: "{\"filePath\":\"second.js\"}" }
        ]
      }
    }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Read both files." }], "chat-model", {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, [
      { type: "toolCall", callId: "call-1", name: "read_file", input: { filePath: "first.js" } },
      { type: "toolCall", callId: "call-2", name: "read_file", input: { filePath: "second.js" } }
    ]);
  } finally {
    restore();
  }
});

for (const [label, terminalEvent, message] of [
  ["error", { type: "error", error: { message: "server exploded" } }, "server exploded"],
  ["failed", { type: "response.failed", response: { status: "failed", error: { message: "generation failed" } } }, "generation failed"],
  ["incomplete", { type: "response.incomplete", response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } }, "max_output_tokens"]
]) {
  test(`rejects OpenAI-compatible responses ${label} terminal events`, async () => {
    const restore = mockFetch(async (url) => {
      if (url === "http://localhost:1234/v1/models") {
        return jsonResponse({ data: [{ id: "chat-model" }] });
      }
      return sseResponse(`data: ${JSON.stringify(terminalEvent)}\n\n`);
    });
    try {
      await assert.rejects(async () => {
        for await (const part of streamLocalChatParts({
          apiKey: undefined,
          configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
        }, [{ role: "user", content: "Fail." }], "chat-model")) {
          assert.fail(`unexpected streamed part ${JSON.stringify(part)}`);
        }
      }, new RegExp(String(message), "u"));
    } finally {
      restore();
    }
  });
}

test("rejects streamed OpenAI-compatible chat completion errors", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    return sseResponse('data: {"error":{"message":"template failed"}}\n\n');
  });
  try {
    await assert.rejects(async () => {
      for await (const part of streamLocalChatParts({
        apiKey: undefined,
        configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
      }, [{ role: "user", content: "Fail." }], "chat-model")) {
        assert.fail(`unexpected streamed part ${JSON.stringify(part)}`);
      }
    }, /template failed/u);
  } finally {
    restore();
  }
});

test("rejects bodyless successful OpenAI-compatible generation responses", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    return new Response(null, { status: 200 });
  });
  try {
    await assert.rejects(async () => {
      for await (const part of streamLocalChatParts({
        apiKey: undefined,
        configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
      }, [{ role: "user", content: "Fail." }], "chat-model")) {
        assert.fail(`unexpected streamed part ${JSON.stringify(part)}`);
      }
    }, /did not include a response body/u);
  } finally {
    restore();
  }
});

test("suppresses structured OpenAI-compatible chat tool calls when no tools are offered", async () => {
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({
      choices: [{
        message: {
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "read_file", arguments: "{\"filePath\":\"test.js\"}" }
          }]
        }
      }]
    });
  });
  try {
    const parts = [];
    /** @type {import("../lib/local-api/openai-compatible.js").RawLocalToolCallViolation[]} */
    const violations = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Read a file." }], "chat-model", {
      onRawToolCallViolation: (violation) => violations.push(violation)
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, []);
    assert.equal(Object.hasOwn(/** @type {Record<string, unknown>} */ (bodies[0]), "tools"), false);
    assert.deepEqual(violations, [{
      reason: "no-offered-tools",
      action: "suppressed",
      name: "read_file",
      index: 1
    }]);
  } finally {
    restore();
  }
});

test("suppresses structured OpenAI-compatible responses tool calls for tools that were not offered", async () => {
  const events = [
    { type: "response.output_item.added", item: { id: "fc-1", type: "function_call", call_id: "call-1", name: "read_file" } },
    { type: "response.function_call_arguments.delta", item_id: "fc-1", delta: "{\"filePath\":\"test.js\"}" },
    { type: "response.output_item.done", item: { id: "fc-1", type: "function_call", call_id: "call-1", name: "read_file", arguments: "{\"filePath\":\"test.js\"}" } }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    return sseResponse(events);
  });
  try {
    const parts = [];
    /** @type {import("../lib/local-api/openai-compatible.js").RawLocalToolCallViolation[]} */
    const violations = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Read a file." }], "chat-model", {
      tools: [{ name: "search", description: "Search", inputSchema: { type: "object", properties: {} } }],
      onRawToolCallViolation: (violation) => violations.push(violation)
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, []);
    assert.deepEqual(violations, [{
      reason: "tool-not-offered",
      action: "suppressed",
      name: "read_file",
      index: 1
    }]);
  } finally {
    restore();
  }
});

test("streams OpenAI-compatible responses tool-call argument progress", async () => {
  const events = [
    { type: "response.output_item.added", item: { id: "fc-1", type: "function_call", call_id: "call-1", name: "create_file" } },
    { type: "response.function_call_arguments.delta", item_id: "fc-1", delta: "{\"filePath\":\"test.js\"," },
    { type: "response.function_call_arguments.delta", item_id: "fc-1", delta: "\"content\":\"hello\"}" },
    { type: "response.output_item.done", item: { id: "fc-1", type: "function_call", call_id: "call-1", name: "create_file", arguments: "{\"filePath\":\"test.js\",\"content\":\"hello\"}" } }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/responses");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Create a file." }], "chat-model", {
      tools: [{ name: "create_file", description: "Create a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, [
      { type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "" },
      { type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "{\"filePath\":\"test.js\"," },
      { type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "{\"filePath\":\"test.js\",\"content\":\"hello\"}" },
      { type: "toolCall", callId: "call-1", name: "create_file", input: { filePath: "test.js", content: "hello" } }
    ]);
  } finally {
    restore();
  }
});

test("completes Responses tool calls from accumulated item identity", async () => {
  const events = [
    { type: "response.output_item.added", item: { id: "fc-1", type: "function_call", call_id: "call-1", name: "create_file" } },
    { type: "response.function_call_arguments.delta", item_id: "fc-1", delta: "{\"filePath\":\"test.js\",\"content\":\"hello\"}" },
    { type: "response.function_call_arguments.done", item_id: "fc-1" }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async () => sseResponse(events));
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1", openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.responses })
    }, [{ role: "user", content: "Create a file." }], "chat-model", {
      tools: [{ name: "create_file", description: "Create a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts.at(-1), {
      type: "toolCall",
      callId: "call-1",
      name: "create_file",
      input: { filePath: "test.js", content: "hello" }
    });
  } finally {
    restore();
  }
});

test("streams OpenAI-compatible chat tool-call argument progress", async () => {
  const events = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "call-1", function: { name: "create_file", arguments: "{\"filePath\":" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "\"test.js\",\"content\":\"hello\"}" } }] } }] },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Create a file." }], "chat-model", {
      tools: [{ name: "create_file", description: "Create a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.deepEqual(parts, [
      { type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "{\"filePath\":" },
      { type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "{\"filePath\":\"test.js\",\"content\":\"hello\"}" },
      { type: "toolCall", callId: "call-1", name: "create_file", input: { filePath: "test.js", content: "hello" } }
    ]);
  } finally {
    restore();
  }
});

test("rejects malformed structured OpenAI-compatible tool arguments", async () => {
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return jsonResponse({
      choices: [{
        message: {
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "read_file", arguments: "{not-json" }
          }]
        }
      }]
    });
  });
  try {
    await assert.rejects(async () => {
      for await (const part of streamLocalChatParts({
        apiKey: undefined,
        configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
      }, [{ role: "user", content: "Read a file." }], "chat-model", {
        tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
      })) {
        assert.fail(`unexpected streamed part ${JSON.stringify(part)}`);
      }
    }, SyntaxError);
  } finally {
    restore();
  }
});

test("model discovery stops probing when cancelled", async () => {
  const controller = new AbortController();
  const cancellation = new Error("cancelled");
  controller.abort(cancellation);
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url, init) => {
    urls.push(url);
    if (init?.signal?.aborted) {
      throw init.signal.reason;
    }
    return jsonResponse({ data: [] });
  });

  try {
    await assert.rejects(listLocalModels({
      apiKey: undefined,
      configuration: testConfiguration()
    }, controller.signal), /** @param {unknown} error */ (error) => error === cancellation);
    assert.equal(urls.length, 1);
  } finally {
    restore();
  }
});

test("repairs raw XML tool-call text from OpenAI-compatible chat streams", async () => {
  const fixture = await readRawXmlToolCallStreamFixture();
  const events = fixture.chunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Read a file." }], "chat-model", {
      tools: [
        { name: "mcp_io_github_ups_get_library_docs", description: "Read docs", inputSchema: { type: "object", properties: {} } },
        { name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }
      ]
    })) {
      parts.push(part);
    }

    const rawText = fixture.chunks.join("");
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), rawText.slice(0, rawText.indexOf("<tool_call>")));
    assert.deepEqual(parts.filter((part) => part.type === "toolCall"), [
      {
        type: "toolCall",
        callId: "raw_tool_call_1_mcp_io_github_ups_get_library_docs",
        name: "mcp_io_github_ups_get_library_docs",
        input: {
          context7CompatibleLibraryID: "/lmstudio/lm-studio",
          mode: "info",
          page: 1,
          topic: "local server API setup"
        }
      },
      {
        type: "toolCall",
        callId: "raw_tool_call_2_read_file",
        name: "read_file",
        input: {
          endLine: 50,
          filePath: "/workspace/locopi/lib/vscode/configuration.js",
          startLine: 1
        }
      }
    ]);
  } finally {
    restore();
  }
});

test("preserves quoted raw XML tool-call text from OpenAI-compatible chat streams", async () => {
  const rawChunks = [
    "The literal \"",
    "<tool_call>\n",
    "<function=read_file>\n",
    "<parameter=filePath>\nexample.js\n</parameter>\n",
    "</function>\n",
    "</tool_call>",
    "\" stays text."
  ];
  const events = rawChunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Explain tool call syntax." }], "chat-model", {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    assert.equal(parts.some((part) => part.type === "toolCall"), false);
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), rawChunks.join(""));
  } finally {
    restore();
  }
});

test("suppresses raw XML tool-call text from OpenAI-compatible chat streams when no tools are offered", async () => {
  const rawChunks = [
    "Good catch -- let me inspect the current file.\n",
    "<tool_call>\n",
    "<function=read_file>\n",
    "<parameter=filePath>\nexample.js\n</parameter>\n",
    "</function>\n",
    "</tool_call>\n"
  ];
  const events = rawChunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  /** @type {unknown[]} */
  const bodies = [];
  const restore = mockFetch(async (url, init) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    bodies.push(JSON.parse(String(init?.body)));
    return sseResponse(events);
  });
  try {
    const parts = [];
    /** @type {import("../lib/local-api/openai-compatible.js").RawLocalToolCallViolation[]} */
    const violations = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Check the current file." }], "chat-model", {
      onRawToolCallViolation: (violation) => violations.push(violation)
    })) {
      parts.push(part);
    }

    assert.equal(parts.some((part) => part.type === "toolCall"), false);
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), "Good catch -- let me inspect the current file.\n");
    assert.equal(Object.hasOwn(/** @type {Record<string, unknown>} */ (bodies[0]), "tools"), false);
    assert.deepEqual(violations, [{
      reason: "no-offered-tools",
      action: "suppressed",
      name: "read_file",
      index: 1
    }]);
  } finally {
    restore();
  }
});

test("suppresses raw XML tool-call text for tools that were not offered", async () => {
  const rawChunks = [
    "I need a different tool.\n",
    "<tool_call>\n",
    "<function=read_file>\n",
    "<parameter=filePath>\nexample.js\n</parameter>\n",
    "</function>\n",
    "</tool_call>\n"
  ];
  const events = rawChunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    /** @type {import("../lib/local-api/openai-compatible.js").RawLocalToolCallViolation[]} */
    const violations = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Check the current file." }], "chat-model", {
      tools: [{ name: "search", description: "Search", inputSchema: { type: "object", properties: {} } }],
      onRawToolCallViolation: (violation) => violations.push(violation)
    })) {
      parts.push(part);
    }

    assert.equal(parts.some((part) => part.type === "toolCall"), false);
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), "I need a different tool.\n");
    assert.deepEqual(violations, [{
      reason: "tool-not-offered",
      action: "suppressed",
      name: "read_file",
      index: 1
    }]);
  } finally {
    restore();
  }
});

test("preserves quoted raw XML tool-call text when no tools are offered", async () => {
  const rawChunks = [
    "Quoted syntax stays literal: \"",
    "<tool_call>\n",
    "<function=read_file>\n",
    "<parameter=filePath>\nexample.js\n</parameter>\n",
    "</function>\n",
    "</tool_call>\""
  ];
  const events = rawChunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
    }, [{ role: "user", content: "Explain tool syntax." }], "chat-model")) {
      parts.push(part);
    }

    assert.equal(parts.some((part) => part.type === "toolCall"), false);
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), rawChunks.join(""));
  } finally {
    restore();
  }
});

test("routes LM Studio generation through the OpenAI-compatible tool pipeline", async () => {
  const fixture = await readRawXmlToolCallStreamFixture("lmstudio-rest-raw-xml-tool-call-stream.json");
  const events = fixture.chunks
    .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    .join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/api/v1/models") {
      return jsonResponse({
        models: [{
          type: "llm",
          key: "chat-model",
          display_name: "chat-model",
          loaded_instances: [{}],
          capabilities: { trained_for_tool_use: true }
        }]
      });
    }
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(events);
  });
  try {
    const parts = [];
    for await (const part of streamLocalChatParts({
      apiKey: undefined,
      configuration: testConfiguration({
        provider: LOCOPI_PROVIDERS.lmstudioRest,
        baseUrl: "http://localhost:1234/api/v1",
        inferenceProtocol: LOCOPI_INFERENCE_PROTOCOLS.chatCompletions,
        endpointDiscovery: [LOCOPI_PROVIDERS.lmstudioRest]
      })
    }, [{ role: "user", content: "Read more LM Studio code." }], "chat-model", {
      tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: {} } }]
    })) {
      parts.push(part);
    }

    const rawText = fixture.chunks.join("");
    assert.equal(parts.filter((part) => part.type === "text").map((part) => part.text).join(""), rawText.slice(0, rawText.indexOf("<tool_call>")));
    assert.deepEqual(parts.filter((part) => part.type === "toolCall"), [{
      type: "toolCall",
      callId: "raw_tool_call_1_read_file",
      name: "read_file",
      input: {
        endLine: 180,
        filePath: "/workspace/locopi/lib/local-api/lmstudio-rest.js",
        startLine: 75
      }
    }]);
  } finally {
    restore();
  }
});

test("stops OpenAI-compatible streams that never produce visible output", async () => {
  const emptyEvents = Array.from({ length: 2048 }, () => "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n").join("");
  const restore = mockFetch(async (url) => {
    if (url === "http://localhost:1234/v1/models") {
      return jsonResponse({ data: [{ id: "chat-model" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return sseResponse(emptyEvents);
  });
  try {
    await assert.rejects(async () => {
      for await (const part of streamLocalChatParts({
        apiKey: undefined,
        configuration: testConfiguration({ baseUrl: "http://localhost:1234/v1" })
      }, [{ role: "user", content: "Hi" }], "chat-model")) {
        assert.fail(`unexpected streamed part ${JSON.stringify(part)}`);
      }
    }, /without visible text, reasoning, or tool-call progress/u);
  } finally {
    restore();
  }
});

test("surfaces empty local responses after tool results", () => {
  assert.equal(emptyLocalResponseText([{ role: "user", content: "Hi" }]), "The local model returned an empty response.");
  assert.equal(
    emptyLocalResponseText([{ role: "tool", toolCallId: "call-1", content: "ERROR: invalid seed\nPlease try again." }]),
    "The local model returned an empty response after the last tool result.\n\nERROR: invalid seed Please try again."
  );
});

/**
 * @param {Partial<import("../lib/vscode/configuration.js").LocopiConfiguration>} [overrides]
 * @returns {import("../lib/vscode/configuration.js").LocopiConfiguration}
 */
function testConfiguration(overrides = {}) {
  /** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */
  const base = {
    provider: LOCOPI_PROVIDERS.openaiCompatible,
    model: "chat-model",
    baseUrl: "http://localhost:1234",
    inferenceProtocol: "auto",
    openaiEndpoint: LOCOPI_OPENAI_ENDPOINTS.chatCompletions,
    endpointDiscovery: [...LOCOPI_DISCOVERY_SOURCES],
    authMode: "none",
    autoLoadModels: true,
    maxOutputTokens: 0,
    maxInputTokens: 0,
    temperature: undefined,
    reasoningMode: "auto",
    streamIdleTimeoutMs: 120_000,
    editProgressIntervalMs: 30_000,
    inlineCompletions: { enabled: false, model: "auto", maxPrefixCharacters: 6000, maxSuffixCharacters: 2000, timeoutMs: 10_000 },
    chatParticipantModelSource: "selected",
    imageInput: "auto",
    toolCalling: "auto",
    toolStrict: true,
    lmstudioStatefulChat: true,
    lmstudioMcpPlugins: [],
    unslothServerTools: [],
    unslothSessionId: "",
    useModelDefaultCompactionLimit: true,
    compactionFallbackStrategy: LOCOPI_COMPACTION_FALLBACK_STRATEGIES.ninetyPercent,
    debugLevel: LOCOPI_DEBUG_LEVELS.off,
    chatInstructions: "",
    chatInstructionsPlacement: LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS.off,
    chatRegexFlags: "g",
    chatInstructionsRegexReplacements: {},
    chatToolDescriptionRegexReplacements: {}
  };
  return { ...base, ...overrides };
}

/**
 * @param {string} [fileName]
 * @returns {Promise<{ chunks: string[] }>}
 */
async function readRawXmlToolCallStreamFixture(fileName = "openai-compatible-raw-xml-tool-call-stream.json") {
  const text = await readFile(new URL(`fixtures/${fileName}`, import.meta.url), "utf8");
  const fixture = JSON.parse(text);
  assert.ok(fixture && typeof fixture === "object" && Array.isArray(fixture.chunks));
  for (const chunk of fixture.chunks) {
    assert.equal(typeof chunk, "string");
  }
  return /** @type {{ chunks: string[] }} */ (fixture);
}

/** @param {string} fileName */
async function readJsonFixture(fileName) {
  const text = await readFile(new URL(`fixtures/${fileName}`, import.meta.url), "utf8");
  return JSON.parse(text);
}

/** @param {(url: string, init?: RequestInit) => Promise<Response>} handler */
function mockFetch(handler) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = /** @type {typeof fetch} */ (async (input, init) => handler(String(input), init));
  return () => {
    globalThis.fetch = originalFetch;
  };
}

/** @param {unknown} value */
function jsonResponse(value) {
  return Response.json(value);
}

/** @param {string} text */
function sseResponse(text) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    }
  }), { headers: { "content-type": "text/event-stream" } });
}

/** @param {unknown[]} events */
function jsonLinesResponse(events) {
  return new Response(events.map((event) => JSON.stringify(event)).join("\n"));
}
