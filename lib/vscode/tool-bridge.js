const UNSUPPORTED_VSCODE_TOOL_SCHEMA_METADATA_KEYS = new Set([
  "deprecationMessage",
  "editPresentation",
  "enumDescriptions",
  "enumItemLabels",
  "markdownDescription",
  "markdownEnumDescriptions",
  "order",
  "scope",
  "tags"
]);

const LOCAL_TOOL_SCHEMA_TYPES = new Set(["string", "number", "boolean", "integer", "object", "array", "null"]);
const RUN_SUBAGENT_TOOL_NAME = "runSubagent";
const TOOL_PREFERRED_PROPERTY_ORDERS = /** @type {Readonly<Record<string, readonly string[]>>} */ (Object.freeze({
  create_file: Object.freeze(["filePath", "content"])
}));

/** @typedef {'string' | 'number' | 'boolean' | 'integer' | 'object' | 'array' | 'null'} LocalJsonSchemaPrimitiveType */

/**
 * JSON Schema subset accepted by local OpenAI-compatible tool bridges.
 *
 * @typedef {object} LocalToolParametersSchema
 * @property {LocalJsonSchemaPrimitiveType | LocalJsonSchemaPrimitiveType[]} [type]
 * @property {string} [description]
 * @property {unknown[]} [enum]
 * @property {LocalToolParametersSchema} [items]
 * @property {Record<string, LocalToolParametersSchema>} [properties]
 * @property {string[]} [required]
 * @property {boolean | LocalToolParametersSchema} [additionalProperties]
 * @property {LocalToolParametersSchema[]} [anyOf]
 */

/**
 * @typedef {object} LocalToolBridgeOptions
 * @property {boolean} [strict]
 */

/**
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @param {LocalToolBridgeOptions} [options]
 * @returns {import("../local-api/openai-compatible.js").LocalChatTool[]}
 */
export function localToolsFromVscodeTools(tools, options = {}) {
  return [...(tools ?? [])]
    .map((tool, index) => ({ tool, index }))
    // eslint-disable-next-line unicorn/no-array-sort -- Locopi targets ES2022 while preserving stable sorted tool schemas.
    .sort((left, right) => left.tool.name.localeCompare(right.tool.name) || left.index - right.index)
    .map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: localToolParametersForVscodeTool(tool, options),
      ...(typeof options.strict === "boolean" ? { strict: options.strict } : {})
    }));
}

/**
 * Removes VS Code UI metadata that local OpenAI-compatible strict JSON Schema
 * validators can reject while preserving validation keywords.
 *
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @returns {number}
 */
export function stripUnsupportedLocalToolSchemaMetadata(tools) {
  let stripped = 0;
  for (const tool of tools ?? []) {
    const result = toolSchemaWithoutUnsupportedMetadata(tool.inputSchema);
    stripped += result.stripped;
    if (result.stripped > 0 && !Reflect.set(tool, "inputSchema", result.value)) {
      stripped += stripUnsupportedSchemaMetadata(tool.inputSchema);
    }
  }
  return stripped;
}

/**
 * @param {{ id?: string, name?: string } | undefined} model
 * @param {string} vendor
 * @returns {string | undefined}
 */
export function languageModelQualifiedName(model, vendor) {
  const name = cleanString(model?.name) ?? cleanString(model?.id);
  const cleanVendor = cleanString(vendor);
  return name && cleanVendor ? `${name} (${cleanVendor})` : undefined;
}

/**
 * VS Code's runSubagent tool can fall back to Copilot when the inherited model
 * is blank. Pin blank/omitted explicit subagent model input to Locopi's active
 * model so subagents stay on the local-provider path when possible.
 *
 * @param {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart} toolCall
 * @param {string | undefined} defaultModel
 * @returns {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart}
 */
export function withDefaultRunSubagentToolModel(toolCall, defaultModel) {
  if (toolCall.name !== RUN_SUBAGENT_TOOL_NAME || !defaultModel) {
    return toolCall;
  }

  const input = toolCall.input && typeof toolCall.input === "object" && !Array.isArray(toolCall.input)
    ? toolCall.input
    : {};
  const currentModel = input.model;
  if (typeof currentModel === "string" && currentModel.trim()) {
    return toolCall;
  }

  return {
    ...toolCall,
    input: {
      ...input,
      model: defaultModel
    }
  };
}

