export type LocalJsonValue = string | number | boolean | null | object;
export type LocopiProvider = "openai-compatible" | "lmstudio-rest" | "unsloth-studio" | "ollama";
export type LocopiOpenAIEndpoint = "chat-completions" | "responses";
export type LocopiInferenceProtocol = "auto" | "chat-completions" | "responses" | "lmstudio-rest";
export type LocalChatRole = "system" | "user" | "assistant" | "tool";
export type LocalChatMessage = {
    role: LocalChatRole;
    content: string;
};
/**
 * Provider-neutral model summary used by the VS Code model picker.
 */
export type LocalModelSummary = {
    id: string;
    name: string;
    family?: string | undefined;
    detail?: string | undefined;
    contextWindow?: number | undefined;
    vision?: boolean | undefined;
    toolCalling?: boolean | undefined;
    loaded?: boolean | undefined;
    kind?: "llm" | "embedding" | undefined;
    instanceId?: string | undefined;
};
/**
 * OpenAI `GET /v1/models` response subset.
 */
export type OpenAIModelListResponse = {
    data: OpenAIModel[];
};
export type OpenAIModel = {
    id: string;
    object?: string | undefined;
    created?: number | undefined;
    owned_by?: string | undefined;
};
/**
 * Local OpenAI-compatible model metadata accepted by Locopi.
 */
export type OpenAICompatibleModel = {
    id: string;
    object?: string | undefined;
    owned_by?: string | undefined;
    context_length?: number | undefined;
    max_context_length?: number | undefined;
    capabilities?: string[] | undefined;
    input_modalities?: string[] | undefined;
    output_modalities?: string[] | undefined;
};
/**
 * llama.cpp OpenAI-compatible `GET /v1/models` response subset.
 */
export type LlamaCppOpenAIModelListResponse = {
    data: LlamaCppOpenAIModel[];
    models?: LlamaCppOpenAIModelDetails[] | undefined;
};
/**
 * llama.cpp model object returned in the OpenAI-compatible `data` array.
 */
export type LlamaCppOpenAIModel = {
    id: string;
    object?: string | undefined;
    owned_by?: "llamacpp" | undefined;
    meta?: LlamaCppModelMeta | undefined;
};
export type LlamaCppModelMeta = {
    n_ctx?: number | undefined;
    n_ctx_train?: number | undefined;
};
/**
 * llama.cpp-compatible extra model details returned beside `data`.
 */
export type LlamaCppOpenAIModelDetails = {
    model?: string | undefined;
    name?: string | undefined;
    capabilities?: string[] | undefined;
    architecture?: LlamaCppModelArchitecture | undefined;
    details?: {
        family?: string;
        format?: string;
        capabilities?: string[];
    } | undefined;
};
export type LlamaCppModelArchitecture = {
    input_modalities?: string[] | undefined;
    output_modalities?: string[] | undefined;
};
/**
 * llama.cpp `GET /props?autoload=false` response subset.
 */
export type LlamaCppServerProps = {
    default_generation_settings?: {
        n_ctx?: number;
    } | undefined;
    modalities?: {
        vision?: boolean;
        audio?: boolean;
    } | undefined;
    chat_template_caps?: {
        supports_object_arguments?: boolean;
        supports_tool_calls?: boolean;
        supports_tools?: boolean;
    } | undefined;
};
/**
 * OpenAI-compatible chat-completions stream event subset.
 */
export type OpenAIChatCompletionChunk = {
    choices?: {
        delta?: {
            content?: string;
        };
    }[] | undefined;
};
/**
 * OpenAI-compatible Responses stream event subset.
 */
export type OpenAIResponseStreamEvent = {
    type?: string | undefined;
    delta?: string | undefined;
    output_text_delta?: string | undefined;
};
/**
 * LM Studio REST v1 `GET /api/v1/models` response subset.
 */
export type LmStudioRestModelsResponse = {
    models: LmStudioRestModel[];
};
export type LmStudioRestModel = {
    type: "llm" | "embedding";
    key: string;
    display_name: string;
    architecture?: string | null | undefined;
    max_context_length?: number | undefined;
    capabilities?: {
        vision?: boolean;
        trained_for_tool_use?: boolean;
    } | undefined;
    loaded_instances?: {
        id?: string;
        config?: {
            context_length?: number;
        };
    }[] | undefined;
};
/**
 * LM Studio REST v1 streaming event subset.
 */
export type LmStudioRestStreamEvent = {
    type: string;
    content?: string | undefined;
    progress?: number | undefined;
    result?: LmStudioRestChatResponse | undefined;
};
export type LmStudioRestChatResponse = {
    output?: {
        type: string;
        content?: string;
        tool?: string;
        arguments?: object;
        output?: string;
    }[] | undefined;
    stats?: {
        input_tokens?: number;
        total_output_tokens?: number;
        reasoning_output_tokens?: number;
        tokens_per_second?: number;
        time_to_first_token_seconds?: number;
    } | undefined;
    response_id?: string | undefined;
};
/**
 * Ollama `GET /api/tags` response subset.
 */
export type OllamaTagsResponse = {
    models: OllamaModel[];
};
export type OllamaModel = {
    name?: string | undefined;
    model?: string | undefined;
    details?: {
        family?: string;
    } | undefined;
};
/**
 * Ollama `/api/chat` streaming event subset.
 */
export type OllamaChatStreamEvent = {
    message?: {
        role?: string;
        content?: string;
    } | undefined;
    done?: boolean | undefined;
};
