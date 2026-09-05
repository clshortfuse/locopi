import assert from "node:assert/strict";
import test from "node:test";

import { registerFailClosedLocopiLanguageModelProvider } from "../lib/vscode/fail-closed-language-model-provider.js";
import { createLocopiLanguageModelProvider, languageModelInformationFromLocalModel, registerLocopiLanguageModelProvider, VSCODE_LANGUAGE_MODEL_USAGE_MIME } from "../lib/vscode/language-model-provider.js";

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
  class LanguageModelError extends Error {
    /**
     * @param {string} message
     * @param {string} code
     */
    constructor(message, code) {
      super(message);
      this.code = code;
    }
    /** @param {string} [message] */
    static Blocked(message = "") { return new LanguageModelError(message, "Blocked"); }
    /** @param {string} [message] */
    static NoPermissions(message = "") { return new LanguageModelError(message, "NoPermissions"); }
    /** @param {string} [message] */
    static NotFound(message = "") { return new LanguageModelError(message, "NotFound"); }
  }

  const vscode = {
    languageModelProvider: /** @type {import("vscode").LanguageModelChatProvider | undefined} */ (undefined),
    lm: /** @type {{ registerLanguageModelChatProvider(): { dispose(): void }, selectChatModels?: (selector?: { vendor?: string }) => Promise<readonly import("vscode").LanguageModelChat[]> }} */ ({
      registerLanguageModelChatProvider(/** @type {string} */ _vendor, /** @type {import("vscode").LanguageModelChatProvider} */ provider) {
        vscode.languageModelProvider = provider;
        return { dispose() {} };
      }
    }),
    LanguageModelTextPart,
    LanguageModelToolCallPart,
    LanguageModelDataPart,
    LanguageModelError,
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
  return vscode;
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

  assert.equal(context.subscriptions.length, 5);
  assert.deepEqual(selections, [{ vendor: "locopi" }]);
});

test("bootstrap provider protects configured Locopi model identifiers", async () => {
  const configuration = new Map([
    ["locopi.model", "configured-model"],
    ["chat.utilityModel", "locopi/utility-model"],
    ["inlineChat.defaultModel", "copilot/other-model"]
  ]);
  const vscode = createVscodeApi();
  vscode.workspace.getConfiguration = (section = "") => ({
    get(key, defaultValue) {
      return configuration.get(`${section}.${key}`) ?? defaultValue;
    },
    async update() {}
  });

  registerFailClosedLocopiLanguageModelProvider({ subscriptions: [] }, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
  const information = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());

  assert.deepEqual(new Set(information?.map((model) => model.id)), new Set(["configured-model", "utility-model"]));
  assert.ok(information?.every((model) => model.isBYOK === true));
});

test("bootstrap provider persists and retains protected local model history", async () => {
  const state = new Map([["locopi.protectedModelIds.v1", ["historical-model"]]]);
  /** @type {readonly string[] | undefined} */
  let stored;
  const vscode = createVscodeApi({ model: "configured-model" });
  const context = {
    subscriptions: [],
    globalState: {
      get(/** @type {string} */ key) {
        return state.get(key);
      },
      async update(/** @type {string} */ key, /** @type {readonly string[]} */ value) {
        state.set(key, [...value]);
        stored = value;
      }
    }
  };

  registerFailClosedLocopiLanguageModelProvider(context, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
  const first = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  const second = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());

  assert.deepEqual(new Set(first?.map((model) => model.id)), new Set(["configured-model", "historical-model"]));
  assert.deepEqual(new Set(second?.map((model) => model.id)), new Set(["configured-model", "historical-model"]));
  assert.deepEqual(stored, ["configured-model", "historical-model"]);
});

