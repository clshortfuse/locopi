import { registerLocopiChatParticipant } from "./chat-participant.js";
import { registerLocopiCommands } from "./commands.js";
import { createLocopiLogger } from "./diagnostics.js";
import { registerLocopiInlineCompletionProvider } from "./inline-completions.js";
import { registerLocopiLanguageModelProvider } from "./language-model-provider.js";

/**
 * @param {{ secrets: { get(key: string): Thenable<string | undefined> | Promise<string | undefined> }, subscriptions: { dispose(): void }[] }} context
 * @param {import("./chat-participant.js").VscodeChatApi & import("./commands.js").VscodeCommandApi & import("./language-model-provider.js").VscodeLanguageModelApi & import("./inline-completions.js").VscodeInlineCompletionApi & { window: { createOutputChannel(name: string): { appendLine(value: string): void, show?(): void, dispose(): void } } }} vscode
 */
export function activateWithVscode(context, vscode) {
  const logger = createLocopiLogger(vscode);
  registerLocopiCommands(context, vscode, { logger });
  registerLocopiLanguageModelProvider(context, vscode, { logger });
  registerLocopiChatParticipant(context, vscode, { logger });
  registerLocopiInlineCompletionProvider(context, vscode, { logger });
  context.subscriptions.push(logger);
}