/**
 * Repairs strict-mode tool arguments before handing inputs back to VS Code's
 * original tool schema. This removes optional JSON `null` values introduced by
 * the strict local schema bridge without rewriting model-provided strings.
 *
 * @param {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart} toolCall
 * @param {readonly import("vscode").LanguageModelChatTool[] | undefined} tools
 * @returns {import("../local-api/openai-compatible.js").LocalChatToolCallResponsePart}
 */
export function withOptionalNullToolArgumentsRemoved(toolCall, tools) {
  const tool = [...(tools ?? [])].find((candidate) => candidate.name === toolCall.name);
  if (!tool?.inputSchema) {
    return toolCall;
  }

  const input = repairToolInputForSchema(toolCall.input, tool.inputSchema);
  return input === toolCall.input ? toolCall : { ...toolCall, input };
}

/**
 * @param {{ name: string, inputSchema?: object }} tool
 * @param {LocalToolBridgeOptions} options
 * @returns {object}
 */
function localToolParametersForVscodeTool(tool, options) {
  return withPreferredToolPropertyOrder(tool.name, localToolParametersFromInputSchema(tool.inputSchema, options));
}

/**
 * @param {string} toolName
 * @param {object} parameters
 * @returns {object}
 */
function withPreferredToolPropertyOrder(toolName, parameters) {
  const preferredOrder = TOOL_PREFERRED_PROPERTY_ORDERS[toolName];
  const parameterRecord = /** @type {Record<string, unknown>} */ (parameters);
  const properties = parameterRecord.properties;
  if (!preferredOrder || !isPlainRecord(properties) || !preferredOrder.every((key) => Object.hasOwn(properties, key))) {
    return parameters;
  }

  const required = preferredToolRequiredStrings(parameterRecord.required, preferredOrder);
  if (required === null) {
    return parameters;
  }

  return {
    ...parameterRecord,
    properties: orderedRecord(properties, preferredOrder),
    ...(required ? { required: orderedStrings(required, preferredOrder) } : {})
  };
}

/**
 * @param {unknown} required
 * @param {readonly string[]} preferredOrder
 * @returns {string[] | undefined | null}
 */
function preferredToolRequiredStrings(required, preferredOrder) {
  if (required === undefined) {
    return;
  }

  if (!Array.isArray(required)) {
    return null;
  }

  const requiredStrings = required.filter((item) => typeof item === "string");
  if (requiredStrings.length !== required.length || !preferredOrder.every((key) => requiredStrings.includes(key))) {
    return null;
  }

  return requiredStrings;
}

/**
 * @param {Record<string, unknown>} value
 * @param {readonly string[]} preferredOrder
 * @returns {Record<string, unknown>}
 */
function orderedRecord(value, preferredOrder) {
  /** @type {Record<string, unknown>} */
  const ordered = {};
  for (const key of preferredOrder) {
    if (Object.hasOwn(value, key)) {
      ordered[key] = value[key];
    }
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(ordered, key)) {
      ordered[key] = value[key];
    }
  }
  return ordered;
}

/**
 * @param {string[]} value
 * @param {readonly string[]} preferredOrder
 * @returns {string[]}
 */
