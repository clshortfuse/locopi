import assert from "node:assert/strict";
import test from "node:test";

import { LOCOPI_COMMANDS, locopiStatusDashboardHtml, registerLocopiCommands } from "../lib/vscode/commands.js";

/** @typedef {{ text: string, command?: unknown, name?: string, tooltip?: unknown, show(): void, dispose(): void }} TestStatusItem */
/** @typedef {{ title?: string, description?: string, detail?: string, command?: unknown, tooltip?: unknown, show(): void, dispose(): void }} TestChatStatusItem */
/** @typedef {{ viewType: string, title: string, showOptions: unknown, panelOptions: { enableScripts?: boolean }, webview: { html: string, receive(message: unknown): Promise<void> }, dispose(): void }} TestWebviewPanel */

test("status dashboard renders local provider state", () => {
  const html = locopiStatusDashboardHtml(testRuntime());

  assert.match(html, /Locopi Status/u);
  assert.match(html, /local-coder/u);
  assert.match(html, /Inline completions/u);
  assert.match(html, /Provider diagnostics/u);
  assert.match(html, /VS Code 1\.130\.0/u);
  assert.match(html, /Agent mode/u);
  assert.match(html, /Model customization/u);
  assert.match(html, /Native thinking/u);
  assert.match(html, /Usage reporting/u);
  assert.match(html, /Instruction replacements/u);
  assert.match(html, /data-replacement-scope="toolDescriptions"/u);
  assert.match(html, /acquireVsCodeApi/u);
  const script = /<script>([\s\S]+)<\/script>/u.exec(html)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
});

test("status dashboard explains LM Studio metadata and generation routing", () => {
  const runtime = testRuntime();
  runtime.configuration.provider = "lmstudio-rest";
  runtime.configuration.endpointDiscovery = ["openai-compatible", "lmstudio-rest"];
  const html = locopiStatusDashboardHtml(runtime);

  assert.match(html, /Auto: Responses → Chat Completions → native \/api\/v1\/chat/u);
  assert.match(html, /LM Studio native \/api\/v1 metadata and model loading enabled/u);
  assert.match(html, /LM Studio native \/api\/v1 metadata and model loading enabled/u);
});

test("registers status bar and chat status surfaces", async () => {
  /** @type {TestStatusItem[]} */
  const statusItems = [];
  /** @type {TestChatStatusItem[]} */
  const chatStatusItems = [];
  const vscode = createCommandApiStub({ statusItems, chatStatusItems });
  const context = { subscriptions: [], secrets: { get: async () => {} } };

  registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
  await Promise.resolve();

  assert.equal(statusItems.length, 1);
  assert.equal(statusItems[0].text, "$(locopi-logo)");
  assert.equal(statusItems[0].command, LOCOPI_COMMANDS.status);
  assert.equal(chatStatusItems.length, 1);
  assert.equal(chatStatusItems[0].title, "Locopi");
  assert.match(String(chatStatusItems[0].detail), /Inline completions/u);
});

test("denied Chat status proposal preserves the stable status bar", () => {
  /** @type {TestStatusItem[]} */
  const statusItems = [];
  /** @type {string[]} */
  const logs = [];
  const vscode = createCommandApiStub({ statusItems, denyChatStatus: true });
  const context = { subscriptions: [], secrets: { get: async () => {} } };

  assert.doesNotThrow(() => registerLocopiCommands(
    context,
    /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)),
    { logger: { info(message) { logs.push(message); }, debug() {}, error() {}, show() {}, dispose() {} } }
  ));

  assert.equal(statusItems.length, 1);
  assert.equal(statusItems[0].command, LOCOPI_COMMANDS.status);
  assert.ok(logs.some((message) => message.includes("native Chat status item is unavailable")));
});

test("denied Chat status proposal getter preserves the stable status bar", () => {
  /** @type {TestStatusItem[]} */
  const statusItems = [];
  /** @type {string[]} */
  const logs = [];
  const vscode = createCommandApiStub({ statusItems });
  Object.defineProperty(vscode.window, "createChatStatusItem", {
    get() {
      throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: chatStatusItem");
    }
  });
  const context = { subscriptions: [], secrets: { get: async () => {} } };

  assert.doesNotThrow(() => registerLocopiCommands(
    context,
    /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)),
    { logger: { info(message) { logs.push(message); }, debug() {}, error() {}, show() {}, dispose() {} } }
  ));

  assert.equal(statusItems.length, 1);
  assert.ok(logs.some((message) => message.includes("native Chat status item is unavailable")));
});

