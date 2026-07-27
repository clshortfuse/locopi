import { access, readFile } from "node:fs/promises";

import { LOCOPI_COMMANDS } from "../lib/vscode/commands.js";
import { DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS, DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS, LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES, LOCOPI_DISCOVERY_SOURCES, LOCOPI_PROVIDERS } from "../lib/vscode/configuration.js";
import { LOCOPI_LANGUAGE_MODEL_VENDOR } from "../lib/vscode/language-model-provider.js";

const PACKAGE_PATH = new URL("../package.json", import.meta.url);
const REQUIRED_FILES = [
  "README.md",
  "docs/cocopi-parity.md",
  "docs/lmstudio-setup-guide.md",
  "docs/unsloth-studio-setup-guide.md",
  "data/vscode-instruction-overrides.json",
  "data/vscode-dts/package.json",
  "data/vscode-dts/vscode.d.ts",
  "data/vscode-dts/vscode.proposed.chatProvider-shim.d.ts",
  "data/vscode-dts/vscode.proposed.chatProvider.d.ts",
  "data/vscode-dts/vscode.proposed.chatStatusItem.d.ts",
  "data/vscode-dts/vscode.proposed.languageModelThinkingPart.d.ts",
  "data/index.js",
  "data/Local.js",
  "extension.js",
  "media/icon.png",
  "media/icon.svg",
  "media/locopi.woff",
  "media/promo.png",
  "media/promo.svg",
  "media/status-icons/locopi.svg",
  "tsconfig.types.json",
  "types/extension.d.ts",
  "types/lib/vscode/activate-core.d.ts",
  "types/lib/vscode/commands.d.ts",
  "types/lib/vscode/fail-closed-language-model-provider.d.ts",
  "types/lib/vscode/inline-completions.d.ts",
  "types/lib/vscode/instruction-replacements.d.ts",
  "types/lib/vscode/tool-progress.d.ts",
  "types/lib/local-api/tool-results.d.ts",
  "types/lib/local-api/visible-text.d.ts",
  "lib/local-api/client.js",
  "lib/local-api/tool-results.js",
  "lib/local-api/visible-text.js",
  "lib/vscode/activate-core.js",
  "lib/vscode/activate.js",
  "lib/vscode/chat-participant.js",
  "lib/vscode/commands.js",
  "lib/vscode/configuration.js",
  "lib/vscode/diagnostics.js",
  "lib/vscode/fail-closed-language-model-provider.js",
  "lib/vscode/inline-completions.js",
  "lib/vscode/instruction-replacements.js",
  "lib/vscode/language-model-provider.js",
  "lib/vscode/tool-progress.js",
  "scripts/bump-vscode-engine.js",
  "scripts/check-package-contents.js",
  "scripts/check-release-leaks.js",
  "scripts/check-types.js",
  "scripts/package-vsix.js"
];
const PACKAGE_FILES = [
  ".env.example",
  "README.md",
  "data/*.js",
  "data/vscode-instruction-overrides.json",
  "docs",
  "extension.js",
  "lib",
  "media",
  "types"
];

async function main() {
  const manifest = JSON.parse(await readFile(PACKAGE_PATH, "utf8"));
  await assertRequiredFilesExist();
  checkManifest(manifest);
  console.log("Locopi package manifest check passed.");
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} manifest
 */