function orderedStrings(value, preferredOrder) {
  const remaining = new Set(value);
  const ordered = preferredOrder.filter((key) => {
    if (!remaining.has(key)) {
      return false;
    }
    remaining.delete(key);
    return true;
  });
  return [...ordered, ...value.filter((key) => remaining.has(key))];
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * @param {unknown} schema
 * @param {LocalToolBridgeOptions} options
 * @returns {object}
 */
function localToolParametersFromInputSchema(schema, options) {
  const cleaned = toolSchemaWithoutUnsupportedMetadata(schema).value;
  const normalized = cleaned && typeof cleaned === "object" && !Array.isArray(cleaned)
    ? normalizeLocalToolParametersSchema(cleaned)
    : localToolObjectSchemaFallback();
  return /** @type {object} */ (stableSchemaValue(options.strict ? strictLocalToolParametersSchema(normalized) : normalized));
}

/** @returns {LocalToolParametersSchema} */
function localToolObjectSchemaFallback() {
  return {
    type: "object",
    properties: {},
    additionalProperties: false
  };
}

/**
 * @param {object} inputSchema
 * @returns {LocalToolParametersSchema}
 */
function normalizeLocalToolParametersSchema(inputSchema) {
  const normalized = normalizeLocalJsonSchema(inputSchema);
  if (!schemaHasType(normalized, "object")) {
    normalized.type = "object";
  }
  normalized.properties ??= {};
  return normalized;
}

/**
 * @param {LocalToolParametersSchema} schema
 * @returns {LocalToolParametersSchema}
 */
function strictLocalToolParametersSchema(schema) {
  /** @type {LocalToolParametersSchema} */
  const strict = { ...schema };

  if (schema.items) {
    strict.items = strictLocalToolParametersSchema(schema.items);
  }

  if (schema.anyOf) {
    strict.anyOf = schema.anyOf.map((item) => strictLocalToolParametersSchema(item));
  }

  if (schemaHasType(schema, "object")) {
    const required = new Set(schema.required);
    /** @type {Record<string, LocalToolParametersSchema>} */
    const properties = {};
    // eslint-disable-next-line unicorn/no-array-sort -- Locopi targets ES2022 while preserving deterministic schema output.
    for (const key of Object.keys(schema.properties ?? {}).sort((left, right) => left.localeCompare(right))) {
      const property = strictLocalToolParametersSchema(/** @type {Record<string, LocalToolParametersSchema>} */ (schema.properties)[key]);
      properties[key] = required.has(key) ? property : nullableSchema(property);
    }
    strict.properties = properties;
    strict.required = Object.keys(properties);
    strict.additionalProperties = false;
  }

  return strict;
}

/** @param {LocalToolParametersSchema} schema */
function nullableSchema(schema) {
  if (schemaAllowsNull(schema)) {
    return schema;
  }

  /** @type {LocalToolParametersSchema} */
  const nullable = { ...schema };
  if (schema.type) {
    nullable.type = Array.isArray(schema.type) ? [...schema.type, "null"] : [schema.type, "null"];
  } else if (schema.anyOf) {
    nullable.anyOf = [...schema.anyOf, { type: "null" }];
  } else {
    nullable.type = ["string", "null"];
  }
  if (schema.enum && !schema.enum.includes(null)) {
    nullable.enum = [...schema.enum, null];
  }
  return nullable;
}

/**
 * @param {LocalToolParametersSchema} schema
 * @returns {boolean}
 */
function schemaAllowsNull(schema) {
  return schemaHasType(schema, "null")
    || Boolean(schema.anyOf?.some((item) => schemaAllowsNull(item)))
    || Boolean(schema.enum?.includes(null));
}

/**
 * @param {unknown} input
 * @returns {LocalToolParametersSchema}
 */
function normalizeLocalJsonSchema(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { type: "string" };
  }

  const raw = /** @type {Record<string, unknown>} */ (input);
  /** @type {LocalToolParametersSchema} */
  const schema = {};

  const description = stringProperty(raw, "description");
  if (description !== undefined) {
    schema.description = description;
  }

  const anyOf = schemaArrayProperty(raw, "anyOf");
  if (anyOf) {
    schema.anyOf = anyOf.map((item) => normalizeLocalJsonSchema(item));
  }

  const schemaTypes = normalizedSchemaTypes(raw.type);
  if (schemaTypes.length > 0) {
    schema.type = schemaTypes.length === 1 ? schemaTypes[0] : schemaTypes;
  } else if (!schema.anyOf) {
    schema.type = inferLocalJsonSchemaType(raw);
  }

  const enumValues = arrayProperty(raw, "enum");
  if (enumValues) {
    schema.enum = enumValues.map((item) => stableSchemaValue(item));
  } else if (Object.hasOwn(raw, "const")) {
    schema.enum = [stableSchemaValue(raw.const)];
  }

  if (schemaHasType(schema, "object")) {
    schema.properties = normalizeLocalJsonSchemaProperties(raw.properties);
    const required = stringArrayProperty(raw, "required");
    if (required) {
      schema.required = required;
    }
    const additionalProperties = normalizeLocalJsonSchemaAdditionalProperties(raw.additionalProperties);
    if (additionalProperties !== undefined) {
      schema.additionalProperties = additionalProperties;
    }
  }

  if (schemaHasType(schema, "array")) {
    schema.items = normalizeLocalJsonSchema(raw.items);
  }

  return schema;
}

