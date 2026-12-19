// API bearer token flow: create user (key once), Bearer works on
// /v1/models + /v1/chat/completions + /mcp, rotate revokes old key.
"use strict";
const BASE = process.env.ZC_BASE || "http://127.0.0.1:15161";
const ADMIN_EMAIL = process.env.ZC_ADMIN_EMAIL || "admin@gmail.com";
const ADMIN_PASSWORD = process.env.ZC_ADMIN_PASSWORD || "";
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra || ""); }
}
async function req(method, path, opts) {
  const o = opts || {};
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (o.bearer) headers.Authorization = "Bearer " + o.bearer;
  if (o.cookie) headers.Cookie = o.cookie;
  const res = await fetch(BASE + path, {
    method, headers,
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text, headers: res.headers };
}
(async () => {
  const login = await req("POST", "/api/auth/login", { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  check("admin login 200", login.status === 200, login.status);
  const sess = login.json && login.json.token;
  // Fresh DB: assign a served Groq model to the default agent first.
  const assign = await req("POST", "/api/admin/agents", { bearer: sess, body: { id: "team-heart", provider: "groq", model: "openai/gpt-oss-20b" } });
  check("assign groq model 200", assign.status === 200, assign.status);
  const name = "token-user-" + Date.now();
  const created = await req("POST", "/api/admin/users", { bearer: sess, body: { name, role: "user", email: name + "@example.com", password: "token-pass-123" } });
  check("create user 201 + apiKey once", created.status === 201 && !!created.json.apiKey, created.status);
  const key1 = created.json.apiKey;
  const uid = created.json.user.id;

  const models = await req("GET", "/v1/models", { bearer: key1 });
  check("Bearer apiKey /v1/models 200", models.status === 200, models.status + " " + models.text.slice(0, 120));
  const modelId = models.json && models.json.data && models.json.data[0] && models.json.data[0].id;
  check("model alias present", !!modelId, models.text.slice(0, 120));

  const chat = await req("POST", "/v1/chat/completions", { bearer: key1, body: { model: modelId, messages: [{ role: "user", content: "Reply exactly: token-ok" }], max_tokens: 512 } });
  const answer = chat.json && chat.json.choices && chat.json.choices[0] && chat.json.choices[0].message.content;
  check("Bearer chat 200", chat.status === 200 && !!answer, chat.status + " " + chat.text.slice(0, 160));
  console.log("chat answer:", String(answer || "").slice(0, 80));

  const mcp = await req("POST", "/mcp", { bearer: key1, body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "token-test", version: "1" } } } });
  check("Bearer MCP initialize 200", mcp.status === 200, mcp.status + " " + mcp.text.slice(0, 160));

  const noAuth = await req("GET", "/v1/models", {});
  check("no auth 401", noAuth.status === 401, noAuth.status);

  // Rotate via admin: old revoked, new works.
  const rotated = await req("POST", "/api/admin/users/" + uid + "/token", { bearer: sess, body: {} });
  check("admin rotate 200 + new key", rotated.status === 200 && !!rotated.json.apiKey && rotated.json.apiKey !== key1, rotated.status);
  const key2 = rotated.json.apiKey;
  const oldTry = await req("GET", "/v1/models", { bearer: key1 });
  check("revoked old token 401", oldTry.status === 401, oldTry.status);
  const newTry = await req("GET", "/v1/models", { bearer: key2 });
  check("new token 200", newTry.status === 200, newTry.status);

  // Self rotate with password (cookie session separate from bearer).
  const ulogin = await req("POST", "/api/auth/login", { body: { email: name + "@example.com", password: "token-pass-123" } });
  check("user login 200", ulogin.status === 200, ulogin.status);
  const self = await req("POST", "/api/auth/token", { bearer: ulogin.json.token, body: { password: "token-pass-123" } });
  check("self rotate 200", self.status === 200 && !!self.json.apiKey, self.status + " " + self.text.slice(0, 120));
  const key2Try = await req("GET", "/v1/models", { bearer: key2 });
  check("previous token revoked after self rotate 401", key2Try.status === 401, key2Try.status);
  const key3Try = await req("GET", "/v1/models", { bearer: self.json.apiKey });
  check("self token 200", key3Try.status === 200, key3Try.status);

  console.log(`RESULT ${pass} PASS ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
