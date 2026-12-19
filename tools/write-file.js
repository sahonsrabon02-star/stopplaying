"use strict";

/**
 * write_file — write a UTF-8 file inside the session working
 * directory. Privileged. Parent directories are created inside the
 * root only; a non-string content is refused, never coerced, so a bad
 * call cannot truncate a file to empty.
 */

const fs = require("node:fs");
const path = require("node:path");
const { resolveInside } = require("./containment");

const MAX_BYTES = 1024 * 1024;

const TOOL = {
  marker: "ZC_TOOL",
  name: "write_file",
  description: "Write a UTF-8 file inside the session working directory.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path, relative to the working directory." },
      content: { type: "string", description: "File content." },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || env.privilegedAllowed !== true) {
      return { ok: false, reason: "privileged-required" };
    }
    if (!env.workingDir) return { ok: false, reason: "no-working-dir" };
    if (!args || typeof args.content !== "string") {
      return { ok: false, reason: "content-must-be-string" };
    }
    if (Buffer.byteLength(args.content, "utf8") > MAX_BYTES) {
      return { ok: false, reason: "content-too-large" };
    }
    const target = resolveInside(env.workingDir, args.path);
    if (!target) return { ok: false, reason: "path-outside-working-dir" };
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, args.content, "utf8");
      return {
        ok: true,
        result: {
          path: path.relative(env.workingDir, target).split(path.sep).join("/"),
          bytes: Buffer.byteLength(args.content, "utf8"),
        },
      };
    } catch (error) {
      return { ok: false, reason: "write-failed", error: String(error && error.message ? error.message : error) };
    }
  },
};

module.exports = TOOL;
