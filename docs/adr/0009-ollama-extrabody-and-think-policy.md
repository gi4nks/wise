# ADR-0009: Ollama Dual `extraBody`/`think` Policy

## Status
Accepted

## Date
2026-12-26

## Context
Ollama models such as Qwen3.5 expose a hidden thinking channel. On 2026-08-17, forcing `think: false` for agentic calls caused the model to emit meta-analysis inline in `content` and produce no prose. Callers instead need to opt out of thinking deliberately, while older consumers relied on Ollama's `options` envelope for extra body fields.

## Decision
- `createAIModel('ollama', ...)` spreads `config.ollama.extraBody` both at the request root and under `options` for backward compatibility.
- Wise never sets `think: false` by default; `think` is caller-controlled through `extraBody` (for example `{ think: false }` for fast agentic replies). Omitting it keeps the hidden thinking channel so `content` stays prose and reasoning lands in the separate `thinking` field.
- Ollama model listing and client creation accept an optional bearer `apiKey` for authenticated Ollama-compatible endpoints, with `http://localhost:11434` as the default base URL.

## Consequences
- Request bodies may contain duplicated extra fields at root and `options`; this is intentional to preserve both transport shapes.
- Consumers wanting deterministic non-thinking behavior must pass `extraBody: { think: false }` explicitly and accept the Qwen3.5 trade-off on their own terms.

## Scope/Files
`src/core/factory.ts`, `src/core/providers/ollama.ts`, `src/core/types.ts`
