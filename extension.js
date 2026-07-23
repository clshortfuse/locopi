import * as vscode from "vscode";

import { LOCOPI_LANGUAGE_MODEL_VENDOR, registerFailClosedLocopiLanguageModelProvider } from "./lib/vscode/fail-closed-language-model-provider.js";

/**
 * @param {vscode.ExtensionContext} context
 */
export async function activate(context) {
  const boundary = registerFailClosedLocopiLanguageModelProvider(context, vscode);
  /** @type {import("./lib/vscode/diagnostics.js").LocopiLogger | undefined} */
  let logger;

  try {
    const { createLocopiLogger, noopLocopiLogger } = await import("./lib/vscode/diagnostics.js");
    logger = noopLocopiLogger;
    boundary.setLogger(logger);
    try {
      logger = createLocopiLogger(vscode);
      boundary.setLogger(logger);
      context.subscriptions.push(logger);
    } catch (error) {
      reportBootstrapFailure(logger, "Locopi diagnostics output could not be initialized; fail-closed provider remains active.", error instanceof Error ? error : String(error));
    }
  } catch (error) {
    reportBootstrapFailure(undefined, "Locopi diagnostics module could not be loaded; fail-closed provider remains active.", error instanceof Error ? error : String(error));
  }

  try {
    const { createLocopiLanguageModelProvider } = await import("./lib/vscode/language-model-provider.js");
    boundary.setDelegate(createLocopiLanguageModelProvider(context, vscode, { logger }));
    if (typeof vscode.lm.selectChatModels === "function") {
      void Promise.resolve(vscode.lm.selectChatModels({ vendor: LOCOPI_LANGUAGE_MODEL_VENDOR })).catch((error) => {
        reportBootstrapFailure(logger, "Locopi language model startup resolution failed; fail-closed provider remains active.", error instanceof Error ? error : String(error));
      });
    }
  } catch (error) {
    reportBootstrapFailure(logger, "Locopi provider implementation could not be loaded; fail-closed provider remains active.", error instanceof Error ? error : String(error));
  }

  try {
    const { activateLocopiOptionalFeaturesWithVscode } = await import("./lib/vscode/activate.js");
    if (logger) {
      activateLocopiOptionalFeaturesWithVscode(context, vscode, { logger });
    }
  } catch (error) {
    reportBootstrapFailure(logger, "Locopi optional features could not be loaded; fail-closed provider remains active.", error instanceof Error ? error : String(error));
  }
}

export function deactivate() {}

/**
 * @param {import("./lib/vscode/diagnostics.js").LocopiLogger | undefined} logger
 * @param {string} message
 * @param {Error | string} error
 */
function reportBootstrapFailure(logger, message, error) {
  if (logger) {
    try {
      logger.error(message, error);
      return;
    } catch {
      // Fall through to the extension host console.
    }
  }
  console.error(message, error);
}
