import assert from "node:assert/strict";
import test from "node:test";

import { activateWithVscode } from "../lib/vscode/activate.js";
import { LOCOPI_COMMANDS } from "../lib/vscode/commands.js";
import { LOCOPI_OUTPUT_CHANNEL_NAME } from "../lib/vscode/diagnostics.js";
import { LOCOPI_LANGUAGE_MODEL_VENDOR } from "../lib/vscode/language-model-provider.js";

test("activateWithVscode registers every host surface with strict VS Code API objects", () => {
  const context = fakeContext();
  const vscode = fakeVscode();

  assert.doesNotThrow(() => activateWithVscode(context, /** @type {Parameters<typeof activateWithVscode>[1]} */ (/** @type {unknown} */ (vscode))));

  assert.deepEqual(vscode.registeredCommands, Object.values(LOCOPI_COMMANDS));
  assert.equal(vscode.statusBarItem.command, LOCOPI_COMMANDS.status);
  assert.equal(Object.hasOwn(vscode.chatStatusItem, "command"), false);
  assert.equal(vscode.languageModelVendor, LOCOPI_LANGUAGE_MODEL_VENDOR);
  assert.deepEqual(vscode.selectedModelSelectors, [{ vendor: LOCOPI_LANGUAGE_MODEL_VENDOR }]);
  assert.equal(vscode.inlineCompletionProviders, 1);
  assert.equal(vscode.chatParticipantId, "locopi.chat");
  assert.equal(vscode.outputChannelName, LOCOPI_OUTPUT_CHANNEL_NAME);
  assert.equal(vscode.registrationOrder[0], "languageModelProvider");
  assert.equal(context.subscriptions.length, 23);
});

test("denied Chat status proposal keeps the provider and stable host surfaces active", () => {
  const context = fakeContext();
  const vscode = fakeVscode({ failChatStatus: true });

  assert.doesNotThrow(() => activateWithVscode(context, /** @type {Parameters<typeof activateWithVscode>[1]} */ (/** @type {unknown} */ (vscode))));

  assert.deepEqual(vscode.registeredCommands, Object.values(LOCOPI_COMMANDS));
  assert.equal(vscode.languageModelVendor, LOCOPI_LANGUAGE_MODEL_VENDOR);
  assert.equal(vscode.inlineCompletionProviders, 1);
  assert.equal(vscode.chatParticipantId, "locopi.chat");
  assert.deepEqual(vscode.registrationOrder, ["languageModelProvider", "chatStatusItem"]);
  assert.match(vscode.outputLines.join("\n"), /native Chat status item is unavailable; using stable status surfaces/u);
});

for (const [failure, options] of /** @type {const} */ ([
  ["diagnostics output", { failOutputChannel: true }],
  ["command registration", { failCommandRegistration: true }],
  ["inline provider registration", { failInlineRegistration: true }],
  ["chat participant registration", { failParticipantRegistration: true }]
])) {
  test(`optional ${failure} failure leaves the language model provider active`, () => {
    const vscode = fakeVscode(options);

    assert.doesNotThrow(() => activateWithVscode(fakeContext(), /** @type {Parameters<typeof activateWithVscode>[1]} */ (/** @type {unknown} */ (vscode))));

    assert.equal(vscode.languageModelVendor, LOCOPI_LANGUAGE_MODEL_VENDOR);
    assert.equal(vscode.registrationOrder[0], "languageModelProvider");
  });
}

function fakeContext() {
  return {
    subscriptions: [],
    secrets: {
      /** @returns {Promise<string | undefined>} */
      async get() {
        return;
      },
      async store() {},
      async delete() {}
    }
  };
}

