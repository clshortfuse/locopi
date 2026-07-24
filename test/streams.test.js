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

test("decodeSseJsonEvents rejects non-object JSON payloads", async () => {
  for (const data of ["null", "[]", "42", '"text"']) {
    await assert.rejects(async () => {
      for await (const event of decodeSseJsonEvents(streamFromText(`data: ${data}\n\n`))) {
        assert.fail(`unexpected event ${JSON.stringify(event)}`);
      }
    }, /SSE event contained invalid JSON/u);
  }
});

test("decodeSseEvents reports comment heartbeat activity", async () => {
  let activity = 0;
  const events = [];
  for await (const event of decodeSseEvents(streamFromText(": keep-alive\n\n"), {
    onActivity() {
      activity += 1;
    }
  })) {
    events.push(event);
  }

  assert.equal(activity, 1);
  assert.deepEqual(events, []);
});

test("decodeJsonLineStream parses Ollama-style JSON lines", async () => {
  const events = [];
  for await (const event of decodeJsonLineStream(streamFromText('{"done":false}\n{"done":true}\n'))) {
    events.push(event);
  }

  assert.deepEqual(events, [{ done: false }, { done: true }]);
});
