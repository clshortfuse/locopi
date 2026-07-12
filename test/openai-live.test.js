import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";

import { listOpenAICompatibleModels, streamOpenAICompatibleChatParts } from "../lib/local-api/openai-compatible.js";
import { parseEnvFile } from "../lib/utils/env-file.js";

const env = { ...(await readEnvForLiveTests()), ...process.env };
const liveSkipReason = liveTestSkipReason(env);
const liveVisionSkipReason = liveVisionTestSkipReason(env);
const RED_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP8z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

test("live OpenAI-compatible models smoke", { skip: liveSkipReason }, async (context) => {
  const models = await listOpenAICompatibleModels(liveOpenAIOptions());
  assert.ok(models.length > 0, "expected at least one local model");
  context.diagnostic(`Local models: ${models.slice(0, 5).map((model) => model.id).join(", ")}`);
});

test("live OpenAI-compatible chat smoke", { skip: liveSkipReason }, async (context) => {
  const text = await collectText(streamOpenAICompatibleChatParts({
    ...liveOpenAIOptions(),
    endpoint: liveEndpoint(),
    model: liveModel(),
    messages: [{ role: "user", content: "Return exactly: locopi-ok" }],
    maxOutputTokens: 32,
    idleTimeoutMs: 120_000
  }));

  context.diagnostic(`AI response: ${text}`);
  assert.match(text.toLowerCase(), /locopi-ok/u);
});

test("live OpenAI-compatible image input smoke", { skip: liveVisionSkipReason }, async (context) => {
  const text = await collectText(streamOpenAICompatibleChatParts({
    ...liveOpenAIOptions(),
    endpoint: liveEndpoint(),
    model: liveVisionModel(),
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "What color is the single square? Return one lowercase word." },
        { type: "image", mimeType: "image/png", data: RED_PNG_BASE64 }
      ]
    }],
    maxOutputTokens: 32,
    idleTimeoutMs: 120_000
  }));

  context.diagnostic(`Vision response: ${text}`);
  assert.match(text.toLowerCase(), /red/u);
});

async function readEnvForLiveTests() {
  try {
    return parseEnvFile(await readFile(".env", "utf8"));
  } catch {
    return {};
  }
}

/**
 * @param {Record<string, string | undefined>} liveEnv
 * @returns {false | string}
 */
function liveTestSkipReason(liveEnv) {
  if (!liveEnv.LOCOPI_LIVE_OPENAI_BASE_URL) {
    return "missing LOCOPI_LIVE_OPENAI_BASE_URL in .env";
  }
  if (!liveEnv.LOCOPI_LIVE_MODEL) {
    return "missing LOCOPI_LIVE_MODEL in .env";
  }
  return false;
}

/**
 * @param {Record<string, string | undefined>} liveEnv
 * @returns {false | string}
 */
function liveVisionTestSkipReason(liveEnv) {
  return liveTestSkipReason(liveEnv) || (!liveEnv.LOCOPI_LIVE_VISION_MODEL && !liveEnv.LOCOPI_LIVE_IMAGE_INPUT ? "missing LOCOPI_LIVE_VISION_MODEL or LOCOPI_LIVE_IMAGE_INPUT in .env" : false);
}

function liveOpenAIOptions() {
  return {
    baseUrl: env.LOCOPI_LIVE_OPENAI_BASE_URL ?? "",
    apiKey: env.LOCOPI_LIVE_OPENAI_API_KEY
  };
}

function liveEndpoint() {
  return env.LOCOPI_LIVE_OPENAI_ENDPOINT === "responses" ? "responses" : "chat-completions";
}

function liveModel() {
  return env.LOCOPI_LIVE_MODEL ?? "";
}

function liveVisionModel() {
  return env.LOCOPI_LIVE_VISION_MODEL || liveModel();
}

/** @param {AsyncIterable<import("../lib/local-api/openai-compatible.js").LocalChatResponsePart>} parts */
async function collectText(parts) {
  let text = "";
  for await (const part of parts) {
    if (part.type === "text") {
      text += part.text;
    }
  }
  return text.trim();
}