/**
 * @param {unknown} value
 * @returns {LocalJsonSchemaPrimitiveType[]}
 */
function normalizedSchemaTypes(value) {
  if (typeof value === "string" && LOCAL_TOOL_SCHEMA_TYPES.has(value)) {
    return [/** @type {LocalJsonSchemaPrimitiveType} */ (value)];
  }

  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string" && LOCAL_TOOL_SCHEMA_TYPES.has(item));
  }

  return [];
}

/**
 * @param {Record<string, unknown>} raw
 * @returns {LocalJsonSchemaPrimitiveType}
 */
function inferLocalJsonSchemaType(raw) {
  if (Object.hasOwn(raw, "properties") || Object.hasOwn(raw, "required") || Object.hasOwn(raw, "additionalProperties")) {
    return "object";
  }
  if (Object.hasOwn(raw, "items") || Object.hasOwn(raw, "prefixItems")) {
    return "array";
  }
  if (Object.hasOwn(raw, "enum") || Object.hasOwn(raw, "const") || Object.hasOwn(raw, "format")) {
    return "string";
  }
  if (Object.hasOwn(raw, "minimum") || Object.hasOwn(raw, "maximum") || Object.hasOwn(raw, "exclusiveMinimum") || Object.hasOwn(raw, "exclusiveMaximum") || Object.hasOwn(raw, "multipleOf")) {
    return "number";
  }
  return "string";
}

/**
 * @param {unknown} value
 * @returns {Record<string, LocalToolParametersSchema>}
 */
function normalizeLocalJsonSchemaProperties(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  /** @type {Record<string, LocalToolParametersSchema>} */
  const properties = {};
  // eslint-disable-next-line unicorn/no-array-sort -- Locopi targets ES2022 while preserving deterministic schema output.
  for (const key of Object.keys(value).sort((left, right) => left.localeCompare(right))) {
    properties[key] = normalizeLocalJsonSchema(Reflect.get(value, key));
  }
  return properties;
}

/**
 * @param {unknown} value
 * @returns {boolean | LocalToolParametersSchema | undefined}
 */
function normalizeLocalJsonSchemaAdditionalProperties(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return normalizeLocalJsonSchema(value);
  }
}

/**
 * @param {LocalToolParametersSchema} schema
 * @param {LocalJsonSchemaPrimitiveType} type
 */
function schemaHasType(schema, type) {
  return schema.type === type || (Array.isArray(schema.type) && schema.type.includes(type));
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} key
 */
function stringProperty(value, key) {
  const property = value[key];
  return typeof property === "string" ? property : undefined;
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} key
 * @returns {unknown[] | undefined}
 */
function arrayProperty(value, key) {
  const property = value[key];
  return Array.isArray(property) ? property : undefined;
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} key
 * @returns {object[] | undefined}
 */
function schemaArrayProperty(value, key) {
  const property = value[key];
  return Array.isArray(property) ? property.filter((item) => item && typeof item === "object" && !Array.isArray(item)) : undefined;
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} key
 * @returns {string[] | undefined}
 */
function stringArrayProperty(value, key) {
  const property = value[key];
  return Array.isArray(property) ? property.filter((item) => typeof item === "string") : undefined;
}

/**
 * @param {unknown} schema
 * @returns {{ value: unknown, stripped: number }}
 */