/** @param {{ failChatStatus?: boolean, failOutputChannel?: boolean, failCommandRegistration?: boolean, failInlineRegistration?: boolean, failParticipantRegistration?: boolean }} [options] */
function fakeVscode(options = {}) {
  class EventEmitter {
    event = () => ({ dispose() {} });
    fire() {}
    dispose() {}
  }

  const statusBarItem = {
    name: "",
    text: "",
    tooltip: undefined,
    command: undefined,
    show() {},
    hide() {},
    dispose() {}
  };
  const chatStatusItem = Object.preventExtensions({
    id: "locopi.status",
    title: "",
    description: "",
    detail: undefined,
    tooltip: undefined,
    show() {},
    hide() {},
    dispose() {}
  });
  const vscode = {
    registeredCommands: /** @type {string[]} */ ([]),
    selectedModelSelectors: /** @type {{ vendor?: string }[]} */ ([]),
    languageModelVendor: "",
    inlineCompletionProviders: 0,
    chatParticipantId: "",
    outputChannelName: "",
    outputLines: /** @type {string[]} */ ([]),
    registrationOrder: /** @type {string[]} */ ([]),
    statusBarItem,
    chatStatusItem,
    commands: {
      registerCommand(/** @type {string} */ command, /** @type {(...args: unknown[]) => unknown} */ callback) {
        void callback;
        if (options.failCommandRegistration) {
          throw new Error("Command registration unavailable");
        }
        vscode.registeredCommands.push(command);
        return { dispose() {} };
      },
      async executeCommand() {}
    },
    workspace: {
      getConfiguration() {
        return {
          get(/** @type {string} */ _key, /** @type {unknown} */ defaultValue) {
            return defaultValue;
          },
          async update() {}
        };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      }
    },
    window: {
      createStatusBarItem() {
        return statusBarItem;
      },
      createChatStatusItem() {
        vscode.registrationOrder.push("chatStatusItem");
        if (options.failChatStatus) {
          throw new Error("Extension 'shortfuse.locopi' CANNOT use API proposal: chatStatusItem");
        }
        return chatStatusItem;
      },
      createOutputChannel(/** @type {string} */ name) {
        if (options.failOutputChannel) {
          throw new Error("Output channel unavailable");
        }
        vscode.outputChannelName = name;
        return { appendLine(/** @type {string} */ value) { vscode.outputLines.push(value); }, show() {}, dispose() {} };
      },
      async showInformationMessage() {},
      async showWarningMessage() {},
      async showErrorMessage() {},
      async showInputBox() {},
      async showQuickPick() {}
    },
    lm: {
      tools: [],
      registerLanguageModelChatProvider(/** @type {string} */ vendor, /** @type {unknown} */ provider) {
        void provider;
        vscode.registrationOrder.push("languageModelProvider");
        vscode.languageModelVendor = vendor;
        return { dispose() {} };
      },
      async selectChatModels(/** @type {{ vendor?: string }} */ selector) {
        vscode.selectedModelSelectors.push(selector);
        return [];
      },
      async invokeTool() {
        return { content: [] };
      }
    },
    languages: {
      registerInlineCompletionItemProvider(/** @type {unknown} */ selector, /** @type {unknown} */ provider) {
        void selector;
        void provider;
        if (options.failInlineRegistration) {
          throw new Error("Inline completion registration unavailable");
        }
        vscode.inlineCompletionProviders += 1;
        return { dispose() {} };
      }
    },
    chat: {
      createChatParticipant(/** @type {string} */ id, /** @type {unknown} */ handler) {
        void handler;
        if (options.failParticipantRegistration) {
          throw new Error("Chat participant registration unavailable");
        }
        vscode.chatParticipantId = id;
        return { dispose() {} };
      }
    },
    EventEmitter,
    StatusBarAlignment: { Right: 2 },
    ConfigurationTarget: { Global: true },
    ViewColumn: { One: 1 },
    LanguageModelTextPart: class {},
    LanguageModelToolCallPart: class {},
    LanguageModelDataPart: class {},
    LanguageModelChatMessageRole: { User: 1, Assistant: 2 },
    LanguageModelChatToolMode: { Auto: 1, Required: 2 },
    Uri: { parse: (/** @type {string} */ value) => ({ value }) }
  };
  return vscode;
}