test("successful discovery prunes stale protected model history and keeps it pruned on later failures", async () => {
  const state = new Map([["locopi.protectedModelIds.v1", ["stale-model"]]]);
  /** @type {readonly string[] | undefined} */
  let stored;
  const vscode = createVscodeApi({ model: "configured-model" });
  const context = {
    subscriptions: [],
    globalState: {
      get(/** @type {string} */ key) {
        return state.get(key);
      },
      async update(/** @type {string} */ key, /** @type {readonly string[]} */ value) {
        state.set(key, [...value]);
        stored = value;
      }
    }
  };
  const boundary = registerFailClosedLocopiLanguageModelProvider(context, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));

  const beforeDiscovery = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  assert.deepEqual(new Set(beforeDiscovery?.map((model) => model.id)), new Set(["configured-model", "stale-model"]));

  let discoveryFails = false;
  boundary.setDelegate({
    async provideLanguageModelChatInformation() {
      if (discoveryFails) {
        throw new Error("discovery unavailable");
      }
      return [/** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "fresh-model" })];
    },
    async provideLanguageModelChatResponse() {},
    async provideTokenCount() {
      return 1;
    }
  });
  const discovered = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  assert.deepEqual(new Set(discovered?.map((model) => model.id)), new Set(["configured-model", "fresh-model"]));
  assert.deepEqual(stored, ["configured-model", "fresh-model"]);

  discoveryFails = true;
  const afterFailure = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  assert.deepEqual(new Set(afterFailure?.map((model) => model.id)), new Set(["configured-model", "fresh-model"]));
  assert.deepEqual(stored, ["configured-model", "fresh-model"]);
});

test("protected model history stays pruned in session when persisting fails", async () => {
  const state = new Map([["locopi.protectedModelIds.v1", ["stale-model"]]]);
  const vscode = createVscodeApi({ model: "configured-model" });
  /** @type {string[]} */
  const errors = [];
  const context = {
    subscriptions: [],
    globalState: {
      get(/** @type {string} */ key) {
        return state.get(key);
      },
      async update() {
        throw new Error("storage unavailable");
      }
    }
  };
  const boundary = registerFailClosedLocopiLanguageModelProvider(context, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)), {
    logger: { debug() {}, info() {}, error(message) { errors.push(message); }, dispose() {} }
  });

  boundary.setDelegate({
    async provideLanguageModelChatInformation() {
      return [/** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "fresh-model" })];
    },
    async provideLanguageModelChatResponse() {},
    async provideTokenCount() {
      return 1;
    }
  });
  const discovered = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  assert.deepEqual(new Set(discovered?.map((model) => model.id)), new Set(["configured-model", "fresh-model"]));
  assert.ok(errors.some((message) => message.includes("could not be stored")));

  boundary.setDelegate({
    async provideLanguageModelChatInformation() {
      throw new Error("discovery unavailable");
    },
    async provideLanguageModelChatResponse() {},
    async provideTokenCount() {
      return 1;
    }
  });
  const afterFailure = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: true }, cancellationToken());
  assert.deepEqual(new Set(afterFailure?.map((model) => model.id)), new Set(["configured-model", "fresh-model"]));
});

test("bootstrap provider handles unavailable implementation and delegate discovery failures locally", async () => {
  const vscode = createVscodeApi({ model: "configured-model" });
  const progress = fakeProgress();
  /** @type {string[]} */
  const errors = [];
  const boundary = registerFailClosedLocopiLanguageModelProvider({ subscriptions: [] }, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)), {
    logger: { debug() {}, info() {}, error(message) { errors.push(message); }, dispose() {} }
  });

  await vscode.languageModelProvider?.provideLanguageModelChatResponse(
    /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "configured-model" }),
    [],
    /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
    progress,
    cancellationToken()
  );
  const bootstrapTokens = await vscode.languageModelProvider?.provideTokenCount(
    /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "configured-model" }),
    "12345678",
    cancellationToken()
  );
  assert.match(/** @type {{ value: string }} */ (progress.parts[0]).value, /No local endpoint request was sent/u);
  assert.equal(bootstrapTokens, 2);

  let discoveryThrows = false;
  boundary.setDelegate({
    async provideLanguageModelChatInformation() {
      if (discoveryThrows) {
        throw new Error("discovery unavailable");
      }
      return [];
    },
    async provideLanguageModelChatResponse() {},
    async provideTokenCount() {
      throw new Error("tokenizer unavailable");
    }
  });
  const emptyDiscovery = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: false }, cancellationToken());
  discoveryThrows = true;
  const failedDiscovery = await vscode.languageModelProvider?.provideLanguageModelChatInformation({ silent: false }, cancellationToken());
  const fallbackTokens = await vscode.languageModelProvider?.provideTokenCount(
    /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "configured-model" }),
    /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({ role: vscode.LanguageModelChatMessageRole.User, name: undefined, content: [new vscode.LanguageModelTextPart("1234")] }),
    cancellationToken()
  );

  assert.deepEqual(emptyDiscovery?.map((model) => model.id), ["configured-model"]);
  assert.deepEqual(failedDiscovery?.map((model) => model.id), ["configured-model"]);
  assert.equal(fallbackTokens, 1);
  assert.ok(errors.some((message) => message.includes("returned no models")));
  assert.ok(errors.some((message) => message.includes("model discovery failed")));
  assert.ok(errors.some((message) => message.includes("token counting failed")));
});

