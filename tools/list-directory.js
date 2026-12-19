"use strict";

/**
 * list_directory — list one directory inside the session working
 * directory. Bounded entry count; directories carry a slash suffix.
 */

const fs = require("node:fs");
const path = require("node:path");
const { resolveInside } = require("./containment");

const MAX_ENTRIES = 500;

const TOOL = {
  marker: "ZC_TOOL",
  name: "list_directory",
  description: "List a directory inside the session working directory.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Directory path, relative to the working directory. Default: the working directory itself." },
    },
    required: [],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || !env.workingDir) return { ok: false, reason: "no-working-dir" };
    const asked = args && typeof args.path === "string" && args.path.trim() ? args.path : ".";
    const target = resolveInside(env.workingDir, asked);
    if (!target) return { ok: false, reason: "path-outside-working-dir" };
    let stat;
    try {
      stat = fs.statSync(target);
    } catch (_) {
      return { ok: false, reason: "not-found" };
    }
    if (!stat.isDirectory()) return { ok: false, reason: "not-a-directory" };
    try {
      const entries = fs.readdirSync(target, { withFileTypes: true });
      const listing = entries
        .slice(0, MAX_ENTRIES)
        .map((entry) => (entry.isDirectory() ? entry.name + "/" : entry.name))
        .sort();
      return {
        ok: true,
        result: {
          path: path.relative(env.workingDir, target).split(path.sep).join("/") || ".",
          entries: listing,
          truncated: entries.length > MAX_ENTRIES,
        },
      };
    } catch (error) {
      return { ok: false, reason: "list-failed", error: String(error && error.message ? error.message : error) };
    }
  },
};

module.exports = TOOL;
