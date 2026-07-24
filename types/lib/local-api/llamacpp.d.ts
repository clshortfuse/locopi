/**
 * @typedef {object} LlamaCppServerProps
 * @property {{ n_ctx?: number }} [default_generation_settings]
 * @property {{ vision?: boolean, audio?: boolean }} [modalities]
 * @property {{ supports_object_arguments?: boolean, supports_tool_calls?: boolean, supports_tools?: boolean }} [chat_template_caps]
 */
/**
 * @param {Record<string, unknown>} response
 * @param {unknown[]} data
 * @param {unknown[]} details
 */
export function isLikelyLlamaCppModelList(response: Record<string, unknown>, data: unknown[], details: unknown[]): boolean;
/** @param {string} baseUrl */
export function llamaCppPropsUrl(baseUrl: string): string;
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