test("fail-closed provider propagates delegate request failures for host retry handling", async () => {
  const vscode = createVscodeApi();
  const boundary = registerFailClosedLocopiLanguageModelProvider({ subscriptions: [] }, /** @type {Parameters<typeof registerFailClosedLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
  const transportError = new Error("transport unavailable");
  boundary.setDelegate({
    async provideLanguageModelChatInformation() {
      return [];
    },
    async provideLanguageModelChatResponse() {
      throw transportError;
    },
    async provideTokenCount() {
      return 1;
    }
  });

  await assert.rejects(
    async () => vscode.languageModelProvider?.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model" }),
      [],
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
      fakeProgress(),
      cancellationToken()
    ),
    /** @param {Error} error */ (error) => error === transportError
  );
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

test("forces agent mode without proposed edit metadata when model tool support is unknown", () => {
  const configuration = /** @type {import("../lib/vscode/configuration.js").LocopiConfiguration} */ ({
    provider: "openai-compatible",
    model: "agent-model",
    baseUrl: "http://localhost:1234/v1",
    inferenceProtocol: "auto",
    openaiEndpoint: "chat-completions",
    endpointDiscovery: ["openai-compatible"],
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
    toolCalling: "on",
    toolStrict: true,
    lmstudioStatefulChat: true,
    lmstudioMcpPlugins: [],
    unslothServerTools: [],
    unslothSessionId: "",
    useModelDefaultCompactionLimit: true,
    compactionFallbackStrategy: "ninety-percent",
    debugLevel: "off",
    chatInstructions: "",
    chatInstructionsPlacement: "off",
    chatRegexFlags: "g",
    chatInstructionsRegexReplacements: {},
    chatToolDescriptionRegexReplacements: {}
  });

  const information = languageModelInformationFromLocalModel({ id: "agent-model", name: "Agent Model", contextWindow: 32_768 }, configuration);
  const capabilities = /** @type {Record<string, unknown>} */ (information.capabilities);
  const schema = /** @type {{ properties?: Record<string, Record<string, unknown>> }} */ (information.configurationSchema);

  assert.equal(information.isBYOK, true);
  assert.equal(information.isUserSelectable, true);
  assert.equal("targetChatSessionType" in information, false);
  assert.equal(capabilities.toolCalling, true);
  assert.equal(capabilities.agentMode, true);
  assert.equal("editTools" in capabilities, false);
  assert.equal(schema.properties?.temperature?.maximum, 2);
  assert.equal(schema.properties?.maxOutputTokens?.default, 16_384);
  assert.equal(schema.properties?.contextSize, undefined);
});

test("applies persisted model configuration to local requests", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return Response.json({ data: [{ id: "local-model", owned_by: "local" }] });
    }
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ choices: [{ message: { content: "configured" } }] });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model", name: "local-model", family: "local", version: "local-model", maxInputTokens: 1000, maxOutputTokens: 100, capabilities: {} }),
      [/** @type {import("vscode").LanguageModelChatRequestMessage} */ (/** @type {unknown} */ ({ role: vscode.LanguageModelChatMessageRole.User, name: undefined, content: [new vscode.LanguageModelTextPart("configure me")] }))],
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({ requestInitiator: "test", tools: [], toolMode: vscode.LanguageModelChatToolMode.Auto, modelConfiguration: { temperature: 0.25, maxOutputTokens: 80 } }),
      fakeProgress(),
      cancellationToken()
    );

    assert.equal(requestBody?.temperature, 0.25);
    assert.equal(requestBody?.max_tokens, 80);
  } finally {
    restore();
  }
});

