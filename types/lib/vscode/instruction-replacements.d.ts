/**
 * Keep only the latest host text in extension-host memory. This intentionally
 * does not persist prompts or tool descriptions to workspace or secret storage.
 *
 * @param {"instructions" | "toolDescriptions"} scope
 * @param {string} original
 * @param {string} rewritten
 * @param {{ entries?: { label: string, original: string, rewritten: string }[] }} [options]
 */
export function recordLocopiInstructionReplacementSnapshot(scope: "instructions" | "toolDescriptions", original: string, rewritten: string, options?: {
    entries?: {
        label: string;
        original: string;
        rewritten: string;
    }[];
}): void;
/**
 * @param {(scope: "instructions" | "toolDescriptions", snapshot: LocopiInstructionReplacementSnapshot) => void} listener
 */
export function onLocopiInstructionReplacementSnapshot(listener: (scope: "instructions" | "toolDescriptions", snapshot: LocopiInstructionReplacementSnapshot) => void): () => boolean;
/**
 * @returns {{ instructions?: LocopiInstructionReplacementSnapshot, toolDescriptions?: LocopiInstructionReplacementSnapshot }}
 */
export function readLocopiInstructionReplacementSnapshots(): {
    instructions?: LocopiInstructionReplacementSnapshot;
    toolDescriptions?: LocopiInstructionReplacementSnapshot;
};
export function clearLocopiInstructionReplacementSnapshots(): void;
export type LocopiInstructionReplacementSnapshot = {
    original: string;
    rewritten: string;
    capturedAt: string;
    truncated: boolean;
    entries?: {
        label: string;
        original: string;
        rewritten: string;
    }[] | undefined;
};
