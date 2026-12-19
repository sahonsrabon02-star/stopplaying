"use strict";

/**
 * tools/containment.js — path containment for the runtime tools.
 *
 * One rule, enforced in code, not in a document: a runtime tool may only
 * touch a path inside the session working directory, and the working
 * directory itself may only be set inside an allowed root. Symlinks are
 * resolved with realpath before the check, so a link inside the root
 * cannot point out of it. No working directory means no access.
 */

const fs = require("node:fs");
const path = require("node:path");

function within(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  return resolved === base || resolved.startsWith(base + path.sep);
}

function realpathOrNull(target) {
  try {
    return fs.realpathSync(target);
  } catch (_) {
    return null;
  }
}

/**
 * Resolve `candidate` (relative to the working directory, or absolute)
 * and prove the real path stays inside the real working directory.
 * For a path that does not exist yet (a write target), the nearest
 * existing ancestor is realpath-checked and the missing tail is
 * appended lexically, so a symlinked ancestor cannot escape either.
 * Returns the absolute target, or null when containment fails.
 */
function resolveInside(workingDir, candidate) {
  if (!workingDir || typeof candidate !== "string" || !candidate.trim()) return null;
  const rootReal = realpathOrNull(workingDir);
  if (!rootReal) return null;
  const lexical = path.resolve(rootReal, candidate);
  if (!within(rootReal, lexical)) return null;
  let existing = lexical;
  const tail = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return null;
    tail.unshift(path.basename(existing));
    existing = parent;
  }
  const existingReal = realpathOrNull(existing);
  if (!existingReal || !within(rootReal, existingReal)) return null;
  const target = tail.length ? path.join(existingReal, ...tail) : existingReal;
  return within(rootReal, target) ? target : null;
}

/**
 * Prove a directory may become the session working directory: it must
 * exist, be a directory, and its real path must sit inside one of the
 * allowed roots. An empty allowed-roots list means the caller declared
 * no root, so nothing may be set (fail-closed).
 */
function resolveWorkingDirectory(candidate, allowedRoots) {
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  const roots = (Array.isArray(allowedRoots) ? allowedRoots : [])
    .map((root) => realpathOrNull(root))
    .filter(Boolean);
  if (!roots.length) return null;
  const lexical = path.resolve(candidate);
  const real = realpathOrNull(lexical);
  if (!real) return null;
  let stat;
  try {
    stat = fs.statSync(real);
  } catch (_) {
    return null;
  }
  if (!stat.isDirectory()) return null;
  if (!roots.some((root) => within(root, real))) return null;
  return real;
}

module.exports = { within, resolveInside, resolveWorkingDirectory };
