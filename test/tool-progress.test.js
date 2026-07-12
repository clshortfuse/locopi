import assert from "node:assert/strict";
import test from "node:test";

import { createLocopiEditToolProgressReporter } from "../lib/vscode/tool-progress.js";

test("reports create_file target while arguments stream", () => {
  /** @type {{ message: string, toolName: string, reportIndex: number, callId: string }[]} */
  const reports = [];
  const reporter = createLocopiEditToolProgressReporter({
    report(message, toolName, reportIndex, callId) {
      reports.push({ message, toolName, reportIndex, callId });
    }
  });

  reporter.accept({ type: "toolCallProgress", callId: "call-1", name: "create_file", argumentsText: "{\"filePath\":\"src/example.js\"," });
  reporter.finish({ type: "toolCall", callId: "call-1", name: "create_file", input: { filePath: "src/example.js", content: "hello" } });
  reporter.dispose();

  assert.deepEqual(reports, [{
    message: "Preparing file creation for example.js.",
    toolName: "create_file",
    reportIndex: 1,
    callId: "call-1"
  }]);
});

test("reports streamed patch targets from escaped argument text", () => {
  /** @type {string[]} */
  const reports = [];
  const reporter = createLocopiEditToolProgressReporter({
    report(message) {
      reports.push(message);
    }
  });

  reporter.accept({
    type: "toolCallProgress",
    callId: "call-1",
    name: "apply_patch",
    argumentsText: String.raw`{"input":"*** Begin Patch\n*** Update File: /workspace/src/example.js\n@@\n"}`
  });
  reporter.dispose();

  assert.deepEqual(reports, ["Preparing patch for example.js."]);
});

test("reports size progress for large edit arguments", () => {
  /** @type {string[]} */
  const reports = [];
  const reporter = createLocopiEditToolProgressReporter({
    report(message) {
      reports.push(message);
    }
  });

  reporter.accept({ type: "toolCallProgress", callId: "call-1", name: "copilot_insertEdit", argumentsText: `{"filePath":"src/example.js","text":"${"x".repeat(2500)}` });
  reporter.dispose();

  assert.equal(reports.length, 2);
  assert.equal(reports[0], "Preparing edit for example.js.");
  assert.match(reports[1], /^Generating edit for example\.js \(\d+ KB streamed\)\.$/u);
});