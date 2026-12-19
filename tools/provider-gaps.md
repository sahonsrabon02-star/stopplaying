# Provider document-vs-reality gaps

Separated from the tool code on purpose: these are wire-format facts
about providers, not tool behaviour. The mechanism that absorbs them
is the normalizer (one canonical format out) plus the marker fallback
in the tool loop; where neither can absorb a gap, the error is honest
and named, never a silent drop.

## Fixed in code

- **Groq streaming dropped Groq fields.** `provider/groq.js`
  `chatStream` did not pass its body builder, so `reasoning_effort`,
  `service_tier`, `seed` and `n=1` vanished on streamed calls only.
  Now both paths share the builder.
- **Stream parity silent drops.** `provider/index.js` streaming
  omitted `user`, `response_format`, `reasoning_effort` (and the
  Groq extras) that the non-streaming path sent. A streamed call is
  now the same request as the identical non-streamed call.
- **Media veto contradicted the adapters.** `provider/capabilities.js`
  vetoed media for Groq, Ollama and llama.cpp although their adapters
  carry image parts (OpenAI dialect, `images[]`, OpenAI-compatible
  endpoint). The dialect no longer vetoes; the per-model DB flag
  still decides.
- **Reasoning promoted into the answer.** `normalizer/api-response.js`
  copied reasoning into `content` when content was empty, and inline
  think blocks were never stripped. Reasoning now stays in its own
  channel; an empty answer stays empty and honest.

## Known, documented, not silently dropped

- **OpenAI `max_tokens` only.** Newer OpenAI models prefer
  `max_completion_tokens`; the adapter sends `max_tokens`, which
  OpenAI-compatible servers (Groq included) accept. A strict OpenAI
  endpoint may reject it for reasoning models — the provider error
  surfaces as-is.
- **Gemini tool result shape.** `functionResponse` carries name and
  response without the call id; Gemini matches by name. Parallel
  calls to the same function in one turn can therefore be ambiguous
  upstream.
- **Gemini schema types.** Function declaration schemas use lowercase
  JSON-schema types under `parameters`; Gemini's documented dialect
  is the OpenAPI subset with uppercase type names in `parametersJsonSchema`.
  The sanitizer in `external-tools/tool.js` owns the conversion.
- **Ollama tool fields.** `tool_name` / `tool_call_id` on tool
  messages and `tool_choice` are not forwarded; Ollama's chat API
  matches tool results by order. Order is preserved by the loop.
- **llama.cpp stream finish.** The terminal finish reason is reported
  as `stop` even when the server stopped for length; usage counts
  remain the server's own.
- **Error detail.** Provider error code and `Retry-After` are not
  propagated to the client; rate limiting is detected and the
  fallback chain moves to the next provider. The client receives a
  named gateway error, not the provider's raw body (alias masking).
- **HTTP/2 fallback re-send.** A failed HTTP/2 attempt can re-send a
  POST over HTTP/1.1; chat completions are not idempotent, so a
  duplicated upstream call is possible in that narrow path.

## Alias masking

The client sees the alias, never the real model or provider name:
response `model` is the alias, answers are stripped of real names,
and identity metadata (session, conversation, agent, user) is
managed server-side. The agent persona does not contain the real
model name, so neither side of the alias can see behind it.
