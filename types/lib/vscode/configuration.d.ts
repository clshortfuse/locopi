/**
 * @typedef {object} LocopiConfiguration
 * @property {LocopiProvider} provider
 * @property {string} model
 * @property {string} baseUrl
 * @property {LocopiInferenceProtocol} inferenceProtocol
 * @property {LocopiOpenAIEndpoint} openaiEndpoint
 * @property {LocopiDiscoverySource[]} endpointDiscovery
 * @property {'none' | 'apiKey'} authMode
 * @property {boolean} autoLoadModels
 * @property {number} maxOutputTokens
 * @property {number} maxInputTokens
 * @property {number | undefined} temperature
 * @property {LocopiReasoningMode} reasoningMode
 * @property {number | undefined} streamIdleTimeoutMs
 * @property {number | undefined} editProgressIntervalMs
 * @property {import("./inline-completions.js").LocopiInlineCompletionConfiguration} inlineCompletions
 * @property {LocopiChatParticipantModelSource} chatParticipantModelSource
 * @property {LocopiCapabilityMode} imageInput
 * @property {LocopiCapabilityMode} toolCalling
 * @property {boolean} toolStrict
 * @property {boolean} lmstudioStatefulChat
 * @property {string[]} lmstudioMcpPlugins
 * @property {LocopiUnslothServerTool[]} unslothServerTools
 * @property {string} unslothSessionId
 * @property {boolean} useModelDefaultCompactionLimit
 * @property {LocopiCompactionFallbackStrategy} compactionFallbackStrategy
 * @property {LocopiDebugLevel} debugLevel
 * @property {string} chatInstructions
 * @property {LocopiChatInstructionsPlacement} chatInstructionsPlacement
 * @property {string} chatRegexFlags
 * @property {LocopiRegexReplacements} chatInstructionsRegexReplacements
 * @property {LocopiRegexReplacements} chatToolDescriptionRegexReplacements
 */
/**
 * @typedef {object} ConfigurationApiLike
 * @property {{ getConfiguration(section?: string): { get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void> } }} workspace
 */
/**
 * @param {ConfigurationApiLike} vscode
 * @returns {LocopiConfiguration}
 */
export function readLocopiConfiguration(vscode: ConfigurationApiLike): LocopiConfiguration;
/** @param {LocopiProvider} provider */
export function defaultProviderBaseUrl(provider: LocopiProvider): "http://localhost:8888/v1" | "http://localhost:1234/";
/**
 * @param {string | undefined} sourceInstructions
 * @param {LocopiConfiguration} configuration
 * @returns {string | undefined}
 */
export function resolveChatInstructions(sourceInstructions: string | undefined, configuration: LocopiConfiguration): string | undefined;
/**
 * @template {{ name: string, description?: string }} T
 * @param {readonly T[]} tools
 * @param {LocopiConfiguration} configuration
 * @returns {readonly T[]}
 */
export function resolveVscodeLanguageModelTools<T extends {
    name: string;
    description?: string;
}>(tools: readonly T[], configuration: LocopiConfiguration): readonly T[];
/**
 * @param {unknown} value
 * @returns {LocopiProvider}
 */
export function normalizeProvider(value: unknown): LocopiProvider;
/**
 * @param {unknown} value
 * @returns {LocopiInferenceProtocol}
 */
export function normalizeInferenceProtocol(value: unknown): LocopiInferenceProtocol;
/**
 * A level parsed from an untrusted per-request value. `auto`, absent and unrecognized values all
 * collapse to `undefined`, meaning send nothing.
 *
 * @param {unknown} value
 * @returns {Exclude<LocopiReasoningEffort, 'auto'> | undefined}
 */
export function reasoningEffortFromValue(value: unknown): Exclude<LocopiReasoningEffort, "auto"> | undefined;
/**
 * @param {unknown} value
 * @returns {LocopiOpenAIEndpoint}
 */
export function normalizeOpenAIEndpoint(value: unknown): LocopiOpenAIEndpoint;
/**
 * @param {LocopiConfiguration} configuration
 */
export function locopiProviderBaseUrl(configuration: LocopiConfiguration): string;
/** @typedef {'openai-compatible' | 'lmstudio-rest' | 'unsloth-studio' | 'ollama'} LocopiProvider */
/** @typedef {'openai-compatible' | 'lmstudio-rest' | 'ollama'} LocopiDiscoverySource */
/** @typedef {'chat-completions' | 'responses'} LocopiOpenAIEndpoint */
/** @typedef {'auto' | 'chat-completions' | 'responses' | 'lmstudio-rest'} LocopiInferenceProtocol */
/** @typedef {'auto' | 'on' | 'off'} LocopiReasoningMode */
/**
 * Endpoints accept different subsets of these levels and reject the rest, so the full set is
 * offered and the endpoint arbitrates.
 *
 * @typedef {'auto' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'} LocopiReasoningEffort
 */
