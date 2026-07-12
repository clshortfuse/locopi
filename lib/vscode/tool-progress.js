const EDIT_PROGRESS_TOOL_NAMES = new Set(["apply_patch", "copilot_applyPatch", "copilot_insertEdit", "insert_edit_into_file", "create_file"]);
const PATCH_TOOL_NAMES = new Set(["apply_patch", "copilot_applyPatch"]);
const STRUCTURED_EDIT_TOOL_NAMES = new Set(["copilot_insertEdit", "insert_edit_into_file"]);
const FILE_CREATION_TOOL_NAMES = new Set(["create_file"]);
const EDIT_TOOL_ARGUMENT_PROGRESS_MAX_CHARS = 64 * 1024;
const TOOL_ARGUMENT_PROGRESS_FIRST_CHARS = 2 * 1024;
const TOOL_ARGUMENT_PROGRESS_INTERVAL_CHARS = 8 * 1024;
const TOOL_ARGUMENT_PROGRESS_TIMER_MS = 500;

/**
 * @typedef {object} EditToolProgressState
 * @property {string} name
 * @property {string} text
 * @property {number} reports
 * @property {number} nextProgressChars
 * @property {number} startedAtMs
 * @property {number} nextProgressMs
 * @property {string | undefined} [target]
 */

/**
 * @typedef {object} LocopiEditToolProgressReporter
 * @property {(part: import("../local-api/openai-compatible.js").LocalChatToolCallProgressPart) => void} accept
 * @property {(toolCall: import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart) => void} finish
 * @property {() => void} dispose
 */

/**
 * @param {{ report(message: string, toolName: string, reportIndex: number, callId: string): void, editProgressIntervalMs?: number }} options
 * @returns {LocopiEditToolProgressReporter}
 */
export function createLocopiEditToolProgressReporter(options) {
  /** @type {Map<string, EditToolProgressState>} */
  const progressByCallId = new Map();
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;

  const report = (/** @type {string} */ callId, /** @type {EditToolProgressState} */ progress, /** @type {string} */ message) => {
    progress.reports += 1;
    options.report(message, progress.name, progress.reports, callId);
  };
  const clearTimer = () => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const ensureTimer = () => {
    if (timer || !options.editProgressIntervalMs) {
      return;
    }

    timer = setInterval(() => {
      const now = Date.now();
      const intervalMs = options.editProgressIntervalMs ?? 0;
      for (const [callId, progress] of progressByCallId) {
        if (now < progress.nextProgressMs) {
          continue;
        }
        progress.nextProgressMs = now + intervalMs;
        report(callId, progress, editToolTimedProgressMessage(progress.name, progress.target, progress.text.length, now - progress.startedAtMs));
      }
    }, TOOL_ARGUMENT_PROGRESS_TIMER_MS);
    timer.unref?.();
  };
  const deleteProgress = (/** @type {string} */ callId) => {
    progressByCallId.delete(callId);
    if (progressByCallId.size === 0) {
      clearTimer();
    }
  };

  return {
    accept(part) {
      if (!isEditProgressTool(part.name)) {
        return;
      }

      const callId = part.callId || `${part.name}:unknown`;
      const startedAtMs = Date.now();
      const nextProgressMs = options.editProgressIntervalMs
        ? startedAtMs + options.editProgressIntervalMs
        : Number.POSITIVE_INFINITY;
      const progress = progressByCallId.get(callId) ?? {
        name: part.name,
        text: "",
        reports: 0,
        nextProgressChars: TOOL_ARGUMENT_PROGRESS_FIRST_CHARS,
        startedAtMs,
        nextProgressMs
      };

      progress.text = appendBoundedToolArgumentText(progress.text, part.argumentsText);
      const target = editToolTargetFromArgumentText(progress.name, progress.text);
      const targetMessage = editToolTargetProgressMessage(progress.name, target);
      if (target && target !== progress.target && targetMessage) {
        progress.target = target;
        report(callId, progress, targetMessage);
      }
      if (progress.text.length >= progress.nextProgressChars) {
        const progressMessage = editToolArgumentProgressMessage(progress.name, progress.target, progress.text.length);
        progress.nextProgressChars += TOOL_ARGUMENT_PROGRESS_INTERVAL_CHARS;
        report(callId, progress, progressMessage);
      }
      progressByCallId.set(callId, progress);
      ensureTimer();
    },
    finish(toolCall) {
      const progress = progressByCallId.get(toolCall.callId);
      if (!progress) {
        return;
      }

      const target = editToolTargetFromToolInput(toolCall.name, toolCall.input);
      const targetMessage = editToolTargetProgressMessage(toolCall.name, target);
      if (target && target !== progress.target && targetMessage) {
        progress.target = target;
        report(toolCall.callId, progress, targetMessage);
      }
      deleteProgress(toolCall.callId);
    },
    dispose() {
      clearTimer();
      progressByCallId.clear();
    }
  };
}

/**
 * @param {string} toolName
 * @returns {boolean}
 */
function isEditProgressTool(toolName) {
  return EDIT_PROGRESS_TOOL_NAMES.has(toolName);
}

/**
 * @param {string} text
 * @param {string} nextText
 * @returns {string}
 */
