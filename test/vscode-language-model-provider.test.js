import assert from "node:assert/strict";
import test from "node:test";

import { createLocopiLanguageModelProvider, registerLocopiLanguageModelProvider, VSCODE_LANGUAGE_MODEL_USAGE_MIME } from "../lib/vscode/language-model-provider.js";

/** @param {Record<string, unknown>} [values] */
function createVscodeApi(values = {}) {
  class EventEmitter {
    /** @type {(() => void)[]} */
    listeners = [];
    event = (/** @type {() => void} */ listener) => {
      this.listeners.push(listener);
      return { dispose() {} };
    };
    fire() {
      for (const listener of this.listeners) {
        listener();
      }
    }
    dispose() {}
  }
  class LanguageModelTextPart {
    /** @param {string} value */
    constructor(value) {
      this.value = value;
    }
  }
  class LanguageModelToolCallPart {
    /**
     * @param {string} callId
     * @param {string} name
     * @param {Record<string, unknown>} input
     */
    constructor(callId, name, input) {
      this.callId = callId;
      this.name = name;
      this.input = input;
    }
  }
  class LanguageModelDataPart {
    /**
     * @param {Uint8Array} data
     * @param {string} mimeType
     */
    constructor(data, mimeType) {
      this.data = data;
      this.mimeType = mimeType;
    }
  }

  return {
    lm: /** @type {{ registerLanguageModelChatProvider(): { dispose(): void }, selectChatModels?: (selector?: { vendor?: string }) => Promise<readonly import("vscode").LanguageModelChat[]> }} */ ({
      registerLanguageModelChatProvider() {
        return { dispose() {} };
      }
    }),
    LanguageModelTextPart,
    LanguageModelToolCallPart,
    LanguageModelDataPart,
    LanguageModelChatMessageRole: { Assistant: 2, User: 1 },
    LanguageModelChatToolMode: { Auto: 1, Required: 2 },
    Uri: { parse: (/** @type {string} */ value) => ({ value }) },
    EventEmitter,
    workspace: {
      getConfiguration() {
        return {
          get(/** @type {string} */ key, /** @type {unknown} */ defaultValue) {
            return Object.hasOwn(values, key) ? values[key] : defaultValue;
          },
          async update() {}
        };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      }
    }
  };
}

test("prewarms Locopi language models after registration", () => {
  /** @type {{ vendor?: string }[]} */
  const selections = [];
  const vscode = createVscodeApi();
  vscode.lm.selectChatModels = async (selector = {}) => {
    selections.push(selector);
    return [];
  };
  /** @type {{ secrets: { get(key: string): Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} */
  const context = { secrets: { async get() {} }, subscriptions: [] };

  registerLocopiLanguageModelProvider(context, /** @type {Parameters<typeof registerLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));

  assert.equal(context.subscriptions.length, 4);
  assert.deepEqual(selections, [{ vendor: "locopi" }]);
});

test("returns fallback model immediately for silent model catalog requests", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    return Response.json({ data: [{ id: "local-model", owned_by: "local" }] });
  });

  try {
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" }))));
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellationToken());

    assert.deepEqual((models ?? []).map((model) => ({ id: model.id, name: model.name, detail: model.detail, isUserSelectable: Reflect.get(model, "isUserSelectable") })), [{ id: "local-model", name: "local-model", detail: "$(locopi) Model catalog loading", isUserSelectable: true }]);
    assert.deepEqual(urls, ["http://localhost:1234/v1/models"]);
  } finally {
    restore();
  }
});

test("reports usage for VS Code context usage", async () => {
  /** @type {string[]} */
  const urls = [];
  const restore = mockFetch(async (url) => {
    urls.push(url);
    if (url.endsWith("/models")) {
      return Response.json({ data: [{ id: "local-model", owned_by: "local" }] });
    }
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    return Response.json({
      choices: [{ message: { content: "hello" } }],
      usage: {
        prompt_tokens: 150,
        prompt_tokens_details: { cached_tokens: 75 },
        completion_tokens: 12,
        completion_tokens_details: { reasoning_tokens: 8 },
        total_tokens: 162
      }
    });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    const progress = fakeProgress();

    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model", name: "local-model", family: "local", version: "local-model", maxInputTokens: 1000, maxOutputTokens: 100, capabilities: {} }),
      [/** @type {import("vscode").LanguageModelChatRequestMessage} */ (/** @type {unknown} */ ({ role: vscode.LanguageModelChatMessageRole.User, name: undefined, content: [new vscode.LanguageModelTextPart("say hello")] }))],
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ (/** @type {unknown} */ ({ tools: [], toolMode: vscode.LanguageModelChatToolMode.Auto })),
      progress,
      cancellationToken()
    );

    const usagePart = progress.parts.find((part) => part instanceof vscode.LanguageModelDataPart && part.mimeType === VSCODE_LANGUAGE_MODEL_USAGE_MIME);
    assert.ok(usagePart instanceof vscode.LanguageModelDataPart);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(usagePart.data)), {
      prompt_tokens: 150,
      completion_tokens: 12,
      total_tokens: 162,
      prompt_tokens_details: { cached_tokens: 75 },
      completion_tokens_details: { reasoning_tokens: 8 }
    });
    assert.deepEqual(urls, ["http://localhost:1234/v1/models", "http://localhost:1234/v1/chat/completions"]);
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

function fakeProgress() {
  /** @type {unknown[]} */
  const parts = [];
  return {
    parts,
    /** @param {import("vscode").LanguageModelResponsePart} part */
    report(part) {
      parts.push(part);
    }
  };
}

function cancellationToken() {
  return /** @type {import("vscode").CancellationToken} */ ({
    isCancellationRequested: false,
    onCancellationRequested() {
      return { dispose() {} };
    }
  });
}