test("language-model provider rejects cancellation without empty-response output", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    const progress = fakeProgress();

    await assert.rejects(async () => provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model" }),
      [],
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
      progress,
      cancellationToken(true)
    ), /Locopi request was cancelled/u);

    assert.equal(requests, 0);
    assert.deepEqual(progress.parts, []);
  } finally {
    restore();
  }
});

test("language-model provider completes from terminal task_complete replay", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    const progress = fakeProgress();
    const messages = [
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.Assistant,
        name: undefined,
        content: [new vscode.LanguageModelToolCallPart("call-complete", "task_complete", { summary: "Implemented and verified." })]
      }),
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.User,
        name: undefined,
        content: [{ callId: "call-complete", content: [] }]
      })
    ];

    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model" }),
      messages,
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
      progress,
      cancellationToken()
    );

    assert.equal(requests, 0);
    assert.deepEqual(progress.parts.map((part) => /** @type {{ value?: string }} */ (part).value), ["Implemented and verified."]);
  } finally {
    restore();
  }
});

test("language-model provider acknowledges an already visible task_complete summary", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    const progress = fakeProgress();
    const messages = [
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.User,
        name: undefined,
        content: [new vscode.LanguageModelTextPart("Finish the task.")]
      }),
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.Assistant,
        name: undefined,
        content: [
          new vscode.LanguageModelTextPart("Implemented and verified."),
          new vscode.LanguageModelToolCallPart("call-complete", "task_complete", { summary: "Implemented and verified." })
        ]
      }),
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.User,
        name: undefined,
        content: [{ callId: "call-complete", content: [] }]
      })
    ];

    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model" }),
      messages,
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
      progress,
      cancellationToken()
    );

    assert.equal(requests, 0);
    assert.deepEqual(progress.parts.map((part) => /** @type {{ value?: string }} */ (part).value), ["Task completed."]);
  } finally {
    restore();
  }
});

test("language-model provider acknowledges summaryless task completion after visible output", async () => {
  let requests = 0;
  const restore = mockFetch(async () => {
    requests += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  });

  try {
    const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    const progress = fakeProgress();
    const messages = [
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.User,
        name: undefined,
        content: [new vscode.LanguageModelTextPart("Finish the task.")]
      }),
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.Assistant,
        name: undefined,
        content: [
          new vscode.LanguageModelTextPart("The requested changes are implemented and validated."),
          new vscode.LanguageModelToolCallPart("call-complete", "task_complete", {})
        ]
      }),
      /** @type {import("vscode").LanguageModelChatRequestMessage} */ ({
        role: vscode.LanguageModelChatMessageRole.User,
        name: undefined,
        content: [{ callId: "call-complete", content: [] }]
      })
    ];

    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model" }),
      messages,
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({}),
      progress,
      cancellationToken()
    );

    assert.equal(requests, 0);
    assert.deepEqual(progress.parts.map((part) => /** @type {{ value?: string }} */ (part).value), ["Task completed."]);
  } finally {
    restore();
  }
});

