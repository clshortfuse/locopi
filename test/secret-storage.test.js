import assert from "node:assert/strict";
import test from "node:test";

import { deleteLocopiApiKey, LOCOPI_API_KEY_SECRET_KEY, readLocopiApiKey, storeLocopiApiKey } from "../lib/vscode/secret-storage.js";

test("uses VS Code SecretStorage for Locopi API keys", async () => {
  /** @type {Array<["get" | "store" | "delete", string, string?]>} */
  const calls = [];
  const context = {
    secrets: {
      /** @param {string} key */
      async get(key) {
        calls.push(["get", key]);
        return "stored-secret";
      },
      /**
       * @param {string} key
       * @param {string} value
       */
      async store(key, value) {
        calls.push(["store", key, value]);
      },
      /** @param {string} key */
      async delete(key) {
        calls.push(["delete", key]);
      }
    }
  };

  assert.equal(await readLocopiApiKey(context), "stored-secret");
  await storeLocopiApiKey(context, "new-secret");
  await deleteLocopiApiKey(context);

  assert.deepEqual(calls, [
    ["get", LOCOPI_API_KEY_SECRET_KEY],
    ["store", LOCOPI_API_KEY_SECRET_KEY, "new-secret"],
    ["delete", LOCOPI_API_KEY_SECRET_KEY]
  ]);
});
