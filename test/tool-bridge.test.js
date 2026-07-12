import assert from "node:assert/strict";
import test from "node:test";

import { languageModelQualifiedName, localToolsFromVscodeTools, stripUnsupportedLocalToolSchemaMetadata, withDefaultRunSubagentToolModel, withOptionalNullToolArgumentsRemoved } from "../lib/vscode/tool-bridge.js";

test("normalizes local tool schemas for strict OpenAI-compatible validation", () => {
  const tools = localToolsFromVscodeTools([
    {
      name: "beta",
      description: "Second tool",
      inputSchema: {
        type: "object",
        markdownDescription: "VS Code UI metadata",
        properties: {
          requiredValue: { type: "string", markdownDescription: "hidden" },
          optionalValue: { type: "number", enumDescriptions: ["one"] }
        },
        required: ["requiredValue"]
      }
    },
    {
      name: "alpha",
      description: "First tool",
      inputSchema: { type: "object", properties: {} }
    }
  ], { strict: true });

  assert.equal(tools[0].name, "alpha");
  assert.equal(tools[1].name, "beta");
  assert.equal(tools[1].strict, true);
  assert.deepEqual(tools[1].inputSchema, {
    additionalProperties: false,
    properties: {
      optionalValue: { type: ["number", "null"] },
      requiredValue: { type: "string" }
    },
    required: ["optionalValue", "requiredValue"],
    type: "object"
  });
});

test("normalizes nested local tool schemas for strict validation", () => {
  const tools = localToolsFromVscodeTools([
    {
      name: "nested",
      description: "Nested schema",
      inputSchema: {
        properties: {
          mode: { const: "fast" },
          items: {
            type: "array",
            items: {
              properties: {
                count: { minimum: 0 },
                label: { enum: ["a", "b"] }
              },
              required: ["label"]
            }
          },
          metadata: {
            type: "object",
            additionalProperties: { type: "string", markdownDescription: "hidden" }
          }
        },
        required: ["items"]
      }
    }
  ], { strict: true });

  assert.deepEqual(tools[0].inputSchema, {
    additionalProperties: false,
    properties: {
      items: {
        items: {
          additionalProperties: false,
          properties: {
            count: { type: ["number", "null"] },
            label: { enum: ["a", "b"], type: "string" }
          },
          required: ["count", "label"],
          type: "object"
        },
        type: "array"
      },
      metadata: {
        additionalProperties: false,
        properties: {},
        required: [],
        type: ["object", "null"]
      },
      mode: { enum: ["fast", null], type: ["string", "null"] }
    },
    required: ["items", "metadata", "mode"],
    type: "object"
  });
});

test("localToolsFromVscodeTools puts create_file path before content", () => {
  const tools = localToolsFromVscodeTools([{
    name: "create_file",
    description: "Create a file",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string" },
        filePath: { type: "string" },
        overwrite: { type: "boolean" }
      },
      required: ["content", "filePath"]
    }
  }], { strict: true });

  assert.deepEqual(Object.keys(/** @type {{ properties: object }} */ (tools[0].inputSchema).properties), ["filePath", "content", "overwrite"]);
  assert.deepEqual(/** @type {{ required: string[] }} */ (tools[0].inputSchema).required, ["filePath", "content", "overwrite"]);
});

test("localToolsFromVscodeTools leaves unexpected create_file schemas untouched", () => {
  const tools = localToolsFromVscodeTools([{
    name: "create_file",
    description: "Create a file",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" }
      },
      required: ["path", "content"]
    }
  }], { strict: false });

  assert.deepEqual(Object.keys(/** @type {{ properties: object }} */ (tools[0].inputSchema).properties), ["content", "path"]);
  assert.deepEqual(/** @type {{ required: string[] }} */ (tools[0].inputSchema).required, ["path", "content"]);
});

test("strips unsupported schema metadata in place when inputSchema replacement fails", () => {
  const inputSchema = {
    type: "object",
    markdownDescription: "VS Code UI metadata",
    properties: {
      value: { type: "string", enumDescriptions: ["hidden"] }
    }
  };
  const tool = { name: "locked", description: "Locked schema" };
  Object.defineProperty(tool, "inputSchema", {
    configurable: true,
    enumerable: true,
    value: inputSchema,
    writable: false
  });

  const stripped = stripUnsupportedLocalToolSchemaMetadata([tool]);

  assert.equal(stripped, 4);
  assert.equal("markdownDescription" in inputSchema, false);
  assert.equal("enumDescriptions" in inputSchema.properties.value, false);
});

test("qualifies Locopi model names for VS Code tool inputs", () => {
  assert.equal(languageModelQualifiedName({ id: "local-id", name: "Local Name" }, "locopi"), "Local Name (locopi)");
  assert.equal(languageModelQualifiedName({ id: "local-id" }, "locopi"), "local-id (locopi)");
  assert.equal(languageModelQualifiedName({ id: " " }, "locopi"), undefined);
});

test("pins blank runSubagent models to the active Locopi model", () => {
  const toolCall = withDefaultRunSubagentToolModel({
    type: "toolCall",
    callId: "call-1",
    name: "runSubagent",
    input: { description: "Search", model: "" }
  }, "Local Name (locopi)");

  assert.deepEqual(toolCall.input, { description: "Search", model: "Local Name (locopi)" });
});

test("preserves explicit runSubagent models", () => {
  const original = {
    type: /** @type {const} */ ("toolCall"),
    callId: "call-1",
    name: "runSubagent",
    input: { description: "Search", model: "Remote Model (copilot)" }
  };

  assert.equal(withDefaultRunSubagentToolModel(original, "Local Name (locopi)"), original);
});

test("removes null optional tool arguments before reporting tool calls to VS Code", () => {
  const toolCall = withOptionalNullToolArgumentsRemoved({
    type: "toolCall",
    callId: "call-1",
    name: "edit_file",
    input: { filePath: "a.js", optionalEncoding: null, requiredValue: null }
  }, [
    {
      name: "edit_file",
      description: "Edit a file",
      inputSchema: {
        type: "object",
        properties: {
          filePath: { type: "string" },
          optionalEncoding: { type: "string" },
          requiredValue: { type: ["string", "null"] }
        },
        required: ["filePath", "requiredValue"]
      }
    }
  ]);

  assert.deepEqual(toolCall.input, { filePath: "a.js", requiredValue: null });
});

test("preserves null-like strings for nullable tool arguments", () => {
  const toolCall = withOptionalNullToolArgumentsRemoved({
    type: "toolCall",
    callId: "call-2",
    name: "generate_image",
    input: { prompt: "city street", seed: "None", nested: { optionalValue: "null" }, items: [{ optionalValue: "undefined" }, { optionalValue: "nil" }] }
  }, [
    {
      name: "generate_image",
      description: "Generate an image",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          seed: { anyOf: [{ type: "integer" }, { type: "null" }] },
          nested: {
            type: "object",
            properties: {
              optionalValue: { type: ["string", "null"] }
            },
            required: ["optionalValue"]
          },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                optionalValue: { type: ["string", "null"] }
              },
              required: ["optionalValue"]
            }
          }
        },
        required: ["prompt", "seed"]
      }
    }
  ]);

  assert.deepEqual(toolCall.input, {
    prompt: "city street",
    seed: "None",
    nested: { optionalValue: "null" },
    items: [{ optionalValue: "undefined" }, { optionalValue: "nil" }]
  });
});