test("rewrites VS Code tool descriptions before local requests", async () => {
  /** @type {Record<string, unknown> | undefined} */
  let requestBody;
  const restore = mockFetch(async (url, init) => {
    if (url.endsWith("/models")) {
      return Response.json({ data: [{ id: "local-model", owned_by: "local" }] });
    }
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ choices: [{ message: { content: "done" } }] });
  });

  try {
    const vscode = createVscodeApi({
      baseUrl: "http://localhost:1234/v1",
      model: "local-model",
      chatToolDescriptionRegexReplacements: { "host-only summary": "local summary" }
    });
    const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)));
    await provider.provideLanguageModelChatResponse(
      /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model", name: "local-model", family: "local", version: "local-model", maxInputTokens: 1000, maxOutputTokens: 100, capabilities: {} }),
      [/** @type {import("vscode").LanguageModelChatRequestMessage} */ (/** @type {unknown} */ ({ role: vscode.LanguageModelChatMessageRole.User, name: undefined, content: [new vscode.LanguageModelTextPart("use a tool")] }))],
      /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ ({
        requestInitiator: "test",
        tools: [{ name: "finish", description: "host-only summary", inputSchema: { type: "object", properties: {} } }],
        toolMode: vscode.LanguageModelChatToolMode.Auto
      }),
      fakeProgress(),
      cancellationToken()
    );

    const tools = /** @type {{ function?: { description?: string } }[]} */ (requestBody?.tools);
    assert.equal(tools[0]?.function?.description, "local summary");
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

for (const denialPoint of ["property access", "construction"]) {
  test(`falls back to text when native language-model thinking-part ${denialPoint} is denied`, async () => {
    const restore = mockFetch(async (url) => {
      if (url.endsWith("/models")) {
        return Response.json({ data: [{ id: "local-model", owned_by: "local" }] });
      }
      return Response.json({ choices: [{ message: { reasoning_content: "considering", content: "answer" } }] });
    });
    /** @type {string[]} */
    const logs = [];

    try {
      const vscode = createVscodeApi({ baseUrl: "http://localhost:1234/v1", model: "local-model" });
      if (denialPoint === "property access") {
        Object.defineProperty(vscode, "LanguageModelThinkingPart", {
          get() {
            throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: languageModelThinkingPart");
          }
        });
      } else {
        Object.defineProperty(vscode, "LanguageModelThinkingPart", {
          value: class {
            constructor() {
              throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: languageModelThinkingPart");
            }
          }
        });
      }
      const provider = createLocopiLanguageModelProvider({ secrets: { async get() {} }, subscriptions: [] }, /** @type {Parameters<typeof createLocopiLanguageModelProvider>[1]} */ (/** @type {unknown} */ (vscode)), {
        logger: { info(message) { logs.push(message); }, debug() {}, error() {}, show() {}, dispose() {} }
      });
      const progress = fakeProgress();

      await provider.provideLanguageModelChatResponse(
        /** @type {import("vscode").LanguageModelChatInformation} */ ({ id: "local-model", name: "local-model", family: "local", version: "local-model", maxInputTokens: 1000, maxOutputTokens: 100, capabilities: {} }),
        [/** @type {import("vscode").LanguageModelChatRequestMessage} */ (/** @type {unknown} */ ({ role: vscode.LanguageModelChatMessageRole.User, content: [new vscode.LanguageModelTextPart("think")] }))],
        /** @type {import("vscode").ProvideLanguageModelChatResponseOptions} */ (/** @type {unknown} */ ({ tools: [], toolMode: vscode.LanguageModelChatToolMode.Auto })),
        progress,
        cancellationToken()
      );

      assert.deepEqual(progress.parts.map((part) => /** @type {{ value?: string }} */ (part).value), [
        "<details open><summary>Thinking</summary>\n\n",
        "considering",
        "\n\n</details>\n\n",
        "answer"
      ]);
      assert.deepEqual(progress.parts.map((part) => /** @type {{ metadata?: unknown }} */ (part).metadata), [
        { locopi_hidden_progress: "reasoning" },
        { locopi_hidden_progress: "reasoning" },
        { locopi_hidden_progress: "reasoning" },
        undefined
      ]);
      assert.ok(logs.some((message) => message.includes("using text fallback") && message.includes("CANNOT use API proposal: languageModelThinkingPart")));
    } finally {
      restore();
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

/** @param {boolean} [requested] */
function cancellationToken(requested = false) {
  return /** @type {import("vscode").CancellationToken} */ ({
    isCancellationRequested: requested,
    onCancellationRequested() {
      return { dispose() {} };
    }
  });
}
