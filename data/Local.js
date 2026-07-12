// Locopi local endpoint protocol typedefs.

/** @typedef {string | number | boolean | null | object} LocalJsonValue */

/** @typedef {'openai-compatible' | 'lmstudio-rest' | 'unsloth-studio' | 'ollama'} LocopiProvider */
/** @typedef {'chat-completions' | 'responses'} LocopiOpenAIEndpoint */
/** @typedef {'auto' | 'chat-completions' | 'responses' | 'lmstudio-rest'} LocopiInferenceProtocol */
/** @typedef {'system' | 'user' | 'assistant' | 'tool'} LocalChatRole */

/**
 * @typedef {object} LocalChatMessage
 * @property {LocalChatRole} role
 * @property {string} content
 */

/**
 * Provider-neutral model summary used by the VS Code model picker.
 *
 * @typedef {object} LocalModelSummary
 * @property {string} id
 * @property {string} name
 * @property {string | undefined} [family]
 * @property {string | undefined} [detail]
 * @property {number | undefined} [contextWindow]
 * @property {boolean | undefined} [vision]
 * @property {boolean | undefined} [toolCalling]
 * @property {boolean | undefined} [loaded]
 * @property {'llm' | 'embedding' | undefined} [kind]
 * @property {string | undefined} [instanceId]
 */

/**
 * OpenAI `GET /v1/models` response subset.
 *
 * @typedef {object} OpenAIModelListResponse
 * @property {OpenAIModel[]} data
 */

/**
 * @typedef {object} OpenAIModel
 * @property {string} id
 * @property {string} [object]
 * @property {number} [created]
 * @property {string} [owned_by]
 */

/**
 * Local OpenAI-compatible model metadata accepted by Locopi.
 *
 * @typedef {object} OpenAICompatibleModel
 * @property {string} id
 * @property {string} [object]
 * @property {string} [owned_by]
 * @property {number} [context_length]
 * @property {number} [max_context_length]
 * @property {string[]} [capabilities]
 * @property {string[]} [input_modalities]
 * @property {string[]} [output_modalities]
 */

/**
 * llama.cpp OpenAI-compatible `GET /v1/models` response subset.
 *
 * @typedef {object} LlamaCppOpenAIModelListResponse
 * @property {LlamaCppOpenAIModel[]} data
 * @property {LlamaCppOpenAIModelDetails[]} [models]
 */

/**
 * llama.cpp model object returned in the OpenAI-compatible `data` array.
 *
 * @typedef {object} LlamaCppOpenAIModel
 * @property {string} id
 * @property {string} [object]
 * @property {'llamacpp'} [owned_by]
 * @property {LlamaCppModelMeta} [meta]
 */

/**
 * @typedef {object} LlamaCppModelMeta
 * @property {number} [n_ctx]
 * @property {number} [n_ctx_train]
 */

/**
 * llama.cpp-compatible extra model details returned beside `data`.
 *
 * @typedef {object} LlamaCppOpenAIModelDetails
 * @property {string} [model]
 * @property {string} [name]
 * @property {string[]} [capabilities]
 * @property {LlamaCppModelArchitecture} [architecture]
 * @property {{ family?: string, format?: string, capabilities?: string[] }} [details]
 */

/**
 * @typedef {object} LlamaCppModelArchitecture
 * @property {string[]} [input_modalities]
 * @property {string[]} [output_modalities]
 */

/**
 * llama.cpp `GET /props?autoload=false` response subset.
 *
 * @typedef {object} LlamaCppServerProps
 * @property {{ n_ctx?: number }} [default_generation_settings]
 * @property {{ vision?: boolean, audio?: boolean }} [modalities]
 * @property {{ supports_object_arguments?: boolean, supports_tool_calls?: boolean, supports_tools?: boolean }} [chat_template_caps]
 */

/**
 * OpenAI-compatible chat-completions stream event subset.
 *
 * @typedef {object} OpenAIChatCompletionChunk
 * @property {{ delta?: { content?: string } }[]} [choices]
 */

/**
 * OpenAI-compatible Responses stream event subset.
 *
 * @typedef {object} OpenAIResponseStreamEvent
 * @property {string} [type]
 * @property {string} [delta]
 * @property {string} [output_text_delta]
 */

/**
 * LM Studio REST v1 `GET /api/v1/models` response subset.
 *
 * @typedef {object} LmStudioRestModelsResponse
 * @property {LmStudioRestModel[]} models
 */

/**
 * @typedef {object} LmStudioRestModel
 * @property {'llm' | 'embedding'} type
 * @property {string} key
 * @property {string} display_name
 * @property {string | null} [architecture]
 * @property {number} [max_context_length]
 * @property {{ vision?: boolean, trained_for_tool_use?: boolean }} [capabilities]
 * @property {{ id?: string, config?: { context_length?: number } }[]} [loaded_instances]
 */

/**
 * LM Studio REST v1 streaming event subset.
 *
 * @typedef {object} LmStudioRestStreamEvent
 * @property {string} type
 * @property {string} [content]
 * @property {number} [progress]
 * @property {LmStudioRestChatResponse} [result]
 */

/**
 * @typedef {object} LmStudioRestChatResponse
 * @property {{ type: string, content?: string, tool?: string, arguments?: object, output?: string }[]} [output]
 * @property {{ input_tokens?: number, total_output_tokens?: number, reasoning_output_tokens?: number, tokens_per_second?: number, time_to_first_token_seconds?: number }} [stats]
 * @property {string} [response_id]
 */

/**
 * Ollama `GET /api/tags` response subset.
 *
 * @typedef {object} OllamaTagsResponse
 * @property {OllamaModel[]} models
 */

/**
 * @typedef {object} OllamaModel
 * @property {string} [name]
 * @property {string} [model]
 * @property {{ family?: string }} [details]
 */

/**
 * Ollama `/api/chat` streaming event subset.
 *
 * @typedef {object} OllamaChatStreamEvent
 * @property {{ role?: string, content?: string }} [message]
 * @property {boolean} [done]
 */

export {};
