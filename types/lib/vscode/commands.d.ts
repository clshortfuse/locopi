/**
 * @typedef {object} StatusPanelConfigurationInspectResult
 * @property {string | number | boolean | undefined} [defaultValue]
 * @property {string | number | boolean | undefined} [globalValue]
 * @property {string | number | boolean | undefined} [workspaceValue]
 * @property {string | number | boolean | undefined} [workspaceFolderValue]
 * @property {string | number | boolean | undefined} [globalLanguageValue]
 * @property {string | number | boolean | undefined} [workspaceLanguageValue]
 * @property {string | number | boolean | undefined} [workspaceFolderLanguageValue]
 */
/**
 * @typedef {object} StatusPanelSetting
 * @property {string} key
 * @property {string | number | boolean} value
 * @property {string} source
 * @property {string | number | boolean | undefined} [recommended]
 */
/**
 * @typedef {object} StatusPanelFeatureAuditItem
 * @property {string} title
 * @property {'enabled' | 'limited' | 'disabled' | 'info'} state
 * @property {string} summary
 * @property {string} detail
 * @property {StatusPanelSetting[]} settings
 */
/**
 * @typedef {object} StatusPanelUtilityRouting
 * @property {boolean} available
 * @property {'none' | 'mainAgent' | 'copilot' | 'specific' | 'external'} mode
 * @property {'custom' | 'required'} state
 * @property {string} utilityModel
 * @property {string} utilitySmallModel
 * @property {string} selectedUtilityModel
 * @property {string} selectedUtilitySmallModel
 * @property {string} summary
 */
/**
 * @typedef {object} LocopiStatusSurfaceController
 * @property {() => Promise<void>} refresh
 * @property {boolean} chatStatusItemAvailable
 */
/**
 * @typedef {object} VscodeCommandApi
 * @property {{ registerCommand(command: string, callback: (...args: unknown[]) => unknown): { dispose(): void }, executeCommand(command: string, ...args: unknown[]): Thenable<unknown> }} commands
 * @property {import("./configuration.js").ConfigurationApiLike["workspace"] & { getConfiguration(section?: string): { get(key: string, defaultValue?: unknown): unknown, update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void>, inspect?(key: string): StatusPanelConfigurationInspectResult | undefined } }} workspace
 * @property {typeof import("vscode").MarkdownString} [MarkdownString]
 * @property {typeof import("vscode").StatusBarAlignment} [StatusBarAlignment]
 * @property {typeof import("vscode").ViewColumn} [ViewColumn]
 * @property {unknown} [ChatResponseThinkingProgressPart]
 * @property {unknown} [LanguageModelThinkingPart]
 * @property {string} [version]
 * @property {{ showInformationMessage(message: string, ...items: string[]): Thenable<string | undefined>, showWarningMessage(message: string, ...items: string[]): Thenable<string | undefined>, showErrorMessage(message: string, ...items: string[]): Thenable<string | undefined>, showInputBox(options?: import("vscode").InputBoxOptions): Thenable<string | undefined>, showQuickPick(items: readonly object[], options?: import("vscode").QuickPickOptions): Thenable<* | undefined>, createStatusBarItem?: typeof import("vscode").window.createStatusBarItem, createChatStatusItem?: typeof import("vscode").window.createChatStatusItem, createWebviewPanel?: typeof import("vscode").window.createWebviewPanel }} window
 * @property {{ Global: unknown }} ConfigurationTarget
 */
/**
 * @param {{ subscriptions: { dispose(): void }[] }} context
 * @param {VscodeCommandApi} vscode
 * @param {{ logger?: import("./diagnostics.js").LocopiLogger }} [options]
 */
export function registerLocopiCommands(context: {
    subscriptions: {
        dispose(): void;
    }[];
}, vscode: VscodeCommandApi, options?: {
    logger?: import("./diagnostics.js").LocopiLogger;
}): void;
/**
 * @param {import("./runtime.js").LocopiRuntime} runtime
 * @param {LocopiFeatureDiagnostics} [diagnostics]
 * @param {{ models?: import("../local-api/openai-compatible.js").LocalModelSummary[], utilityRouting?: StatusPanelUtilityRouting, featureAudit?: StatusPanelFeatureAuditItem[], instructionReplacements?: ReturnType<typeof readLocopiInstructionReplacementSnapshots> }} [options]
 */
