import assert from "node:assert/strict";
import test from "node:test";

import { LOCOPI_COMMANDS, locopiStatusDashboardHtml, registerLocopiCommands } from "../lib/vscode/commands.js";

/** @typedef {{ text: string, command?: unknown, name?: string, tooltip?: unknown, show(): void, dispose(): void }} TestStatusItem */
/** @typedef {{ title?: string, description?: string, detail?: string, command?: unknown, tooltip?: unknown, show(): void, dispose(): void }} TestChatStatusItem */
/** @typedef {{ viewType: string, title: string, showOptions: unknown, panelOptions: unknown, webview: { html: string }, dispose(): void }} TestWebviewPanel */

test("status dashboard renders local provider state", () => {
  const html = locopiStatusDashboardHtml(testRuntime());

  assert.match(html, /Locopi Status/u);
  assert.match(html, /local-coder/u);
  assert.match(html, /Inline completions/u);
  assert.match(html, /Provider diagnostics/u);
  assert.match(html, /VS Code 1\.128\.0/u);
  assert.match(html, /Agent mode/u);
  assert.match(html, /Model customization/u);
  assert.match(html, /Native thinking/u);
  assert.match(html, /Usage reporting/u);
  assert.match(html, /command:locopi\.showInlineCompletionOptions/u);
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
    assert.match(panels[0].webview.html, /Locopi Status/u);
    assert.match(panels[0].webview.html, /1 model discovered/u);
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
      chatInstructionsMode: "optional",
      chatInstructionsRegexPattern: "",
      chatInstructionsRegexReplacement: "",
      chatInstructionsRegexFlags: "g"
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
 * @param {{ statusItems?: TestStatusItem[], chatStatusItems?: TestChatStatusItem[], panels?: TestWebviewPanel[] }} [options]
 */
function createCommandApiStub(options = {}) {
  const configuration = new Map();
  /** @type {Map<string, (...args: unknown[]) => unknown>} */
  const commands = new Map();
  const statusItems = options.statusItems ?? [];
  const chatStatusItems = options.chatStatusItems ?? [];
  const panels = options.panels ?? [];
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
      getConfiguration() {
        return {
          /**
           * @param {string} key
           * @param {unknown} fallback
           */
          get(key, fallback) {
            return configuration.has(key) ? configuration.get(key) : fallback;
          },
          /**
           * @param {string} key
           * @param {unknown} value
           */
          async update(key, value) {
            configuration.set(key, value);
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
        const item = { title: "", description: "", detail: "", command: "", show() {}, dispose() {} };
        chatStatusItems.push(item);
        return item;
      },
      /**
       * @param {string} viewType
       * @param {string} title
       * @param {unknown} showOptions
       * @param {unknown} panelOptions
       */
      createWebviewPanel(viewType, title, showOptions, panelOptions) {
        const panel = { viewType, title, showOptions, panelOptions, webview: { html: "" }, dispose() {} };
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