/** @typedef {'python' | 'bash' | 'web_search'} LocopiUnslothServerTool */
/** @typedef {'off' | 'metadata' | 'events' | 'payloads'} LocopiDebugLevel */
/** @typedef {'off' | 'replace' | 'append'} LocopiChatInstructionsPlacement */
/** @typedef {Record<string, string>} LocopiRegexReplacements */
/** @typedef {'auto' | 'on' | 'off'} LocopiCapabilityMode */
/** @typedef {'ninety-percent' | 'full'} LocopiCompactionFallbackStrategy */
/** @typedef {'selected' | 'configured'} LocopiChatParticipantModelSource */
export const LOCOPI_CONFIGURATION_SECTION: "locopi";
export const DEFAULT_EDIT_PROGRESS_INTERVAL_MS: 30000;
export namespace LOCOPI_PROVIDERS {
    let openaiCompatible: "openai-compatible";
    let lmstudioRest: "lmstudio-rest";
    let unslothStudio: "unsloth-studio";
    let ollama: "ollama";
}
export const LOCOPI_DISCOVERY_SOURCES: readonly ["openai-compatible", "lmstudio-rest", "ollama"];
export namespace LOCOPI_OPENAI_ENDPOINTS {
    let chatCompletions: "chat-completions";
    let responses: "responses";
}
export namespace LOCOPI_INFERENCE_PROTOCOLS {
    export let auto: "auto";
    let chatCompletions_1: "chat-completions";
    export { chatCompletions_1 as chatCompletions };
    let responses_1: "responses";
    export { responses_1 as responses };
    let lmstudioRest_1: "lmstudio-rest";
    export { lmstudioRest_1 as lmstudioRest };
}
export namespace LOCOPI_REASONING_MODES {
    let auto_1: "auto";
    export { auto_1 as auto };
    export let on: "on";
    export let off: "off";
}
export namespace LOCOPI_REASONING_EFFORTS {
    let auto_2: "auto";
    export { auto_2 as auto };
    export let none: "none";
    export let minimal: "minimal";
    export let low: "low";
    export let medium: "medium";
    export let high: "high";
    export let xhigh: "xhigh";
}
export namespace LOCOPI_DEBUG_LEVELS {
    let off_1: "off";
    export { off_1 as off };
    export let metadata: "metadata";
    export let events: "events";
    export let payloads: "payloads";
}
export namespace LOCOPI_CHAT_INSTRUCTIONS_PLACEMENTS {
    let off_2: "off";
    export { off_2 as off };
    export let replace: "replace";
    export let append: "append";
}
export namespace LOCOPI_CHAT_INSTRUCTIONS_MODES { }
export const DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS: Readonly<Record<string, string>>;
export const DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS: Readonly<Record<string, string>>;
export namespace LOCOPI_CAPABILITY_MODES {
    let auto_3: "auto";
    export { auto_3 as auto };
    let on_1: "on";
    export { on_1 as on };
    let off_3: "off";
    export { off_3 as off };
}
export namespace LOCOPI_COMPACTION_FALLBACK_STRATEGIES {
    let ninetyPercent: "ninety-percent";
    let full: "full";
}
export namespace LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES {
    let selected: "selected";
    let configured: "configured";
}
export type LocopiConfiguration = {
    provider: LocopiProvider;
    model: string;
    baseUrl: string;
    inferenceProtocol: LocopiInferenceProtocol;
    openaiEndpoint: LocopiOpenAIEndpoint;
    endpointDiscovery: LocopiDiscoverySource[];
    authMode: "none" | "apiKey";
    autoLoadModels: boolean;
    maxOutputTokens: number;
    maxInputTokens: number;
    temperature: number | undefined;
    reasoningMode: LocopiReasoningMode;
    streamIdleTimeoutMs: number | undefined;
    editProgressIntervalMs: number | undefined;
    inlineCompletions: import("./inline-completions.js").LocopiInlineCompletionConfiguration;
    chatParticipantModelSource: LocopiChatParticipantModelSource;
    imageInput: LocopiCapabilityMode;
    toolCalling: LocopiCapabilityMode;
    toolStrict: boolean;
    lmstudioStatefulChat: boolean;
    lmstudioMcpPlugins: string[];
    unslothServerTools: LocopiUnslothServerTool[];
    unslothSessionId: string;
    useModelDefaultCompactionLimit: boolean;
    compactionFallbackStrategy: LocopiCompactionFallbackStrategy;
    debugLevel: LocopiDebugLevel;
    chatInstructions: string;
    chatInstructionsPlacement: LocopiChatInstructionsPlacement;
    chatRegexFlags: string;
    chatInstructionsRegexReplacements: LocopiRegexReplacements;
    chatToolDescriptionRegexReplacements: LocopiRegexReplacements;
};
export type ConfigurationApiLike = {
    workspace: {
        getConfiguration(section?: string): {
            get(key: string, defaultValue?: unknown): unknown;
            update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void>;
        };
    };
};
export type LocopiProvider = "openai-compatible" | "lmstudio-rest" | "unsloth-studio" | "ollama";
export type LocopiDiscoverySource = "openai-compatible" | "lmstudio-rest" | "ollama";
export type LocopiOpenAIEndpoint = "chat-completions" | "responses";
export type LocopiInferenceProtocol = "auto" | "chat-completions" | "responses" | "lmstudio-rest";
export type LocopiReasoningMode = "auto" | "on" | "off";
/**
 * Endpoints accept different subsets of these levels and reject the rest, so the full set is
 * offered and the endpoint arbitrates.
 */
export type LocopiReasoningEffort = "auto" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
export type LocopiUnslothServerTool = "python" | "bash" | "web_search";
export type LocopiDebugLevel = "off" | "metadata" | "events" | "payloads";
export type LocopiChatInstructionsPlacement = "off" | "replace" | "append";
export type LocopiRegexReplacements = Record<string, string>;
export type LocopiCapabilityMode = "auto" | "on" | "off";
export type LocopiCompactionFallbackStrategy = "ninety-percent" | "full";
export type LocopiChatParticipantModelSource = "selected" | "configured";