function checkManifest(manifest) {
  const contributes = readRecord(manifest.contributes, "contributes");
  const configuration = readRecord(contributes.configuration, "contributes.configuration");
  const properties = readRecord(configuration.properties, "contributes.configuration.properties");

  assertEqual(manifest.name, "locopi", "package name");
  assertEqual(manifest.displayName, "Locopi", "display name");
  assertEqual(manifest.homepage, "https://github.com/clshortfuse/locopi", "package homepage");
  assertEqual(readRecord(manifest.bugs, "bugs").url, "https://github.com/clshortfuse/locopi/issues", "package bugs URL");
  assertEqual(readRecord(manifest.repository, "repository").url, "https://github.com/clshortfuse/locopi.git", "package repository URL");
  assertEqual(manifest.type, "module", "package type");
  assertEqual(manifest.main, "./extension.js", "extension main");
  assertEqual(manifest.types, "./types/extension.d.ts", "extension declaration entry");
  const engines = readRecord(manifest.engines, "engines");
  assertValidVscodeEngineRange(engines.vscode);
  assertPropertyAbsent(engines, "node", "Node engine range");
  assertEqual(manifest.private, true, "private package flag");
  assertEqual(manifest.publisher, "shortfuse", "package publisher");
  assertEqual(manifest.license, "UNLICENSED", "package license");
  assertStringArrayEqual(readArray(manifest.keywords, "keywords"), ["vscode", "chat", "local-models", "ollama", "lm-studio"], "package keywords");
  assertStringArrayEqual(readArray(manifest.activationEvents, "activationEvents"), ["onLanguageModelChat:locopi", "onStartupFinished"], "activation events");
  assertStringArrayEqual(readArray(manifest.enabledApiProposals, "enabledApiProposals"), ["chatStatusItem", "chatProvider", "languageModelThinkingPart"], "enabled API proposals");
  assertStringArrayEqual(readArray(manifest.files, "files"), PACKAGE_FILES, "package files");
  assertEqual(manifest.icon, "media/icon.png", "package icon");
  assertLocopiIconContribution(contributes);
  assertPackageExports(readRecord(manifest.exports, "exports"));
  assertTypesVersions(readRecord(manifest.typesVersions, "typesVersions"));

  assertConfigurationProperty(properties, "locopi.provider", "string", LOCOPI_PROVIDERS.openaiCompatible);
  assertConfigurationProperty(properties, "locopi.model", "string", "local-model");
  assertConfigurationProperty(properties, "locopi.chatParticipantModelSource", "string", LOCOPI_CHAT_PARTICIPANT_MODEL_SOURCES.selected);
  assertConfigurationProperty(properties, "locopi.baseUrl", "string", "");
  assertConfigurationProperty(properties, "locopi.inferenceProtocol", "string", "auto");
  assertConfigurationProperty(properties, "locopi.openaiEndpoint", "string", "chat-completions");
  assertConfigurationProperty(properties, "locopi.endpointDiscovery", "array", [...LOCOPI_DISCOVERY_SOURCES]);
  assertConfigurationProperty(properties, "locopi.authMode", "string", "none");
  assertConfigurationProperty(properties, "locopi.autoLoadModels", "boolean", true);
  assertConfigurationProperty(properties, "locopi.maxOutputTokens", "number", 0);
  assertConfigurationProperty(properties, "locopi.maxInputTokens", "number", 0);
  assertConfigurationProperty(properties, "locopi.temperature", ["number", "null"], null);
  assertConfigurationProperty(properties, "locopi.reasoningMode", "string", "auto");
  assertConfigurationProperty(properties, "locopi.streamIdleTimeoutMs", "number", 120_000);
  assertConfigurationProperty(properties, "locopi.editProgressIntervalMs", "number", 30_000);
  assertConfigurationProperty(properties, "locopi.inlineCompletions.enabled", "boolean", false);
  assertConfigurationProperty(properties, "locopi.inlineCompletions.model", "string", "auto");
  assertConfigurationProperty(properties, "locopi.inlineCompletions.maxPrefixCharacters", "number", 6000);
  assertConfigurationProperty(properties, "locopi.inlineCompletions.maxSuffixCharacters", "number", 2000);
  assertConfigurationProperty(properties, "locopi.inlineCompletions.timeoutMs", "number", 10_000);
  assertConfigurationProperty(properties, "locopi.imageInput", "string", "auto");
  assertConfigurationProperty(properties, "locopi.toolCalling", "string", "auto");
  assertConfigurationProperty(properties, "locopi.toolStrict", "boolean", true);
  assertConfigurationProperty(properties, "locopi.lmstudio.statefulChat", "boolean", true);
  assertConfigurationProperty(properties, "locopi.lmstudio.mcpPlugins", "array", []);
  assertConfigurationProperty(properties, "locopi.unsloth.serverTools", "array", []);
  assertConfigurationProperty(properties, "locopi.unsloth.sessionId", "string", "");
  assertConfigurationProperty(properties, "locopi.useModelDefaultCompactionLimit", "boolean", true);
  assertConfigurationProperty(properties, "locopi.compactionFallbackStrategy", "string", "ninety-percent");
  assertConfigurationProperty(properties, "locopi.debugLevel", "string", "off");
  assertConfigurationProperty(properties, "locopi.chatInstructions", "string", "");
  assertConfigurationProperty(properties, "locopi.chatInstructionsPlacement", "string", "append");
  assertConfigurationProperty(properties, "locopi.chatRegexFlags", "string", "g");
  assertConfigurationRecordProperty(properties, "locopi.chatInstructionsRegexReplacements", DEFAULT_LOCOPI_CHAT_INSTRUCTIONS_REGEX_REPLACEMENTS);
  assertConfigurationRecordProperty(properties, "locopi.chatToolDescriptionRegexReplacements", DEFAULT_LOCOPI_CHAT_TOOL_DESCRIPTION_REGEX_REPLACEMENTS);
  assertPropertyAbsent(properties, "locopi.chatInstructionsMode", "deprecated instruction mode setting");
  assertPropertyAbsent(properties, "locopi.chatInstructionsRegexFlags", "deprecated instruction regex flags setting");
  assertPropertyAbsent(properties, "locopi.chatInstructionsRegexPattern", "deprecated instruction regex pattern setting");
  assertPropertyAbsent(properties, "locopi.chatInstructionsRegexReplacement", "deprecated instruction regex replacement setting");

  const commands = readArray(contributes.commands, "contributes.commands");
  for (const command of Object.values(LOCOPI_COMMANDS)) {
    assertIncludesCommand(commands, command);
  }

  const chatParticipants = readArray(contributes.chatParticipants, "contributes.chatParticipants");
  const chatParticipant = chatParticipants.find((participant) => readRecord(participant, "chat participant").id === "locopi.chat");
  if (!chatParticipant) {
    throw new Error("Missing chat participant locopi.chat.");
  }
  const chatParticipantRecord = readRecord(chatParticipant, "chat participant");
  if (chatParticipantRecord.commands !== undefined && readArray(chatParticipantRecord.commands, "chat participant commands").length > 0) {
    throw new Error("Locopi chat participant should not contribute slash commands.");
  }

  const languageModelProviders = readArray(contributes.languageModelChatProviders, "contributes.languageModelChatProviders");
  const provider = languageModelProviders.find((item) => readRecord(item, "language model provider").vendor === LOCOPI_LANGUAGE_MODEL_VENDOR);
  if (!provider) {
    throw new Error(`Missing language model provider ${LOCOPI_LANGUAGE_MODEL_VENDOR}.`);
  }
  const languageModelProvider = readRecord(provider, "language model provider");
  assertValidLanguageModelProviderKeys(languageModelProvider);
  assertEqual(languageModelProvider.displayName, "Locopi", "language model provider display name");
  assertPropertyAbsent(languageModelProvider, "managementCommand", "deprecated language model provider management command");
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} contributes
 */
