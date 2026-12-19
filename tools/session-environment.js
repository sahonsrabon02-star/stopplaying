"use strict";

/**
 * tools/session-environment.js — one session's runtime environment.
 *
 * An MCP session and an OpenAI-compatible chat session both get one of
 * these. It carries exactly what the runtime tools need to know what
 * they have: the bound working directory, the roots it may move inside,
 * whether privileged tools (write, shell, set working directory) are
 * allowed for this caller, and the identity record (session,
 * conversation, agent, user) that every call is stamped with.
 *
 * The environment is per session, never global: two sessions never see
 * each other's working directory.
 */

const crypto = require("node:crypto");
const path = require("node:path");

function cleanId(value, max) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || text.length > (max || 128)) return "";
  return text;
}

/**
 * The identity record for one caller. `user` is the authenticated
 * gateway user (id + role); `userLabel` is the client's end-user label
 * (the OpenAI `user` field) and is never an auth fact. Missing pieces
 * stay empty and are named in `warnings`, so a call that arrives
 * without a session, conversation, agent or user is visible as such
 * instead of silently anonymous.
 */
function buildIdentity(spec) {
  const s = spec || {};
  const identity = {
    sessionId: cleanId(s.sessionId),
    conversationId: cleanId(s.conversationId),
    agentId: cleanId(s.agentId, 64),
    model: cleanId(s.model, 200),
    userId: cleanId(s.userId),
    userRole: cleanId(s.userRole, 32),
    userLabel: cleanId(s.userLabel, 256),
    surface: cleanId(s.surface, 32) || "unknown",
  };
  const warnings = [];
  if (!identity.sessionId) warnings.push("missing-session-id");
  if (!identity.conversationId) warnings.push("missing-conversation-id");
  if (!identity.agentId) warnings.push("missing-agent-id");
  if (!identity.userId) warnings.push("missing-user-id");
  identity.warnings = warnings;
  return identity;
}

/**
 * Create the environment. `workingDir` is the directory bound at
 * session start (MCP roots, a project slug, an explicit request field);
 * `allowedRoots` bounds where set_working_directory may move it. When
 * no allowed root is declared, the bound directory itself is the only
 * root, so the session can move inside its own workspace and nowhere
 * else.
 */
function createSessionEnvironment(spec) {
  const s = spec || {};
  const workingDir = typeof s.workingDir === "string" && s.workingDir.trim()
    ? path.resolve(s.workingDir)
    : null;
  let allowedRoots = (Array.isArray(s.allowedRoots) ? s.allowedRoots : [])
    .filter((root) => typeof root === "string" && root.trim())
    .map((root) => path.resolve(root));
  if (!allowedRoots.length && workingDir) allowedRoots = [workingDir];
  return {
    id: cleanId(s.id) || crypto.randomUUID(),
    workingDir,
    allowedRoots,
    privilegedAllowed: s.privilegedAllowed === true,
    identity: buildIdentity(s.identity || {}),
    createdAt: Date.now(),
  };
}

/** Public shape: names and flags only, never an absolute server path. */
function describeEnvironment(env) {
  if (!env) return { bound: false };
  return {
    bound: Boolean(env.workingDir),
    workingDirectory: env.workingDir ? path.basename(env.workingDir) : null,
    privilegedAllowed: env.privilegedAllowed === true,
    identity: {
      sessionId: env.identity.sessionId || null,
      conversationId: env.identity.conversationId || null,
      agentId: env.identity.agentId || null,
      model: env.identity.model || null,
      userId: env.identity.userId || null,
      surface: env.identity.surface,
      warnings: env.identity.warnings.slice(),
    },
  };
}

module.exports = { buildIdentity, createSessionEnvironment, describeEnvironment };
