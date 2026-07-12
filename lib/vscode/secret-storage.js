export const LOCOPI_API_KEY_SECRET_KEY = "locopi.apiKey";

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 */
export async function readLocopiApiKey(context) {
  return context.secrets.get(LOCOPI_API_KEY_SECRET_KEY);
}

/**
 * @param {{ secrets: { store(key: string, value: string): Thenable<void> | Promise<void> } }} context
 * @param {string} apiKey
 */
export async function storeLocopiApiKey(context, apiKey) {
  await context.secrets.store(LOCOPI_API_KEY_SECRET_KEY, apiKey);
}

/**
 * @param {{ secrets: { delete(key: string): Thenable<void> | Promise<void> } }} context
 */
export async function deleteLocopiApiKey(context) {
  await context.secrets.delete(LOCOPI_API_KEY_SECRET_KEY);
}
