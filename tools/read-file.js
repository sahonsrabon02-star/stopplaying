"use strict";

/**
 * read_file — read a UTF-8 file inside the session working directory.
 * Containment (including symlinks) is proven before the read; output
 * is capped so one call cannot flood the model context.
 */

const fs = require("node:fs");
const path = require("node:path");
const { resolveInside } = require("./containment");

const MAX_BYTES = 100000;

const TOOL = {
  marker: "ZC_TOOL",
  name: "read_file",
  description: "Read a UTF-8 file inside the session working directory.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path, relative to the working directory." },
      max_bytes: { type: "number", description: "Optional output cap, default 100000." },
    },
    required: ["path"],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || !env.workingDir) return { ok: false, reason: "no-working-dir" };
    const target = resolveInside(env.workingDir, args && args.path);
    if (!target) return { ok: false, reason: "path-outside-working-dir" };
    let stat;
    try {
      stat = fs.statSync(target);
    } catch (_) {
      return { ok: false, reason: "not-found" };
    }
    if (!stat.isFile()) return { ok: false, reason: "not-a-file" };
    const cap = Number.isFinite(args && args.max_bytes) && args.max_bytes > 0
      ? Math.min(Math.floor(args.max_bytes), MAX_BYTES)
      : MAX_BYTES;
    try {
      const content = fs.readFileSync(target, "utf8");
      return {
        ok: true,
        result: {
          path: path.relative(env.workingDir, target).split(path.sep).join("/"),
          bytes: stat.size,
          truncated: content.length > cap,
          content: content.slice(0, cap),
        },
      };
    } catch (error) {
      return { ok: false, reason: "read-failed", error: String(error && error.message ? error.message : error) };
    }
  },
};

module.exports = TOOL;