function assertLocopiIconContribution(contributes) {
  const iconFonts = readArray(contributes.iconFonts, "contributes.iconFonts");
  const iconFont = iconFonts.find((font) => readRecord(font, "icon font contribution").id === "locopi-font");
  if (!iconFont) {
    throw new Error("Missing Locopi icon font contribution.");
  }

  const iconFontRecord = readRecord(iconFont, "icon font contribution");
  const sources = readArray(iconFontRecord.src, "Locopi icon font sources");
  const woffSource = sources.find((source) => readRecord(source, "Locopi icon font source").path === "media/locopi.woff");
  if (!woffSource) {
    throw new Error("Missing Locopi WOFF icon font source.");
  }
  assertEqual(readRecord(woffSource, "Locopi icon font source").format, "woff", "Locopi icon font format");

  const icons = readRecord(contributes.icons, "contributes.icons");
  const locopiIcon = readRecord(icons["locopi-logo"], "Locopi icon contribution");
  const defaultIcon = readRecord(locopiIcon.default, "Locopi default icon contribution");
  assertEqual(defaultIcon.fontPath, "media/locopi.woff", "Locopi icon font path");
  assertEqual(defaultIcon.fontCharacter, String.raw`\ea01`, "Locopi icon font character");
}

async function assertRequiredFilesExist() {
  await Promise.all(REQUIRED_FILES.map(async (relativePath) => {
    await access(new URL(`../${relativePath}`, import.meta.url));
  }));
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} exportsField
 */
function assertPackageExports(exportsField) {
  assertEqual(readRecord(exportsField["."], "exports root").types, "./types/extension.d.ts", "exports root types");
  assertEqual(readRecord(exportsField["."], "exports root").import, "./extension.js", "exports root import");
  assertEqual(readRecord(exportsField["./data/*.js"], "exports data").types, "./types/data/*.d.ts", "exports data types");
  assertEqual(readRecord(exportsField["./data/*.js"], "exports data").import, "./data/*.js", "exports data import");
  assertEqual(readRecord(exportsField["./lib/*.js"], "exports lib").types, "./types/lib/*.d.ts", "exports lib types");
  assertEqual(readRecord(exportsField["./lib/*.js"], "exports lib").import, "./lib/*.js", "exports lib import");
  assertEqual(readRecord(exportsField["./lib/*/*.js"], "exports nested lib").types, "./types/lib/*/*.d.ts", "exports nested lib types");
  assertEqual(readRecord(exportsField["./lib/*/*.js"], "exports nested lib").import, "./lib/*/*.js", "exports nested lib import");
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} typesVersions
 */
