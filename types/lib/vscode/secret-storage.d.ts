/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 */
export function readLocopiApiKey(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
}): Promise<string | undefined>;
/**
 * @param {{ secrets: { store(key: string, value: string): Thenable<void> | Promise<void> } }} context
 * @param {string} apiKey
 */
export function storeLocopiApiKey(context: {
    secrets: {
        store(key: string, value: string): Thenable<void> | Promise<void>;
    };
}, apiKey: string): Promise<void>;
/**
 * @param {{ secrets: { delete(key: string): Thenable<void> | Promise<void> } }} context
 */
export function deleteLocopiApiKey(context: {
    secrets: {
        delete(key: string): Thenable<void> | Promise<void>;
    };
}): Promise<void>;
export const LOCOPI_API_KEY_SECRET_KEY: "locopi.apiKey";
