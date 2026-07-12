import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS,
  DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS,
  readLocopiConfiguration,
  resolveChatInstructions,
  resolveVscodeLanguageModelTools
} from "../lib/vscode/configuration.js";
import {
  clearLocopiInstructionReplacementSnapshots,
  onLocopiInstructionReplacementSnapshot,
  readLocopiInstructionReplacementSnapshots,
  recordLocopiInstructionReplacementSnapshot
} from "../lib/vscode/instruction-replacements.js";

test.beforeEach(() => {
  clearLocopiInstructionReplacementSnapshots();
});

test("reads built-in and custom replacement maps", () => {
  const disabledPattern = Object.keys(DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS)[0];
  assert.ok(disabledPattern);
  const configuration = testConfiguration({
    chatInstructionsPlacement: "replace",
    chatRegexFlags: "gi",
    chatInstructionsRegexReplacements: {
      [disabledPattern]: "",
      "custom instructions": "local instructions"
    },
    chatToolDescriptionRegexReplacements: {
      "custom tool": "local tool"
    }
  });

  assert.equal(configuration.chatInstructionsPlacement, "replace");
  assert.equal(configuration.chatRegexFlags, "gi");
  assert.equal(configuration.chatInstructionsRegexReplacements[disabledPattern], "");
  assert.equal(configuration.chatInstructionsRegexReplacements["custom instructions"], "local instructions");
  assert.equal(configuration.chatToolDescriptionRegexReplacements["custom tool"], "local tool");
  for (const pattern of Object.keys(DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS)) {
    assert.ok(Object.hasOwn(configuration.chatToolDescriptionRegexReplacements, pattern));
  }
});

test("rewrites tool descriptions and records sorted preview entries", () => {
  const configuration = testConfiguration({
    chatToolDescriptionRegexReplacements: { "host tool": "local tool" }
  });
  const tools = [
    { name: "zeta", description: "host tool zeta" },
    { name: "alpha", description: "unchanged" }
  ];

  const rewritten = resolveVscodeLanguageModelTools(tools, configuration);
  assert.notEqual(rewritten, tools);
  assert.equal(rewritten[0]?.description, "local tool zeta");
  assert.equal(tools[0]?.description, "host tool zeta");
  assert.deepEqual(readLocopiInstructionReplacementSnapshots().toolDescriptions?.entries?.map((entry) => entry.label), ["alpha", "zeta"]);
});

test("records rewritten source instructions without persisting listener mutations", () => {
  const configuration = testConfiguration({
    chatInstructionsPlacement: "off",
    chatInstructionsRegexReplacements: { "source host": "source local" }
  });
  /** @type {import("../lib/vscode/instruction-replacements.js").LocopiInstructionReplacementSnapshot | undefined} */
  let observed;
  const unsubscribe = onLocopiInstructionReplacementSnapshot((scope, snapshot) => {
    if (scope === "instructions") {
      observed = snapshot;
      snapshot.original = "listener mutation";
    }
  });

  try {
    assert.equal(resolveChatInstructions("source host", configuration), "source local");
    assert.equal(observed?.rewritten, "source local");
    assert.equal(readLocopiInstructionReplacementSnapshots().instructions?.original, "source host");
  } finally {
    unsubscribe();
  }
});

test("replacement snapshot listeners cannot affect request construction", () => {
  const unsubscribe = onLocopiInstructionReplacementSnapshot(() => {
    throw new Error("listener failure");
  });
  try {
    assert.doesNotThrow(() => recordLocopiInstructionReplacementSnapshot("instructions", "before", "after"));
    assert.equal(readLocopiInstructionReplacementSnapshots().instructions?.rewritten, "after");
  } finally {
    unsubscribe();
  }
});

/**
 * @param {Record<string, unknown>} [values]
 */
function testConfiguration(values = {}) {
  return readLocopiConfiguration({
    workspace: {
      getConfiguration() {
        return {
          get(key, defaultValue) {
            return Object.hasOwn(values, key) ? values[key] : defaultValue;
          },
          async update() {}
        };
      }
    }
  });
}