function toolSchemaWithoutUnsupportedMetadata(schema) {
  if (Array.isArray(schema)) {
    let stripped = 0;
    const value = schema.map((item) => {
      const result = toolSchemaWithoutUnsupportedMetadata(item);
      stripped += result.stripped;
      return result.value;
    });
    return { value, stripped };
  }

  if (!schema || typeof schema !== "object") {
    return { value: schema, stripped: 0 };
  }

  let stripped = 0;
  /** @type {Record<string, unknown>} */
  const value = {};
  for (const [key, child] of Object.entries(schema)) {
    if (UNSUPPORTED_VSCODE_TOOL_SCHEMA_METADATA_KEYS.has(key)) {
      stripped += 1;
      continue;
    }
    const result = toolSchemaWithoutUnsupportedMetadata(child);
    stripped += result.stripped;
    value[key] = result.value;
  }
  return { value, stripped };
}

/**
 * @param {unknown} schema
 * @returns {number}
 */
function stripUnsupportedSchemaMetadata(schema) {
  if (Array.isArray(schema)) {
    return schema.reduce((count, item) => count + stripUnsupportedSchemaMetadata(item), 0);
  }

  if (!schema || typeof schema !== "object") {
    return 0;
  }

  let stripped = 0;
  for (const key of Object.keys(schema)) {
    if (UNSUPPORTED_VSCODE_TOOL_SCHEMA_METADATA_KEYS.has(key)) {
      if (Reflect.deleteProperty(schema, key)) {
        stripped += 1;
      }
      continue;
    }
    stripped += stripUnsupportedSchemaMetadata(Reflect.get(schema, key));
  }
  return stripped;
}

/**
 * @param {unknown} input
 * @param {unknown} schema
 * @returns {Record<string, unknown>}
 */
function repairToolInputForSchema(input, schema) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !schema || typeof schema !== "object" || Array.isArray(schema)) {
    return /** @type {Record<string, unknown>} */ (input);
  }

  const schemaRecord = /** @type {Record<string, unknown>} */ (schema);
  const properties = schemaRecord.properties && typeof schemaRecord.properties === "object" && !Array.isArray(schemaRecord.properties)
    ? /** @type {Record<string, unknown>} */ (schemaRecord.properties)
    : {};
  const required = new Set(Array.isArray(schemaRecord.required) ? schemaRecord.required.filter((item) => typeof item === "string") : []);
  /** @type {Record<string, unknown>} */
  const pruned = {};
  let changed = false;
  for (const [key, value] of Object.entries(input)) {
    const repairedValue = key in properties ? repairToolValueForSchema(value, properties[key]) : value;
    if (repairedValue === null && !required.has(key) && key in properties) {
      changed = true;
      continue;
    }
    if (repairedValue !== value) {
      changed = true;
    }
    pruned[key] = repairedValue;
  }
  return changed ? pruned : /** @type {Record<string, unknown>} */ (input);
}

/**
 * @param {unknown} value
 * @param {unknown} schema
 * @returns {unknown}
 */
function repairToolArgumentForSchema(value, schema) {
  if (value && typeof value === "object" && !Array.isArray(value) && schema && typeof schema === "object" && !Array.isArray(schema)) {
    const schemaRecord = /** @type {Record<string, unknown>} */ (schema);
    if (schemaRecord.type === "object" || schemaRecord.properties) {
      return repairToolInputForSchema(value, schema);
    }
  }

  return value;
}

/**
 * @param {unknown} value
 * @param {unknown} schema
 * @returns {unknown}
 */
function repairToolValueForSchema(value, schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return value;
  }

  const raw = /** @type {Record<string, unknown>} */ (schema);
  if (Array.isArray(value)) {
    const itemSchema = raw.items;
    if (!itemSchema) {
      return value;
    }

    let changed = false;
    const items = value.map((item) => {
      const next = repairToolValueForSchema(item, itemSchema);
      changed ||= next !== item;
      return next;
    });
    return changed ? items : value;
  }

  return repairToolArgumentForSchema(value, schema);
}

/** @param {unknown} value */
function cleanString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function stableSchemaValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stableSchemaValue(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(Object.entries(value)
    // eslint-disable-next-line unicorn/no-array-sort -- Locopi targets ES2022 while preserving deterministic schema output.
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => [key, stableSchemaValue(child)]));
}
