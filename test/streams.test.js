import assert from "node:assert/strict";
import test from "node:test";

import { decodeJsonLineStream, decodeSseEvents, decodeSseJsonEvents } from "../lib/local-api/streams.js";

const encoder = new TextEncoder();

/** @param {string} text */
function streamFromText(text) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    }
  });
}

test("decodeSseEvents parses named events", async () => {
  const events = [];
  for await (const event of decodeSseEvents(streamFromText("event: message.delta\ndata: {\"content\":\"Hi\"}\n\n"))) {
    events.push(event);
  }

  assert.deepEqual(events, [{ event: "message.delta", data: '{"content":"Hi"}' }]);
});

test("decodeSseJsonEvents copies named event to type when missing", async () => {
  const events = [];
  for await (const event of decodeSseJsonEvents(streamFromText("event: message.delta\ndata: {\"content\":\"Hi\"}\n\n"))) {
    events.push(event);
  }

  assert.deepEqual(events, [{ type: "message.delta", content: "Hi" }]);
});

test("decodeJsonLineStream parses Ollama-style JSON lines", async () => {
  const events = [];
  for await (const event of decodeJsonLineStream(streamFromText('{"done":false}\n{"done":true}\n'))) {
    events.push(event);
  }

  assert.deepEqual(events, [{ done: false }, { done: true }]);
});