export function locopiStatusDashboardHtml(runtime: import("./runtime.js").LocopiRuntime, diagnostics?: LocopiFeatureDiagnostics, options?: {
    models?: import("../local-api/openai-compatible.js").LocalModelSummary[];
    utilityRouting?: StatusPanelUtilityRouting;
    featureAudit?: StatusPanelFeatureAuditItem[];
    instructionReplacements?: ReturnType<typeof readLocopiInstructionReplacementSnapshots>;
}): string;
/** @param {VscodeCommandApi} vscode */
export function locopiStatusText(vscode: VscodeCommandApi): string;
export namespace LOCOPI_COMMANDS {
    let manage: "locopi.manage";
    let status: "locopi.status";
    let showDiagnostics: "locopi.showDiagnostics";
    let selectProvider: "locopi.selectProvider";
    let selectModel: "locopi.selectModel";
    let manageLmStudioModels: "locopi.manageLmStudioModels";
    let showInlineCompletionOptions: "locopi.showInlineCompletionOptions";
    let selectInlineCompletionModel: "locopi.selectInlineCompletionModel";
    let toggleInlineCompletions: "locopi.toggleInlineCompletions";
    let setApiKey: "locopi.setApiKey";
    let clearApiKey: "locopi.clearApiKey";
    let refreshModels: "locopi.refreshModels";
}
export type StatusPanelConfigurationInspectResult = {
    defaultValue?: string | number | boolean | undefined;
    globalValue?: string | number | boolean | undefined;
    workspaceValue?: string | number | boolean | undefined;
    workspaceFolderValue?: string | number | boolean | undefined;
    globalLanguageValue?: string | number | boolean | undefined;
    workspaceLanguageValue?: string | number | boolean | undefined;
    workspaceFolderLanguageValue?: string | number | boolean | undefined;
};
export type StatusPanelSetting = {
    key: string;
    value: string | number | boolean;
    source: string;
    recommended?: string | number | boolean | undefined;
};
export type StatusPanelFeatureAuditItem = {
    title: string;
    state: "enabled" | "limited" | "disabled" | "info";
    summary: string;
    detail: string;
    settings: StatusPanelSetting[];
};
export type StatusPanelUtilityRouting = {
    available: boolean;
    mode: "none" | "mainAgent" | "copilot" | "specific" | "external";
    state: "custom" | "required";
    utilityModel: string;
    utilitySmallModel: string;
    selectedUtilityModel: string;
    selectedUtilitySmallModel: string;
    summary: string;
};
export type LocopiStatusSurfaceController = {
    refresh: () => Promise<void>;
    chatStatusItemAvailable: boolean;
};
export type VscodeCommandApi = {
    commands: {
        registerCommand(command: string, callback: (...args: unknown[]) => unknown): {
            dispose(): void;
        };
        executeCommand(command: string, ...args: unknown[]): Thenable<unknown>;
    };
    workspace: import("./configuration.js").ConfigurationApiLike["workspace"] & {
        getConfiguration(section?: string): {
            get(key: string, defaultValue?: unknown): unknown;
            update(key: string, value: unknown, target?: unknown): Thenable<void> | Promise<void>;
            inspect?(key: string): StatusPanelConfigurationInspectResult | undefined;
        };
    };
    MarkdownString?: typeof import("vscode").MarkdownString | undefined;
    StatusBarAlignment?: typeof import("vscode").StatusBarAlignment | undefined;
    ViewColumn?: typeof import("vscode").ViewColumn | undefined;
    ChatResponseThinkingProgressPart?: unknown;
    LanguageModelThinkingPart?: unknown;
    version?: string | undefined;
    window: {
        showInformationMessage(message: string, ...items: string[]): Thenable<string | undefined>;
        showWarningMessage(message: string, ...items: string[]): Thenable<string | undefined>;
        showErrorMessage(message: string, ...items: string[]): Thenable<string | undefined>;
        showInputBox(options?: import("vscode").InputBoxOptions): Thenable<string | undefined>;
        showQuickPick(items: readonly object[], options?: import("vscode").QuickPickOptions): Thenable<any | undefined>;
        createStatusBarItem?: typeof import("vscode").window.createStatusBarItem;
        createChatStatusItem?: typeof import("vscode").window.createChatStatusItem;
        createWebviewPanel?: typeof import("vscode").window.createWebviewPanel;
    };
    ConfigurationTarget: {
        Global: unknown;
    };
};
export type LocopiFeatureState = {
    value: string;
    detail: string;
    tone: "good" | "warning" | "muted";
};
export type LocopiFeatureDiagnostics = {
    apiBaseline: string;
    apiDetail: string;
    modelCatalog: string;
    generationRoute: string;
    metadataRoute: string;
    agentMode: LocopiFeatureState;
    modelCustomization: LocopiFeatureState;
    toolCalling: LocopiFeatureState;
    imageInput: LocopiFeatureState;
    nativeThinking: LocopiFeatureState;
    usage: LocopiFeatureState;
};
import { readLocopiInstructionReplacementSnapshots } from "./instruction-replacements.js";
