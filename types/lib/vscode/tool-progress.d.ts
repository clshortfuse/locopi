/**
 * @typedef {object} EditToolProgressState
 * @property {string} name
 * @property {string} text
 * @property {number} reports
 * @property {number} nextProgressChars
 * @property {number} startedAtMs
 * @property {number} nextProgressMs
 * @property {string | undefined} [target]
 */
/**
 * @typedef {object} LocopiEditToolProgressReporter
 * @property {(part: import("../local-api/openai-compatible.js").LocalChatToolCallProgressPart) => void} accept
 * @property {(toolCall: import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart) => void} finish
 * @property {() => void} dispose
 */
/**
 * @param {{ report(message: string, toolName: string, reportIndex: number, callId: string): void, editProgressIntervalMs?: number }} options
 * @returns {LocopiEditToolProgressReporter}
 */
export function createLocopiEditToolProgressReporter(options: {
    report(message: string, toolName: string, reportIndex: number, callId: string): void;
    editProgressIntervalMs?: number;
}): LocopiEditToolProgressReporter;
export type EditToolProgressState = {
    name: string;
    text: string;
    reports: number;
    nextProgressChars: number;
    startedAtMs: number;
    nextProgressMs: number;
    target?: string | undefined;
};
export type LocopiEditToolProgressReporter = {
    accept: (part: import("../local-api/openai-compatible.js").LocalChatToolCallProgressPart) => void;
    finish: (toolCall: import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart) => void;
    dispose: () => void;
};
