import { readLocopiConfiguration } from "./configuration.js";
import { readLocopiApiKey } from "./secret-storage.js";

/** @typedef {import("./configuration.js").LocopiConfiguration} LocopiConfiguration */

/**
 * @typedef {object} LocopiRuntime
 * @property {LocopiConfiguration} configuration
 * @property {string | undefined} apiKey
 */

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> } }} context
 * @param {import("./configuration.js").ConfigurationApiLike} vscode
 * @returns {Promise<LocopiRuntime>}
 */
export async function readLocopiRuntime(context, vscode) {
  const configuration = readLocopiConfiguration(vscode);
  const apiKey = configuration.authMode === "apiKey" ? await readLocopiApiKey(context) : undefined;
  return { configuration, apiKey };
}
