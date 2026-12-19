"use strict";

/**
 * set_working_directory / get_working_directory — the session's bound
 * workspace. Setting is privileged and contained: the target must
 * exist and sit inside one of the session's allowed roots. Getting
 * returns the directory name only, never an absolute server path.
 */

const path = require("node:path");
const { resolveWorkingDirectory } = require("./containment");

const setWorkingDirectory = {
  marker: "ZC_TOOL",
  name: "set_working_directory",
  description:
    "Bind this session to a working directory inside an allowed root. " +
    "Read, write, list and shell then operate inside it.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Directory to bind, absolute or relative to the current working directory." },
    },
    required: ["path"],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || env.privilegedAllowed !== true) {
      return { ok: false, reason: "privileged-required" };
    }
    const asked = args && typeof args.path === "string" ? args.path : "";
    if (!asked.trim()) return { ok: false, reason: "missing-required" };
    const candidate = path.isAbsolute(asked)
      ? asked
      : path.resolve(env.workingDir || process.cwd(), asked);
    const resolved = resolveWorkingDirectory(candidate, env.allowedRoots);
    if (!resolved) return { ok: false, reason: "working-dir-not-allowed" };
    env.workingDir = resolved;
    return { ok: true, result: { workingDirectory: path.basename(resolved), bound: true } };
  },
};

const getWorkingDirectory = {
  marker: "ZC_TOOL",
  name: "get_working_directory",
  description: "The session working directory name, or bound:false when none is set.",
  inputSchema: {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || !env.workingDir) return { ok: true, result: { bound: false, workingDirectory: null } };
    return { ok: true, result: { bound: true, workingDirectory: path.basename(env.workingDir) } };
  },
};

module.exports = [setWorkingDirectory, getWorkingDirectory];