function appendBoundedToolArgumentText(text, nextText) {
  const next = nextText.startsWith(text) ? nextText : `${text}${nextText}`;
  return next.length > EDIT_TOOL_ARGUMENT_PROGRESS_MAX_CHARS
    ? next.slice(0, EDIT_TOOL_ARGUMENT_PROGRESS_MAX_CHARS)
    : next;
}

/**
 * @param {string} toolName
 * @param {string | undefined} target
 * @returns {string | undefined}
 */
function editToolTargetProgressMessage(toolName, target) {
  if (!target) {
    return;
  }
  return `Preparing ${editToolProgressNoun(toolName)} for ${target}.`;
}

/**
 * @param {string} toolName
 * @param {string | undefined} target
 * @param {number} chars
 * @returns {string}
 */
function editToolArgumentProgressMessage(toolName, target, chars) {
  const targetText = target ? ` for ${target}` : "";
  return `Generating ${editToolProgressNoun(toolName)}${targetText} (${formatStreamedArgumentSize(chars)} streamed).`;
}

/**
 * @param {string} toolName
 * @param {string | undefined} target
 * @param {number} chars
 * @param {number} elapsedMs
 * @returns {string}
 */
function editToolTimedProgressMessage(toolName, target, chars, elapsedMs) {
  const targetText = target ? ` for ${target}` : "";
  const elapsed = formatElapsedTime(elapsedMs);
  if (chars === 0) {
    return `Preparing ${editToolProgressNoun(toolName)}${targetText} (${elapsed} elapsed).`;
  }
  return `Generating ${editToolProgressNoun(toolName)}${targetText} (${formatStreamedArgumentSize(chars)} streamed, ${elapsed} elapsed).`;
}

/** @param {string} toolName */
function editToolProgressNoun(toolName) {
  if (FILE_CREATION_TOOL_NAMES.has(toolName)) {
    return "file creation";
  }
  if (STRUCTURED_EDIT_TOOL_NAMES.has(toolName)) {
    return "edit";
  }
  return "patch";
}

/** @param {number} chars */
function formatStreamedArgumentSize(chars) {
  return chars < 1024 ? `${chars} chars` : `${Math.ceil(chars / 1024)} KB`;
}

/** @param {number} elapsedMs */
function formatElapsedTime(elapsedMs) {
  return `${Math.max(1, Math.round(elapsedMs / 1000))}s`;
}

/**
 * @param {string} toolName
 * @param {string} text
 * @returns {string | undefined}
 */
function editToolTargetFromArgumentText(toolName, text) {
  if (PATCH_TOOL_NAMES.has(toolName)) {
    return patchTargetSummaryFromPatchText(normalizeStreamedJsonStringText(text));
  }
  if (FILE_CREATION_TOOL_NAMES.has(toolName) || STRUCTURED_EDIT_TOOL_NAMES.has(toolName)) {
    return filePathTargetFromArgumentText(text);
  }
}

/**
 * @param {string} toolName
 * @param {Record<string, unknown>} input
 * @returns {string | undefined}
 */
function editToolTargetFromToolInput(toolName, input) {
  if (PATCH_TOOL_NAMES.has(toolName) && typeof input.input === "string") {
    return patchTargetSummaryFromPatchText(input.input);
  }
  if ((FILE_CREATION_TOOL_NAMES.has(toolName) || STRUCTURED_EDIT_TOOL_NAMES.has(toolName)) && typeof input.filePath === "string") {
    return basename(input.filePath);
  }
}

/** @param {string} text */
function filePathTargetFromArgumentText(text) {
  const filePath = jsonStringFieldFromArgumentText(text, "filePath");
  return filePath ? basename(filePath) : undefined;
}

/**
 * @param {string} text
 * @param {string} fieldName
 */
function jsonStringFieldFromArgumentText(text, fieldName) {
  const match = new RegExp(String.raw`"${escapeRegExp(fieldName)}"\s*:\s*"((?:\\.|[^"\\])*)"`, "u").exec(text);
  if (!match?.[1]) {
    return;
  }
  try {
    const value = JSON.parse(`"${match[1]}"`);
    return typeof value === "string" && value.trim() ? value : undefined;
  } catch {
    return;
  }
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replaceAll(/[\\^$.*+?()[\]{}|]/gu, String.raw`\$&`);
}

/** @param {string} text */
function normalizeStreamedJsonStringText(text) {
  return text
    .replaceAll(String.raw`\r\n`, "\n")
    .replaceAll(String.raw`\n`, "\n")
    .replaceAll(String.raw`\r`, "\n");
}

/** @param {string} patch */
function patchTargetSummaryFromPatchText(patch) {
  const fileNames = patchFileBasenames(patch);
  if (fileNames.length === 1) {
    return fileNames[0];
  }
  if (fileNames.length > 1) {
    return `${fileNames.length} files`;
  }
}

/** @param {string} patch */
function patchFileBasenames(patch) {
  const fileNames = new Set();
  const pattern = /(?:^|\n)\*\*\* (?:Add|Update|Delete) File:\s+([^\r\n"]+)(?:\r?\n)/gu;
  for (const match of patch.matchAll(pattern)) {
    const fileName = basename(match[1]?.trim() ?? "");
    if (fileName) {
      fileNames.add(fileName);
    }
  }
  return [...fileNames];
}

/** @param {string} filePath */
function basename(filePath) {
  const parts = filePath.split(/[\\/]/u);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index]) {
      return parts[index];
    }
  }
  return "";
}