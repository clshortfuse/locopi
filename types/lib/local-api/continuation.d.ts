/**
 * Stable digest of a message list, covering role, text, tool-call ids/names/arguments and tool
 * results. Reasoning is excluded because the host does not replay it, which would make the digest
 * unstable across turns.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {string}
 */
export function conversationDigest(messages: LocalChatMessage[]): string;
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
export function resolveConversationContinuation(messages: LocalChatMessage[]): {
    previousResponseId: string;
    delta: LocalChatMessage[];
} | undefined;
/**
 * Remember the response that now represents this history, so the next turn can continue from it.
 *
 * @param {LocalChatMessage[]} messages the history served on this turn
 * @param {string | undefined} responseId
 */
export function rememberConversationContinuation(messages: LocalChatMessage[], responseId: string | undefined): void;
/** Test seam: drop all tracked conversations. */
export function resetConversationContinuations(): void;
/** Test/diagnostic seam: how many conversations are currently tracked. */
export function trackedConversationCount(): number;
export type LocalChatMessage = import("./chat-messages.js").LocalChatMessage;
