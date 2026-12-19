"use strict";

/**
 * shell — run one command inside the session working directory.
 * Privileged. Bounded three ways: timeout, output buffer, and a child
 * environment allowlist so gateway secrets (provider keys, admin
 * tokens) never leak into a spawned process. The destructive-pattern
 * denylist only ever removes calls; the real boundary is the
 * privileged gate plus the bound working directory as cwd.
 */

const { exec } = require("node:child_process");

const MAX_TIMEOUT_MS = 30000;
const MAX_BUFFER = 1024 * 1024;

const CHILD_ENV_KEYS = [
  "PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "SystemRoot",
  "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "APPDATA",
  "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "USERNAME",
  "LANG", "LC_ALL", "TZ",
];

const DENIED_PATTERNS = [
  /(^|[\s;|&])rm\s+(-[a-z]*r[a-z]*\s+)?\/(\s|;|$)/,
  /(^|[\s;|&])mkfs(\.\w+)?\s/,
  /(^|[\s;|&])dd\s+[^\n]*\bof=\/dev\//,
  />\s*\/dev\/sd[a-z]/,
  /\|\s*(sh|bash|zsh)\s*$/,
  /:\(\)\s*\{\s*:\|:\s*&\s*\};:/,
];

function childEnv() {
  const env = {};
  for (const key of CHILD_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

const TOOL = {
  marker: "ZC_TOOL",
  name: "shell",
  description: "Run a shell command inside the session working directory.",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: "Shell command to run." },
      timeout_ms: { type: "number", description: "Optional timeout, max 30000." },
    },
    required: ["command"],
    additionalProperties: false,
  },
  handler: async function (args, env) {
    if (!env || env.privilegedAllowed !== true) {
      return { ok: false, reason: "privileged-required" };
    }
    if (!env.workingDir) return { ok: false, reason: "no-working-dir" };
    const command = args && typeof args.command === "string" ? args.command : "";
    if (!command.trim()) return { ok: false, reason: "missing-command" };
    if (DENIED_PATTERNS.some((re) => re.test(command))) {
      return { ok: false, reason: "denied-pattern" };
    }
    const timeout = Number.isFinite(args.timeout_ms) && args.timeout_ms > 0
      ? Math.min(Math.floor(args.timeout_ms), MAX_TIMEOUT_MS)
      : MAX_TIMEOUT_MS;
    return new Promise((resolve) => {
      exec(
        command,
        {
          cwd: env.workingDir,
          timeout,
          maxBuffer: MAX_BUFFER,
          shell: process.platform === "win32" ? undefined : "/bin/bash",
          env: childEnv(),
        },
        (error, stdout, stderr) => {
          const exitCode = error && typeof error.code === "number" ? error.code : error ? 1 : 0;
          resolve({
            ok: !error,
            result: {
              exit_code: exitCode,
              stdout: String(stdout || "").slice(0, MAX_BUFFER),
              stderr: String(stderr || "").slice(0, MAX_BUFFER),
            },
            ...(error ? { reason: error.killed ? "timeout" : "command-failed" } : {}),
          });
        },
      );
    });
  },
};

module.exports = TOOL;
