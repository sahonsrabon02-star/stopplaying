"use strict";

/**
 * tools/registry.js — the runtime tool register.
 *
 * Schema-based, not document-based: each tool is a definition record
 * (marker, name, description, inputSchema) plus a handler, validated
 * at load. A bad definition or a duplicate name fails the process at
 * require time instead of failing a call later. The same register
 * feeds the MCP dispatcher and the OpenAI-compatible chat loop, so
 * both surfaces run the identical tools through one executor.
 */

const modules = [
  require("./working-directory"),
  require("./read-file"),
  require("./write-file"),
  require("./list-directory"),
  require("./shell"),
  require("./runtime"),
];

const MARKER = "ZC_TOOL";
const NAME_RE = /^[a-z][a-z0-9_]*$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateDefinition(definition) {
  const errors = [];
  if (!isPlainObject(definition)) return ["definition is not an object"];
  if (definition.marker !== MARKER) errors.push("marker must be " + MARKER);
  if (typeof definition.name !== "string" || !NAME_RE.test(definition.name)) {
    errors.push("name must match ^[a-z][a-z0-9_]*$");
  }
  if (typeof definition.description !== "string" || !definition.description.trim()) {
    errors.push("description must be a non-empty string");
  }
  const input = definition.inputSchema;
  if (!isPlainObject(input) || input.type !== "object" || !isPlainObject(input.properties)) {
    errors.push("inputSchema must be an object schema with properties");
  } else {
    for (const key of Object.keys(input.properties)) {
      const property = input.properties[key];
      if (!isPlainObject(property) || typeof property.type !== "string") {
        errors.push("inputSchema.properties." + key + " must have a string type");
      }
    }
    if (input.required !== undefined &&
        (!Array.isArray(input.required) || input.required.some((key) => typeof key !== "string"))) {
      errors.push("inputSchema.required must be a string array");
    }
  }
  if (typeof definition.handler !== "function") errors.push("handler must be a function");
  return errors;
}

function loadTools() {
  const tools = [];
  const seen = new Set();
  for (const loaded of modules) {
    for (const definition of Array.isArray(loaded) ? loaded : [loaded]) {
      const errors = validateDefinition(definition);
      if (errors.length) {
        throw new Error("tools: " + (definition && definition.name) + ": " + errors.join("; "));
      }
      if (seen.has(definition.name)) {
        throw new Error("tools: duplicate tool name " + definition.name);
      }
      seen.add(definition.name);
      const params = {};
      for (const key of Object.keys(definition.inputSchema.properties)) {
        params[key] = definition.inputSchema.properties[key].type;
      }
      tools.push({
        marker: definition.marker,
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        required: Array.isArray(definition.inputSchema.required)
          ? definition.inputSchema.required.slice()
          : [],
        params,
        handler: definition.handler,
      });
    }
  }
  return tools;
}

const tools = loadTools();
const byName = new Map(tools.map((tool) => [tool.name, tool]));

function names() {
  return tools.map((tool) => tool.name);
}

function has(name) {
  return byName.has(name);
}

function get(name) {
  return byName.get(name) || null;
}

/**
 * The one executor. `env` is the session environment
 * (tools/session-environment.js); handlers read the bound working
 * directory and the privileged flag from it, never from globals.
 */
async function execute(call, env) {
  if (!call || typeof call.name !== "string" || !call.name) {
    return { ok: false, reason: "bad-call" };
  }
  const tool = get(call.name);
  if (!tool) return { ok: false, reason: "unknown-tool" };
  const args = isPlainObject(call.args) ? call.args : {};
  for (const key of tool.required) {
    if (!Object.prototype.hasOwnProperty.call(args, key)) {
      return { ok: false, reason: "missing-required" };
    }
  }
  try {
    const result = await tool.handler(args, env || null);
    if (result && typeof result === "object" && "ok" in result) return result;
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      reason: "handler-failed",
      error: String(error && error.message ? error.message : error),
    };
  }
}

module.exports = { MARKER, tools, definitions: tools, names, has, get, execute, validateDefinition };