test("status command opens dashboard webview", async () => {
  /** @type {TestWebviewPanel[]} */
  const panels = [];
  const vscode = createCommandApiStub({ panels });
  const context = { subscriptions: [], secrets: { get: async () => {} } };
  const restore = mockFetch(async () => Response.json({ data: [{ id: "local-model" }] }));

  try {
    registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
    await vscode.commands.executeCommand(LOCOPI_COMMANDS.status);

    assert.equal(panels.length, 1);
    assert.equal(panels[0].viewType, "locopi.status");
    assert.equal(panels[0].panelOptions.enableScripts, true);
    assert.match(panels[0].webview.html, /Locopi Status/u);
    assert.match(panels[0].webview.html, /1 model discovered/u);
    assert.match(panels[0].webview.html, /Feature gates/u);
  } finally {
    restore();
  }
});

test("status dashboard survives denied native thinking API access", async () => {
  /** @type {TestWebviewPanel[]} */
  const panels = [];
  const vscode = createCommandApiStub({ panels });
  for (const proposalApi of ["LanguageModelThinkingPart", "ChatResponseThinkingProgressPart"]) {
    Object.defineProperty(vscode, proposalApi, {
      get() {
        throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: languageModelThinkingPart");
      }
    });
  }
  const context = { subscriptions: [], secrets: { get: async () => {} } };
  const restore = mockFetch(async () => Response.json({ data: [{ id: "local-model" }] }));

  try {
    registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
    await vscode.commands.executeCommand(LOCOPI_COMMANDS.status);

    assert.equal(panels.length, 1);
    assert.match(panels[0].webview.html, /Native thinking/u);
    assert.match(panels[0].webview.html, /Unavailable/u);
  } finally {
    restore();
  }
});

test("status dashboard applies replacement settings from webview messages", async () => {
  /** @type {TestWebviewPanel[]} */
  const panels = [];
  /** @type {{ section: string, key: string, value: unknown }[]} */
  const updates = [];
  const vscode = createCommandApiStub({ panels, updates });
  const context = { subscriptions: [], secrets: { get: async () => {} } };
  const restore = mockFetch(async () => Response.json({ data: [{ id: "local-model" }] }));

  try {
    registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
    await vscode.commands.executeCommand(LOCOPI_COMMANDS.status);
    await panels[0].webview.receive({
      type: "updateInstructionReplacements",
      scope: "instructions",
      flags: "gu",
      replacements: { Microsoft: "Local" }
    });

    assert.deepEqual(updates.slice(-2), [
      { section: "locopi", key: "chatRegexFlags", value: "gu" },
      { section: "locopi", key: "chatInstructionsRegexReplacements", value: { Microsoft: "Local" } }
    ]);
  } finally {
    restore();
  }
});

/**
 * @returns {import("../lib/vscode/runtime.js").LocopiRuntime}
 */
function testRuntime() {
  return {
    apiKey: "secret",
    configuration: {
      provider: "openai-compatible",
      model: "local-coder",
      baseUrl: "http://localhost:1234/",
      inferenceProtocol: "auto",
      openaiEndpoint: "chat-completions",
      endpointDiscovery: ["openai-compatible"],
      authMode: "apiKey",
      autoLoadModels: true,
      maxOutputTokens: 0,
      maxInputTokens: 0,
      temperature: undefined,
      reasoningMode: "auto",
      streamIdleTimeoutMs: 120_000,
      editProgressIntervalMs: 30_000,
      inlineCompletions: { enabled: true, model: "auto", maxPrefixCharacters: 6000, maxSuffixCharacters: 2000, timeoutMs: 10_000 },
      chatParticipantModelSource: "selected",
      imageInput: "auto",
      toolCalling: "auto",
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
    }
  };
}

  assert.match(html, /Locopi Status/u);
  assert.match(html, /local-coder/u);
  assert.match(html, /Inline completions/u);
  assert.match(html, /command:locopi\.showInlineCompletionOptions/u);
});

