export class LocalStreamParseError extends Error {
  /**
   * @param {string} message
   * @param {{ cause?: Error, eventData?: string }} [options]
   */
  constructor(message, options = {}) {
    super(message, { cause: options.cause });
    this.name = "LocalStreamParseError";
    this.eventData = options.eventData;
  }
}

/**
 * @typedef {object} SseEvent
 * @property {string | undefined} event
 * @property {string} data
 */

/**
 * @param {ReadableStream<Uint8Array>} stream
 * @param {{ onActivity?: () => void }} [options]
 * @returns {AsyncGenerator<SseEvent>}
 */
export async function* decodeSseEvents(stream, options = {}) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  /** @type {string | undefined} */
  let eventName;
  let dataLines = /** @type {string[]} */ ([]);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      options.onActivity?.();
      buffer += decoder.decode(value, { stream: true });
      const lines = takeLines(buffer);
      buffer = lines.remainder;
      for (const line of lines.lines) {
        const event = processSseLine(line);
        if (event) {
          yield event;
        }
      }
    }

    buffer += decoder.decode();
    if (buffer) {
      const lines = takeLines(`${buffer}\n`);
      for (const line of lines.lines) {
        const event = processSseLine(line);
        if (event) {
          yield event;
        }
      }
    }

    const event = dispatchSseEvent();
    if (event) {
      yield event;
    }
  } finally {
    reader.releaseLock();
  }

  /**
   * @param {string} line
   * @returns {SseEvent | undefined}
   */
  function processSseLine(line) {
    if (!line) {
      return dispatchSseEvent();
    }

    if (line.startsWith(":")) {
      return;
    }

    const colonIndex = line.indexOf(":");
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    const value = colonIndex === -1 ? "" : line.slice(colonIndex + (line.codePointAt(colonIndex + 1) === 0x20 ? 2 : 1));

    if (field === "event") {
      eventName = value;
      return;
    }

    if (field === "data") {
      dataLines.push(value);
    }
  }

  /** @returns {SseEvent | undefined} */
  function dispatchSseEvent() {
    if (dataLines.length === 0) {
      eventName = undefined;
      return;
    }

    const event = { event: eventName, data: dataLines.join("\n") };
    eventName = undefined;
    dataLines = [];
    return event;
  }
}

/**
 * @template T
 * @param {ReadableStream<Uint8Array>} stream
 * @param {{ onActivity?: () => void }} [options]
 * @returns {AsyncGenerator<T>}
 */
export async function* decodeSseJsonEvents(stream, options = {}) {
  for await (const event of decodeSseEvents(stream, options)) {
    if (event.data === "[DONE]") {
      continue;
    }

    try {
      const value = JSON.parse(event.data);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypeError("SSE event JSON must be an object.");
      }
      if (event.event && !("type" in value)) {
        value.type = event.event;
      }
      yield /** @type {T} */ (value);
    } catch (error) {
      throw new LocalStreamParseError("SSE event contained invalid JSON.", {
        cause: error instanceof Error ? error : undefined,
        eventData: event.data
      });
    }
  }
}

/**
 * @template T
 * @param {ReadableStream<Uint8Array>} stream
 * @returns {AsyncGenerator<T>}
 */
export async function* decodeJsonLineStream(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = takeLines(buffer);
      buffer = lines.remainder;
      for (const line of lines.lines) {
        const trimmed = line.trim();
        if (trimmed) {
          yield parseJsonLine(trimmed);
        }
      }
    }

    buffer += decoder.decode();
    const trimmed = buffer.trim();
    if (trimmed) {
      yield parseJsonLine(trimmed);
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * @template T
 * @param {string} line
 * @returns {T}
 */
function parseJsonLine(line) {
  try {
    return /** @type {T} */ (JSON.parse(line));
  } catch (error) {
    throw new LocalStreamParseError("JSON line stream contained invalid JSON.", {
      cause: error instanceof Error ? error : undefined,
      eventData: line
    });
  }
}

/**
 * @param {string} text
 */
function takeLines(text) {
  /** @type {string[]} */
  const lines = [];
  let lineStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index);
    if (code !== 0x0A && code !== 0x0D) {
      continue;
    }

    lines.push(text.slice(lineStart, index));
    if (code === 0x0D && text.codePointAt(index + 1) === 0x0A) {
      index += 1;
    }
    lineStart = index + 1;
  }

  return {
    lines,
    remainder: text.slice(lineStart)
  };
}
