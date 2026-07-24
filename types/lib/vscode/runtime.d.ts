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
export function readLocopiRuntime(context: {
    secrets: {
        get(key: string): Thenable<string | undefined> | Promise<string | undefined>;
    };
}, vscode: import("./configuration.js").ConfigurationApiLike): Promise<LocopiRuntime>;
export type LocopiConfiguration = import("./configuration.js").LocopiConfiguration;
export type LocopiRuntime = {
    configuration: LocopiConfiguration;
    apiKey: string | undefined;
};
