import { registerLocopiChatParticipant } from "./chat-participant.js";
import { registerLocopiCommands } from "./commands.js";
import { registerLocopiInlineCompletionProvider } from "./inline-completions.js";
import { activateLocopiCoreWithVscode } from "./activate-core.js";

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi & { window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} vscode
 */
export function activateWithVscode(context, vscode) {
  const logger = activateLocopiCoreWithVscode(context, vscode);
  activateLocopiOptionalFeaturesWithVscode(context, vscode, { logger });
}

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi} vscode
 * @param {{ logger: import("./diagnostics.js").LocopiLogger }} options
 */
export function activateLocopiOptionalFeaturesWithVscode(context, vscode, options) {
  /** @type {Array<[string, () => void]>} */
  const features = [
    ["commands and status surfaces", () => registerLocopiCommands(context, vscode, options)],
    ["inline completions", () => registerLocopiInlineCompletionProvider(context, vscode, options)],
    ["chat participant", () => registerLocopiChatParticipant(context, vscode, options)]
  ];

  for (const [name, register] of features) {
    try {
      register();
    } catch (error) {
      options.logger.error(`Locopi optional ${name} failed to initialize; language model provider remains active.`, error instanceof Error ? error : String(error));
    }
  }
}
