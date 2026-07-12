import assert from "node:assert/strict";
import test from "node:test";

import { assertOkResponse, joinUrl, localRequestHeaders } from "../lib/local-api/http.js";

test("joinUrl trims base and normalizes path", () => {
  assert.equal(joinUrl("http://localhost:1234/v1/", "/models"), "http://localhost:1234/v1/models");
  assert.equal(joinUrl("http://localhost:11434", "api/tags"), "http://localhost:11434/api/tags");
});

test("localRequestHeaders omits authorization by default", () => {
  assert.deepEqual(localRequestHeaders(), {
    Accept: "application/json",
    "Content-Type": "application/json"
  });
});

test("localRequestHeaders adds bearer token when configured", () => {
  assert.equal(localRequestHeaders({ apiKey: "secret" }).Authorization, "Bearer secret");
});

test("assertOkResponse redacts secrets from endpoint error bodies", async () => {
  const response = new Response('{"Authorization":"Bearer secret-token","apiKey":"other-secret","message":"api_key=third-secret"}', {
    status: 400,
    statusText: "Bad Request"
  });

  await assert.rejects(async () => assertOkResponse(response), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /\[redacted\]/u);
    assert.doesNotMatch(error.message, /secret-token|other-secret|third-secret/u);
    return true;
  });
});
