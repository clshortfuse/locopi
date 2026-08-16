/**
 * @typedef {object} LocalTextContentPart
 * @property {'text'} type
 * @property {string} text
 */
/**
 * @typedef {object} LocalImageContentPart
 * @property {'image'} type
 * @property {string} data
 * @property {string} mimeType
 */
/** @typedef {LocalTextContentPart | LocalImageContentPart} LocalContentPart */
/**
 * @typedef {object} LocalToolCall
 * @property {string} callId
 * @property {string} name
 * @property {Record<string, unknown>} input
 */
/**
 * @typedef {object} LocalChatMessage
 * @property {LocalChatRole} role
 * @property {string | LocalContentPart[]} content
 * @property {string | undefined} [toolCallId]
 * @property {LocalToolCall[] | undefined} [toolCalls]
 */
/**
 * @param {readonly import("vscode").LanguageModelChatRequestMessage[]} messages
 * @param {{ LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole, LanguageModelThinkingPart?: unknown }} vscode
 * @param {string | undefined} systemInstructions
 * @returns {LocalChatMessage[]}
 */
export function localMessagesFromVscodeLanguageModelMessages(messages: readonly import("vscode").LanguageModelChatRequestMessage[], vscode: {
    LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole;
    LanguageModelThinkingPart?: unknown;
}, systemInstructions?: string | undefined): LocalChatMessage[];
/**
 * Keeps local-provider tool replay well-formed by preserving only complete,
 * uniquely identified call/result pairs and moving each result directly after
 * its assistant call batch. Intervening host replay parts therefore cannot
 * orphan an otherwise complete exchange.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {LocalChatMessage[]}
 */
export function repairLocalToolReplay(messages: LocalChatMessage[]): LocalChatMessage[];
/**
 * Once VS Code returns a terminal task_complete result, Locopi can render the
 * tool-call summary directly instead of spending another local model request
 * on a restatement.
 *
 * @param {LocalChatMessage[]} messages
 * @returns {{ summary: string, alreadyVisible: boolean } | undefined}
 */
export function terminalLocalTaskCompletion(messages: LocalChatMessage[]): {
    summary: string;
    alreadyVisible: boolean;
} | undefined;
/**
 * @param {readonly import("vscode").LanguageModelChatRequestMessage[]} messages
 * @param {{ LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole }} vscode
 * @returns {string | undefined}
 */
export function sourceInstructionsFromVscodeLanguageModelMessages(messages: readonly import("vscode").LanguageModelChatRequestMessage[], vscode: {
    LanguageModelChatMessageRole: typeof import("vscode").LanguageModelChatMessageRole;
}): string | undefined;
/**
 * @param {import("vscode").ChatContext} context
 * @param {string} currentPrompt
 * @param {string} configuredInstructions
 * @returns {LocalChatMessage[]}
 */
export function localMessagesFromChatContext(context: import("vscode").ChatContext, currentPrompt: string, configuredInstructions?: string): LocalChatMessage[];
/**
 * Create bounded, versioned chat-result metadata. Complete tool exchanges are
 * retained newest-first at the budget boundary and are never split.
 *
 * @param {LocalChatMessage[]} messages
 * @param {string} visibleAssistantText
 */
export function createLocopiChatReplayMetadata(messages: LocalChatMessage[], visibleAssistantText: string): {
    version: number;
    visibleAssistantText: string;
    messages: LocalChatMessage[];
};
/** @param {string} text */
export function isLocopiEmptyResponseFallbackText(text: string): boolean;
/**
 * @param {LocalChatMessage[]} messages
 */
export function messagesToTranscript(messages: LocalChatMessage[]): string;
/**
 * @param {LocalChatMessage[]} messages
 */
export function splitSystemMessages(messages: LocalChatMessage[]): {
    system: string;
    messages: LocalChatMessage[];
};
/**
 * @param {LocalChatMessage} message
 * @returns {string}
 */
export function localMessageText(message: LocalChatMessage): string;
/**
 * @param {LocalChatMessage} message
 * @returns {LocalImageContentPart[]}
 */
export function localMessageImages(message: LocalChatMessage): LocalImageContentPart[];
/** @typedef {'system' | 'user' | 'assistant' | 'tool'} LocalChatRole */
export const EMPTY_LOCAL_RESPONSE_TEXT: "The local model returned an empty response.";
export const EMPTY_LOCAL_RESPONSE_AFTER_TOOL_TEXT: "The local model returned an empty response after the last tool result.";
export const LOCOPI_CHAT_REPLAY_VERSION: 1;
export type LocalTextContentPart = {
    type: "text";
    text: string;
};
export type LocalImageContentPart = {
    type: "image";
    data: string;
    mimeType: string;
};
export type LocalContentPart = LocalTextContentPart | LocalImageContentPart;
export type LocalToolCall = {
    callId: string;
    name: string;
    input: Record<string, unknown>;
};
export type LocalChatMessage = {
    role: LocalChatRole;
    content: string | LocalContentPart[];
    toolCallId?: string | undefined;
    toolCalls?: LocalToolCall[] | undefined;
};
export type LocalChatRole = "system" | "user" | "assistant" | "tool";
