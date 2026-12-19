"use strict";

/**
 * runtime_echo / runtime_info — what the runtime has, stated by the
 * runtime itself. Echo proves the dispatch round-trip; info reports
 * the bound environment (working directory name, privileged flag,
 * identity + warnings, tool names) so a model never has to guess
 * what exists. No absolute paths, no secrets, no provider names.
 */

const { describeEnvironment } = require("./session-environment");

const runtimeEcho = {
  marker: "ZC_TOOL",
  name: "runtime_echo",
  description: "Echo a value back through the tool dispatch round-trip.",
  inputSchema: {
    type: "object",
    properties: {
      value: { type: "string", description: "Value to echo." },
    },
    required: [],
    additionalProperties: false,
  },
  handler: async function (args) {
    return { ok: true, result: { echo: args && args.value !== undefined ? args.value : null } };
  },
};

const runtimeInfo = {
  marker: "ZC_TOOL",
  name: "runtime_info",
  description:
    "Report this session's runtime environment: bound working directory, " +
    "privileged flag, caller identity and the available runtime tools.",
  inputSchema: {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    return {
      ok: true,
      result: {
        environment: describeEnvironment(env),
        tools: [
          "set_working_directory",
          "get_working_directory",
          "read_file",
          "write_file",
          "list_directory",
          "shell",
          "runtime_echo",
          "runtime_info",
        ],
      },
    };
  },
};

module.exports = [runtimeEcho, runtimeInfo];
