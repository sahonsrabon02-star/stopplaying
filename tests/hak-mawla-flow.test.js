// Authentic hak-mawla flow against a running server (ZC_TEST_BASE).
// Prints one line per check; exit 1 on any FAIL. Secrets never printed.
const BASE = process.env.ZC_TEST_BASE || "http://127.0.0.1:15141";
let fails = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " :: " + detail : ""));
  if (!ok) fails++;
}
async function call(method, path, { token, key, body, headers } = {}) {
  const h = { "content-type": "application/json", ...(headers || {}) };
  if (token) h.authorization = "Bearer " + token;
  if (key) h["x-api-key"] = key;
  const res = await fetch(BASE + path, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text, headers: res.headers };
}
const rpc = (token, sid, method, params, id = 1) =>
  call("POST", "/mcp", { token, headers: sid ? { "mcp-session-id": sid } : {}, body: { jsonrpc: "2.0", id, method, params } });

(async () => {
  // 1. MCP without auth is refused.
  const noAuth = await rpc(null, null, "initialize", { protocolVersion: "2025-03-26" });
  check("mcp-no-auth-401", noAuth.status === 401, "status=" + noAuth.status);

  // 2. Admin login, create hak-mawla user.
  const admin = await call("POST", "/api/auth/login", { body: { email: "admin@hak.test", password: "hak-admin-pass-1" } });
  check("admin-login", admin.status === 200 && !!admin.json.token, "status=" + admin.status);
  const created = await call("POST", "/api/admin/users", {
    token: admin.json.token,
    body: { name: "hak-mawla", email: "hak-mawla@hak.test", password: "hak-mawla-pass-1", role: "user" },
  });
  check("create-hak-mawla", (created.status === 201 && !!created.json.apiKey) || created.status === 409, "status=" + created.status + " user=" + (created.json.user && created.json.user.id));

  // 3. hak-mawla login creates an auth session.
  const login = await call("POST", "/api/auth/login", { body: { email: "hak-mawla@hak.test", password: "hak-mawla-pass-1" } });
  check("hak-login-session", login.status === 200 && !!login.json.token, "status=" + login.status + " role=" + (login.json.user && login.json.user.role));
  const hak = login.json.token;

  // 4. MCP initialize creates a session bound to hak-mawla.
  const init = await rpc(hak, null, "initialize", {
    protocolVersion: "2025-03-26", conversation_id: "hak-conv-1", agent_id: "team-heart",
    roots: [{ uri: "file:///tmp/zc-hak/work" }],
  });
  const sid = init.headers.get("mcp-session-id");
  check("mcp-initialize", init.status === 200 && !!sid, "status=" + init.status + " session=" + (sid ? "issued" : "missing"));

  const list = await rpc(hak, sid, "tools/list", {}, 2);
  const tools = list.json && list.json.result && list.json.result.tools;
  check("mcp-tools-list", list.status === 200 && Array.isArray(tools) && tools.length === 1, "entries=" + (tools && tools.length));

  const info = await rpc(hak, sid, "tools/call", { name: "dispatch_tool", arguments: { tool: "runtime_info", args: {} } }, 3);
  const infoText = JSON.stringify(info.json || {});
  check("mcp-runtime-info-identity", info.status === 200 && infoText.includes("hak-conv-1"), "conversation visible to agent env");

  // 5. Another user cannot borrow hak-mawla's MCP session.
  const other = await call("POST", "/api/auth/login", { body: { email: "user@hak.test", password: "hak-user-pass-1" } });
  const borrow = await rpc(other.json.token, sid, "tools/list", {}, 4);
  check("mcp-session-owner-bound", borrow.status === 403, "status=" + borrow.status);

  // Admin assigns a served Groq model to the agent (first-run bridge).
  const assign = await call("POST", "/api/admin/agents", {
    token: admin.json.token,
    body: { id: "team-heart", model: "openai/gpt-oss-20b", provider: "groq" },
  });
  check("admin-assign-model", assign.status === 200, "status=" + assign.status);

  // 6. Conversation: user input through chat with session+conversation ids.
  const chat = await call("POST", "/v1/chat/completions", {
    token: hak,
    body: {
      model: "team-sync", session_id: "hak-session-1", conversation_id: "hak-conv-1",
      user: "hak-mawla",
      messages: [{ role: "user", content: "Reply with exactly: hak-mawla-ok" }],
    },
  });
  const answer = chat.json && chat.json.choices && chat.json.choices[0] && chat.json.choices[0].message.content;
  check("chat-conversation", chat.status === 200, "status=" + chat.status + " answer=" + String(answer || "").slice(0, 60));
  check("chat-identity", !!(chat.json && chat.json.identity && chat.json.identity.conversationId === "hak-conv-1"),
    JSON.stringify(chat.json && chat.json.identity || {}));

  // 7. Close MCP session (DELETE), then reuse must fail.
  const close = await call("DELETE", "/mcp", { token: hak, headers: { "mcp-session-id": sid } });
  check("mcp-close-session", close.status === 204, "status=" + close.status);
  const reuse = await rpc(hak, sid, "tools/list", {}, 5);
  check("mcp-closed-reuse-refused", reuse.status === 400, "status=" + reuse.status);

  // 8. Logout closes the auth session; reuse refused.
  const out = await call("POST", "/api/auth/logout", { token: hak, body: {} });
  const after = await call("POST", "/api/auth/session", { token: hak, body: {} });
  check("auth-logout-closes", out.status === 200 && after.status === 401, "logout=" + out.status + " reuse=" + after.status);

  console.log(fails === 0 ? "ALL PASS" : fails + " FAIL");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
