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
export function decodeSseEvents(stream: ReadableStream<Uint8Array>, options?: {
    onActivity?: () => void;
}): AsyncGenerator<SseEvent>;
/**
 * @template T
 * @param {ReadableStream<Uint8Array>} stream
 * @param {{ onActivity?: () => void }} [options]
 * @returns {AsyncGenerator<T>}
 */
export function decodeSseJsonEvents<T>(stream: ReadableStream<Uint8Array>, options?: {
    onActivity?: () => void;
}): AsyncGenerator<T>;
/**
 * @template T
 * @param {ReadableStream<Uint8Array>} stream
 * @returns {AsyncGenerator<T>}
 */
export function decodeJsonLineStream<T>(stream: ReadableStream<Uint8Array>): AsyncGenerator<T>;
export class LocalStreamParseError extends Error {
    /**
     * @param {string} message
     * @param {{ cause?: Error, eventData?: string }} [options]
     */
    constructor(message: string, options?: {
        cause?: Error;
        eventData?: string;
    });
    eventData: string | undefined;
}
export type SseEvent = {
    event: string | undefined;
    data: string;
};
