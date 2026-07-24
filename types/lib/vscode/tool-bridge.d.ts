/** @typedef {'string' | 'number' | 'boolean' | 'integer' | 'object' | 'array' | 'null'} LocalJsonSchemaPrimitiveType */
/**
 * JSON Schema subset accepted by local OpenAI-compatible tool bridges.
 *
 * @typedef {object} LocalToolParametersSchema
 * @property {LocalJsonSchemaPrimitiveType | LocalJsonSchemaPrimitiveType[]} [type]
 * @property {string} [description]
 * @property {unknown[]} [enum]
 * @property {LocalToolParametersSchema} [items]
 * @property {Record<string, LocalToolParametersSchema>} [properties]
 * @property {string[]} [required]
 * @property {boolean | LocalToolParametersSchema} [additionalProperties]
 * @property {LocalToolParametersSchema[]} [anyOf]
 */
/**
 * @typedef {object} LocalToolBridgeOptions
 * @property {boolean} [strict]
 */
/**
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @param {LocalToolBridgeOptions} [options]
 * @returns {import("../local-api/openai-compatible.js").LocalChatTool[]}
 */
export function localToolsFromVscodeTools(tools: readonly import("vscode").LanguageModelChatTool[] | undefined, options?: LocalToolBridgeOptions): import("../local-api/openai-compatible.js").LocalChatTool[];
/**
 * Removes VS Code UI metadata that local OpenAI-compatible strict JSON Schema
 * validators can reject while preserving validation keywords.
 *
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @returns {number}
 */
export function stripUnsupportedLocalToolSchemaMetadata(tools: readonly import("vscode").LanguageModelChatTool[] | undefined): number;
/**
 * @param {{ id?: string, name?: string } | undefined} model
 * @param {string} vendor
 * @returns {string | undefined}
 */
export function languageModelQualifiedName(model: {
    id?: string;
    name?: string;
} | undefined, vendor: string): string | undefined;
/**
 * VS Code's runSubagent tool can fall back to Copilot when the inherited model
 * is blank. Pin blank/omitted explicit subagent model input to Locopi's active
 * model so subagents stay on the local-provider path when possible.
 *
 * @param {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart} toolCall
 * @param {string | undefined} defaultModel
 * @returns {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart}
 */
export function withDefaultRunSubagentToolModel(toolCall: import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart, defaultModel: string | undefined): import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart;
/**
 * Repairs strict-mode tool arguments before handing inputs back to VS Code's
 * original tool schema. This removes optional JSON `null` values introduced by
 * the strict local schema bridge without rewriting model-provided strings.
 *
 * @param {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart} toolCall
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @returns {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart}
 */
export function withOptionalNullToolArgumentsRemoved(toolCall: import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart, tools: readonly import("vscode").LanguageModelChatTool[] | undefined): import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart;
export type LocalJsonSchemaPrimitiveType = "string" | "number" | "boolean" | "integer" | "object" | "array" | "null";
/**
 * JSON Schema subset accepted by local OpenAI-compatible tool bridges.
 */
export type LocalToolParametersSchema = {
    type?: LocalJsonSchemaPrimitiveType | LocalJsonSchemaPrimitiveType[] | undefined;
    description?: string | undefined;
    enum?: unknown[] | undefined;
    items?: LocalToolParametersSchema | undefined;
    properties?: Record<string, LocalToolParametersSchema> | undefined;
    required?: string[] | undefined;
    additionalProperties?: boolean | LocalToolParametersSchema | undefined;
    anyOf?: LocalToolParametersSchema[] | undefined;
};
export type LocalToolBridgeOptions = {
    strict?: boolean | undefined;
};
