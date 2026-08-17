/**
 * Server-side conversation continuation for the Responses endpoint.
 *
 * VS Code's chat-provider API is stateless: it hands over the whole history every turn with no
 * conversation identity, and it does not replay the model's reasoning. An endpoint that
 * reconstructs prompts from history therefore sees a rewritten conversation and discards its
 * resident prefix. `previous_response_id` avoids that by keeping the conversation on the server, so
 * the client sends only what is new and reasoning never round-trips.
 *
 * Identity is recovered by remembering `digest(messages) -> responseId` per served turn: the next
 * turn's history starts with the previous turn's messages, so the longest known prefix identifies
 * the conversation and the remainder is the delta.
 *
 * Fails safe throughout. A miss, an evicted id, a restarted server, or a rewritten history yields
 * no continuation and the caller sends the full stateless request.
 */

import { createHash } from "node:crypto";

/** Bounded so a long session cannot grow the map without limit. */
const MAX_TRACKED_CONVERSATIONS = 128;

/** Shortest prefix worth matching; below this a match is more likely coincidence than identity. */
const MIN_PREFIX_MESSAGES = 1;

/** @typedef {import("./chat-messages.js").LocalChatMessage} LocalChatMessage */

/**
 * digest -> responseId, in insertion order so the oldest entry is evicted first.
 * @type {Map<string, string>}
 */
const conversations = new Map();

/**
 * Stable digest of a message list, covering role, text, tool-call ids/names/arguments and tool
 * results. Reasoning is excluded because the host does not replay it, which would make the digest
 * unstable across turns.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {string}
 */
export function conversationDigest(messages) {
  const canonical = messages.map((message) => ({
    role: message.role,
    content: typeof message.content === "string"
      ? message.content
      : message.content.map((part) => (part.type === "text" ? { t: part.text } : { i: part.mimeType })),
    ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
    ...(message.toolCalls ? {
      toolCalls: message.toolCalls.map((toolCall) => ({
        callId: toolCall.callId,
        name: toolCall.name,
        input: toolCall.input
      }))
    } : {})
  }));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/**
 * Find the stored response this request continues, and the messages that are new since then.
 *
 * Walks from the longest candidate prefix down, because the longest match is the most recent turn.
 * Leading assistant messages are stripped from the delta: they are the endpoint's own previous
 * output, which it already holds.
 *
 * @param {LocalChatMessage[]} messages full history as handed over by the host
 * @returns {{ previousResponseId: string, delta: LocalChatMessage[] } | undefined}
 */
export function resolveConversationContinuation(messages) {
  if (messages.length <= MIN_PREFIX_MESSAGES) {
    return;
  }
  for (let length = messages.length - 1; length >= MIN_PREFIX_MESSAGES; length -= 1) {
    const previousResponseId = conversations.get(conversationDigest(messages.slice(0, length)));
    if (!previousResponseId) {
      continue;
    }
    let delta = messages.slice(length);
    while (delta.length > 0 && delta[0].role === "assistant") {
      delta = delta.slice(1);
    }
    if (delta.length === 0) {
      // Nothing new to send; fall back rather than issue a request the endpoint cannot advance.
      return;
    }
    return { previousResponseId, delta };
  }
}

/**
 * Remember the response that now represents this history, so the next turn can continue from it.
 *
 * @param {LocalChatMessage[]} messages the history served on this turn
 * @param {string | undefined} responseId
 */
export function rememberConversationContinuation(messages, responseId) {
  if (!responseId || messages.length === 0) {
    return;
  }
  const digest = conversationDigest(messages);
  // Re-insert so recently used conversations are evicted last.
  conversations.delete(digest);
  conversations.set(digest, responseId);
  while (conversations.size > MAX_TRACKED_CONVERSATIONS) {
    const oldest = conversations.keys().next();
    if (oldest.done) {
      break;
    }
    conversations.delete(oldest.value);
  }
}

/** Test seam: drop all tracked conversations. */
export function resetConversationContinuations() {
  conversations.clear();
}

/** Test/diagnostic seam: how many conversations are currently tracked. */
export function trackedConversationCount() {
  return conversations.size;
}
