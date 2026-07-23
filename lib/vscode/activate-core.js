import { createLocopiLogger, noopLocopiLogger } from "./diagnostics.js";
import { registerLocopiLanguageModelProvider } from "./language-model-provider.js";

/** @typedef {import("./language-model-provider.js").VscodeLanguageModelApi & { window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} VscodeCoreActivationApi */

/**
 * Register the local-provider boundary before initializing optional host features.
 *
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[], globalState?: { get(key: string): unknown, update(key: string, value: readonly string[]): Thenable<void> | Promise<void> } }} context
 * @param {VscodeCoreActivationApi} vscode
 */
export function activateLocopiCoreWithVscode(context, vscode) {
  let logger = noopLocopiLogger;
  try {
    logger = createLocopiLogger(vscode);
  } catch {
    // Provider registration must not depend on diagnostics UI availability.
  }

  registerLocopiLanguageModelProvider(context, vscode, { logger });
  context.subscriptions.push(logger);
  return logger;
}