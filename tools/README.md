# Runtime tools

Schema-based tools. Each tool is a definition record (marker, name,
description, inputSchema) plus a handler, validated at load by
`registry.js`. No tool reads a document to decide what it may do; the
schema and the session environment decide.

## Tools

| Tool | Privileged | What it does |
| --- | --- | --- |
| `set_working_directory` | yes | Bind the session to a directory inside an allowed root |
| `get_working_directory` | no | Bound directory name, or `bound:false` |
| `read_file` | no | Read a UTF-8 file inside the working directory (capped) |
| `write_file` | yes | Write a UTF-8 file inside the working directory |
| `list_directory` | no | List a directory inside the working directory (bounded) |
| `shell` | yes | Run one command with the working directory as cwd (timeout, output cap, secret-free child env) |
| `runtime_echo` | no | Echo a value through the dispatch round-trip |
| `runtime_info` | no | Report the session environment and available tools |

## Session environment

`session-environment.js` carries one session's state: bound working
directory, allowed roots, privileged flag, and caller identity
(session, conversation, agent, user) with named warnings for missing
pieces. An MCP session creates its environment at `initialize` (roots
bind the working directory). An OpenAI-compatible chat call creates
one per request from `session_id`, `conversation_id`, `agentId`,
`user`, `working_dir` and the authenticated user. Both surfaces run
the same tools through the same executor; privileged tools require
an admin caller on either surface.

Containment is proven in code (`containment.js`): realpath-checked,
so a symlink inside the root cannot point out of it. Allowed roots
come from `ZC_ALLOWED_WORKSPACE_ROOTS` (path-delimited) plus the app
root and the session's own bound directory.

## MCP surface

`tools/list` exposes one `dispatch_tool`; its generated schema enum
is the register. Calculator is not an MCP tool. The register carries
the runtime tools above, the remaining safe builtins, the legacy
`get_working_dir`, connector tools and connected external MCP tools.