test("registers status bar and chat status surfaces", async () => {
  /** @type {TestStatusItem[]} */
  const statusItems = [];
  /** @type {TestChatStatusItem[]} */
  const chatStatusItems = [];
  const vscode = createCommandApiStub({ statusItems, chatStatusItems });
  const context = { subscriptions: [], secrets: { get: async () => {} } };

  registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
  await Promise.resolve();

  assert.equal(statusItems.length, 1);
  assert.equal(statusItems[0].text, "$(locopi-logo)");
  assert.equal(statusItems[0].command, LOCOPI_COMMANDS.status);
  assert.equal(chatStatusItems.length, 1);
  assert.equal(chatStatusItems[0].title, "Locopi");
  assert.match(String(chatStatusItems[0].detail), /Inline completions/u);
});

test("status command opens dashboard webview", async () => {
  /** @type {TestWebviewPanel[]} */
  const panels = [];
  const vscode = createCommandApiStub({ panels });
  const context = { subscriptions: [], secrets: { get: async () => {} } };

  registerLocopiCommands(context, /** @type {import("../lib/vscode/commands.js").VscodeCommandApi} */ (/** @type {unknown} */ (vscode)));
  await vscode.commands.executeCommand(LOCOPI_COMMANDS.status);

  assert.equal(panels.length, 1);
  assert.equal(panels[0].viewType, "locopi.status");
  assert.match(panels[0].webview.html, /Locopi Status/u);
});

/** @param {(url: string, init?: RequestInit) => Promise<Response>} handler */
function mockFetch(handler) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = /** @type {typeof fetch} */ (async (input, init) => handler(String(input), init));
  return () => {
    globalThis.fetch = originalFetch;
  };
}

/**
 * @param {{ statusItems?: TestStatusItem[], chatStatusItems?: TestChatStatusItem[], panels?: TestWebviewPanel[], updates?: { section: string, key: string, value: unknown }[], denyChatStatus?: boolean }} [options]
 */
function createCommandApiStub(options = {}) {
  const configuration = new Map();
  /** @type {Map<string, (...args: unknown[]) => unknown>} */
  const commands = new Map();
  const statusItems = options.statusItems ?? [];
  const chatStatusItems = options.chatStatusItems ?? [];
  const panels = options.panels ?? [];
  const updates = options.updates ?? [];
  return {
    commands: {
      /**
       * @param {string} command
       * @param {(...args: unknown[]) => unknown} callback
       */
      registerCommand(command, callback) {
        commands.set(command, callback);
        return { dispose() {} };
      },
      /**
       * @param {string} command
       * @param {...unknown} args
       */
      async executeCommand(command, ...args) {
        return await commands.get(command)?.(...args);
      }
    },
    workspace: {
      getConfiguration(section = "") {
        return {
          /**
           * @param {string} key
           * @param {unknown} fallback
           */
          get(key, fallback) {
            const qualifiedKey = `${section}.${key}`;
            return configuration.has(qualifiedKey) ? configuration.get(qualifiedKey) : fallback;
          },
          /**
           * @param {string} key
           * @param {unknown} value
           */
          async update(key, value) {
            configuration.set(`${section}.${key}`, value);
            updates.push({ section, key, value });
          }
        };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      }
    },
    window: {
      createStatusBarItem() {
        const item = { text: "", command: "", show() {}, dispose() {} };
        statusItems.push(item);
        return item;
      },
      createChatStatusItem() {
        if (options.denyChatStatus) {
          throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: chatStatusItem");
        }
        const item = { title: "", description: "", detail: "", command: "", show() {}, dispose() {} };
        chatStatusItems.push(item);
        return item;
      },
      /**
       * @param {string} viewType
       * @param {string} title
       * @param {unknown} showOptions
       * @param {{ enableScripts?: boolean }} panelOptions
       */
      createWebviewPanel(viewType, title, showOptions, panelOptions) {
        /** @type {((message: unknown) => void | Promise<void>) | undefined} */
        let messageListener;
        const webview = {
          html: "",
          onDidReceiveMessage(/** @type {(message: unknown) => void | Promise<void>} */ listener) {
            messageListener = listener;
            return { dispose() {} };
          },
          async postMessage() { return true; },
          async receive(/** @type {unknown} */ message) {
            await messageListener?.(message);
          }
        };
        const panel = { viewType, title, showOptions, panelOptions, webview, onDidDispose() { return { dispose() {} }; }, dispose() {} };
        panels.push(panel);
        return panel;
      },
      async showInformationMessage() {},
      async showWarningMessage() {},
      async showErrorMessage() {},
      async showInputBox() {},
      async showQuickPick() {}
    },
    ConfigurationTarget: { Global: true },
    StatusBarAlignment: { Right: 2 },
    ViewColumn: { One: 1 }
  };
}