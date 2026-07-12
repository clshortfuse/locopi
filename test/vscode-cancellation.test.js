import assert from "node:assert/strict";
import test from "node:test";

import { VSCODE_CANCELLATION_MESSAGE, abortIfCancellationRequested, abortSignalFromCancellationToken, vscodeCancellationSourceLabel } from "../lib/vscode/cancellation.js";

function createCancellationToken(requested = false) {
  /** @type {(() => void)[]} */
  const listeners = [];
  /** @param {() => void} listener */
  function onCancellationRequested(listener) {
    listeners.push(listener);
    return {
      dispose() {
        const index = listeners.indexOf(listener);
        if (index !== -1) {
          listeners.splice(index, 1);
        }
      }
    };
  }

  return {
    get isCancellationRequested() {
      return requested;
    },
    onCancellationRequested,
    cancel() {
      requested = true;
      for (const listener of listeners) {
        listener();
      }
    },
    requestWithoutEvent() {
      requested = true;
    }
  };
}

test("aborts immediately when VS Code cancellation is already requested", () => {
  const token = createCancellationToken(true);
  const registration = abortSignalFromCancellationToken(token);

  assert.equal(registration.signal.aborted, true);
  assert.equal(registration.cancellationSource, "initial");
  assert.equal(registration.signal.reason?.message, VSCODE_CANCELLATION_MESSAGE);
  assert.equal(vscodeCancellationSourceLabel(registration.cancellationSource), "already requested");
});

test("tracks VS Code cancellation events", () => {
  const token = createCancellationToken(false);
  const registration = abortSignalFromCancellationToken(token);

  token.cancel();

  assert.equal(registration.signal.aborted, true);
  assert.equal(registration.cancellationSource, "event");
  assert.equal(registration.signal.reason?.message, VSCODE_CANCELLATION_MESSAGE);
  assert.equal(vscodeCancellationSourceLabel(registration.cancellationSource), "event received");
});

test("polls for VS Code cancellation when the event is missed", () => {
  const token = createCancellationToken(false);
  const registration = abortSignalFromCancellationToken(token);

  token.requestWithoutEvent();

  assert.equal(abortIfCancellationRequested(registration, token), true);
  assert.equal(registration.signal.aborted, true);
  assert.equal(registration.cancellationSource, "poll");
  assert.equal(registration.signal.reason?.message, VSCODE_CANCELLATION_MESSAGE);
  assert.equal(vscodeCancellationSourceLabel(registration.cancellationSource), "token flag observed");
});