function assertTypesVersions(typesVersions) {
  const wildcard = readRecord(typesVersions["*"], "typesVersions wildcard");
  assertStringArrayEqual(readArray(wildcard["*"], "typesVersions wildcard entries"), ["types/*"], "typesVersions wildcard entries");
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} properties
 * @param {string} key
 * @param {string | string[]} expectedType
 * @param {import("../data/Local.js").LocalJsonValue} expectedDefault
 */
function assertConfigurationProperty(properties, key, expectedType, expectedDefault) {
  const property = readRecord(properties[key], key);
  assertEqual(JSON.stringify(property.type), JSON.stringify(expectedType), `${key} type`);
  assertEqual(JSON.stringify(property.default), JSON.stringify(expectedDefault), `${key} default`);
}

/** @param {import("../data/Local.js").LocalJsonValue} value */
function assertValidVscodeEngineRange(value) {
  if (typeof value !== "string" || !/^\^\d+\.\d+\.\d+$/u.test(value)) {
    throw new Error(`Expected VS Code engine range to use ^major.minor.patch, got ${JSON.stringify(value)}.`);
  }
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} properties
 * @param {string} key
 * @param {Readonly<Record<string, string>>} expectedDefault
 */
function assertConfigurationRecordProperty(properties, key, expectedDefault) {
  const property = readRecord(properties[key], key);
  assertEqual(property.type, "object", `${key} type`);
  assertEqual(JSON.stringify(property.default), JSON.stringify(expectedDefault), `${key} default`);
  assertEqual(readRecord(property.additionalProperties, `${key} additionalProperties`).type, "string", `${key} additional property type`);
}

/**
 * @param {import("../data/Local.js").LocalJsonValue[]} commands
 * @param {string} commandId
 */
function assertIncludesCommand(commands, commandId) {
  if (!commands.some((command) => readRecord(command, "command contribution").command === commandId)) {
    throw new Error(`Missing command contribution ${commandId}.`);
  }
}

/**
 * @param {import("../data/Local.js").LocalJsonValue} value
 * @param {string} label
 * @returns {Record<string, import("../data/Local.js").LocalJsonValue>}
 */
function readRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected ${label} to be an object.`);
  }

  return /** @type {Record<string, import("../data/Local.js").LocalJsonValue>} */ (value);
}

/**
 * @param {import("../data/Local.js").LocalJsonValue} value
 * @param {string} label
 * @returns {import("../data/Local.js").LocalJsonValue[]}
 */
function readArray(value, label) {
  if (!Array.isArray(value)) {
    throw new TypeError(`Expected ${label} to be an array.`);
  }

  return value;
}

/**
 * @param {import("../data/Local.js").LocalJsonValue} actual
 * @param {import("../data/Local.js").LocalJsonValue} expected
 * @param {string} label
 */
function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`Expected ${label} to be ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`);
  }
}

/**
 * @param {import("../data/Local.js").LocalJsonValue[]} actual
 * @param {string[]} expected
 * @param {string} label
 */
function assertStringArrayEqual(actual, expected, label) {
  assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} record
 * @param {string} key
 * @param {string} label
 */
function assertPropertyAbsent(record, key, label) {
  if (Object.hasOwn(record, key)) {
    throw new Error(`Expected ${label} to be absent.`);
  }
}

/**
 * @param {Record<string, import("../data/Local.js").LocalJsonValue>} languageModelProvider
 */
function assertValidLanguageModelProviderKeys(languageModelProvider) {
  const actualKeys = Object.keys(languageModelProvider);
  const allowedKeys = new Set(["vendor", "displayName", "configuration", "when"]);
  for (const key of actualKeys) {
    if (!allowedKeys.has(key)) {
      throw new Error(`Unexpected language model provider contribution key: ${JSON.stringify(key)}.`);
    }
  }

  const requiredKeys = new Set(["vendor", "displayName"]);
  for (const key of requiredKeys) {
    if (!actualKeys.includes(key)) {
      throw new Error(`Missing required language model provider contribution key: ${JSON.stringify(key)}.`);
    }
  }
}

await main();
