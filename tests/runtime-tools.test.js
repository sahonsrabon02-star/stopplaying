"use strict";

/**
 * tests/runtime-tools.test.js — runtime tools, containment, session
 * environment and provider-parity checks. Run: node tests/runtime-tools.test.js
 * Exits non-zero on the first failed assertion count > 0.
 */

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const runtimeTools = require("../tools/registry");
const { createSessionEnvironment, buildIdentity } = require("../tools/session-environment");
const { resolveInside } = require("../tools/containment");
const groq = require("../provider/groq");
const capabilities = require("../provider/capabilities");
const { createNormalizeResponse } = require("../normalizer/api-response");

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log("PASS " + name);
  } catch (error) {
    failed += 1;
    console.log("FAIL " + name + ": " + (error && error.message ? error.message : error));
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zc-runtime-tools-"));
  const sub = path.join(root, "sub");
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(root, "hello.txt"), "hello runtime\n", "utf8");
  fs.symlinkSync("/etc", path.join(root, "escape-link"));

  const adminEnv = createSessionEnvironment({
    workingDir: root,
    allowedRoots: [root],
    privilegedAllowed: true,
    identity: { sessionId: "s1", conversationId: "c1", agentId: "team-heart", userId: "u1", surface: "test" },
  });
  const userEnv = createSessionEnvironment({
    workingDir: root,
    allowedRoots: [root],
    privilegedAllowed: false,
    identity: { surface: "test" },
  });

  await check("registry lists 8 runtime tools", () => {
    assert.strictEqual(runtimeTools.names().length, 8);
    assert.ok(runtimeTools.has("set_working_directory"));
    assert.ok(!runtimeTools.has("calculate"));
  });

  await check("identity warnings name missing pieces", () => {
    const identity = buildIdentity({ surface: "test" });
    assert.deepStrictEqual(identity.warnings, [
      "missing-session-id",
      "missing-conversation-id",
      "missing-agent-id",
      "missing-user-id",
    ]);
    assert.deepStrictEqual(adminEnv.identity.warnings, []);
  });

  await check("get_working_directory returns name only", async () => {
    const out = await runtimeTools.execute({ name: "get_working_directory", args: {} }, adminEnv);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.result.workingDirectory, path.basename(root));
    assert.ok(!JSON.stringify(out).includes(root));
  });

  await check("read_file inside root", async () => {
    const out = await runtimeTools.execute({ name: "read_file", args: { path: "hello.txt" } }, userEnv);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.result.content, "hello runtime\n");
  });

  await check("read_file traversal refused", async () => {
    const out = await runtimeTools.execute({ name: "read_file", args: { path: "../outside.txt" } }, adminEnv);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.reason, "path-outside-working-dir");
  });

  await check("read_file symlink escape refused", async () => {
    const out = await runtimeTools.execute({ name: "read_file", args: { path: "escape-link/hostname" } }, adminEnv);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.reason, "path-outside-working-dir");
  });

  await check("write_file privileged gate", async () => {
    const denied = await runtimeTools.execute(
      { name: "write_file", args: { path: "x.txt", content: "x" } }, userEnv);
    assert.strictEqual(denied.ok, false);
    assert.strictEqual(denied.reason, "privileged-required");
    const out = await runtimeTools.execute(
      { name: "write_file", args: { path: "sub/written.txt", content: "written\n" } }, adminEnv);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(fs.readFileSync(path.join(sub, "written.txt"), "utf8"), "written\n");
  });

  await check("write_file non-string content refused without truncation", async () => {
    const out = await runtimeTools.execute(
      { name: "write_file", args: { path: "hello.txt", content: 42 } }, adminEnv);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(fs.readFileSync(path.join(root, "hello.txt"), "utf8"), "hello runtime\n");
  });

  await check("list_directory bounded listing", async () => {
    const out = await runtimeTools.execute({ name: "list_directory", args: {} }, userEnv);
    assert.strictEqual(out.ok, true);
    assert.ok(out.result.entries.includes("hello.txt"));
    assert.ok(out.result.entries.includes("sub/"));
  });

  await check("shell runs in working directory, secrets absent", async () => {
    process.env.ZC_TEST_SECRET = "must-not-leak";
    const out = await runtimeTools.execute(
      { name: "shell", args: { command: "pwd; echo \"secret=[$ZC_TEST_SECRET]\"" } }, adminEnv);
    delete process.env.ZC_TEST_SECRET;
    assert.strictEqual(out.ok, true);
    assert.ok(out.result.stdout.includes(path.basename(root)));
    assert.ok(out.result.stdout.includes("secret=[]"));
    assert.ok(!out.result.stdout.includes("must-not-leak"));
  });

  await check("shell privileged gate and denylist", async () => {
    const denied = await runtimeTools.execute({ name: "shell", args: { command: "echo hi" } }, userEnv);
    assert.strictEqual(denied.reason, "privileged-required");
    const blocked = await runtimeTools.execute({ name: "shell", args: { command: "rm -rf /" } }, adminEnv);
    assert.strictEqual(blocked.reason, "denied-pattern");
  });

  await check("set_working_directory inside allowed root, then read follows", async () => {
    const out = await runtimeTools.execute(
      { name: "set_working_directory", args: { path: "sub" } }, adminEnv);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(adminEnv.workingDir, fs.realpathSync(sub));
    const read = await runtimeTools.execute({ name: "read_file", args: { path: "written.txt" } }, adminEnv);
    assert.strictEqual(read.ok, true);
    adminEnv.workingDir = root;
  });

  await check("set_working_directory outside allowed root refused", async () => {
    const out = await runtimeTools.execute(
      { name: "set_working_directory", args: { path: "/etc" } }, adminEnv);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.reason, "working-dir-not-allowed");
    assert.strictEqual(adminEnv.workingDir, root);
  });

  await check("runtime_info reports environment and tools", async () => {
    const out = await runtimeTools.execute({ name: "runtime_info", args: {} }, adminEnv);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.result.environment.bound, true);
    assert.strictEqual(out.result.tools.length, 8);
    assert.strictEqual(out.result.environment.identity.agentId, "team-heart");
  });

  await check("runtime_echo round-trip", async () => {
    const out = await runtimeTools.execute({ name: "runtime_echo", args: { value: "ping" } }, userEnv);
    assert.deepStrictEqual(out.result, { echo: "ping" });
  });

  await check("no working directory fails closed", async () => {
    const bare = createSessionEnvironment({ identity: { surface: "test" } });
    const out = await runtimeTools.execute({ name: "read_file", args: { path: "hello.txt" } }, bare);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.reason, "no-working-dir");
    assert.strictEqual(resolveInside(null, "hello.txt"), null);
  });

  await check("groq body builder keeps groq fields and n=1", () => {
    const body = groq.buildBody({
      model: "m", messages: [], reasoning_effort: "low", service_tier: "auto", seed: 7, stream: true,
    });
    assert.strictEqual(body.reasoning_effort, "low");
    assert.strictEqual(body.service_tier, "auto");
    assert.strictEqual(body.seed, 7);
    assert.strictEqual(body.n, 1);
    assert.strictEqual(body.stream, true);
  });

  await check("media capability not vetoed for groq/ollama/llamacpp", () => {
    for (const id of ["groq", "ollama", "llamacpp", "openai", "gemini"]) {
      assert.strictEqual(capabilities.forConfig({}, id).media, true, id);
    }
  });

  await check("reasoning is not promoted into content", () => {
    const normalize = createNormalizeResponse({ maskModelName: (n) => n });
    const out = normalize({
      id: "x", model: "alias",
      choices: [{ message: { role: "assistant", content: "", reasoning_content: "secret chain" }, finish_reason: "stop" }],
      usage: {},
    }, "alias");
    assert.strictEqual(out.choices[0].message.content, "");
    assert.strictEqual(out.choices[0].message.reasoning_content, "secret chain");
    const think = normalize({
      id: "y", model: "alias",
      choices: [{ message: { role: "assistant", content: "<think>hidden</think>visible" }, finish_reason: "stop" }],
      usage: {},
    }, "alias");
    assert.strictEqual(think.choices[0].message.content, "visible");
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log("RESULT passed=" + passed + " failed=" + failed);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
