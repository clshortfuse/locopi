import assert from "node:assert/strict";
import test from "node:test";

import { parseEnvFile } from "../lib/utils/env-file.js";

test("parseEnvFile reads dotenv-style live test values", () => {
  assert.deepEqual(
    parseEnvFile(`
      # local server
      LOCOPI_LIVE_OPENAI_BASE_URL=http://localhost:1234/
      LOCOPI_LIVE_MODEL="local model"
      LOCOPI_LIVE_OPENAI_API_KEY='secret'
      invalid line
    `),
    {
      LOCOPI_LIVE_OPENAI_BASE_URL: "http://localhost:1234/",
      LOCOPI_LIVE_MODEL: "local model",
      LOCOPI_LIVE_OPENAI_API_KEY: "secret"
    }
  );
});
