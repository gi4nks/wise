# ADR-0002: Per-Provider Config Contract, Configurable Endpoints, and OpenAI-Compatible Adapters

## Status
Accepted

## Date
2026-05-16 (v2.0.0 breaking `ProviderConfig` union in `2595f4e`; `extraBody` 2026-04-18 in `8ba41f3`; configurable endpoints 2026-10-06 in `35d2720`)

## Context
Early versions used a flat provider config. Adding OpenCode (2026-05-16) and oMLX (2026-06-03/2026-10-06), plus local OpenAI-compatible servers and custom provider parameters, required per-provider fields, custom base URLs, and custom request bodies. Commit `35d2720` is explicitly marked `feat!` (breaking).

## Decision
- Make `ProviderConfig` a per-provider optional object (`anthropic`, `gemini`, `ollama`, `omlx`, `openai`, `opencode`) with `apiKey`, optional `baseUrl`, and optional `extraBody`; Ollama defaults to `http://localhost:11434` and accepts an optional bearer `apiKey`.
- Allow `baseUrl` to override both discovery and inference endpoints for Anthropic, Gemini, and OpenAI.
- Implement OpenCode and oMLX with `@ai-sdk/openai-compatible` (`createOpenCodeClient`, `createOmlxClient`) with `transformRequestBody` injecting `extraBody`; Ollama spreads `extraBody` at root and into `options` without forcing `think:false` (documented in `src/core/factory.ts`, 2026-08-17 rationale).
- Require non-empty `apiKey` in `createAIModel` for all keyed providers; oMLX uses a placeholder key for unauthenticated local servers.

## Consequences
- v2.0.0 breaking change for consumers calling the factory with the old config shape; documented in `CHANGELOG.md`.
- New OpenAI-compatible providers can be added by supplying a base URL and key without new SDK dependencies.
- `extraBody` injection is provider-specific (root vs. `options`), so callers must know the target backend.

## Scope/Files
`src/core/types.ts`, `src/core/factory.ts`, `src/core/providers/{openai,ollama,opencode,omlx,anthropic,gemini}.ts`, `src/core/providers/base-url.test.ts`, `src/react/ProviderKeyConfig.tsx`, `README.md`, `CHANGELOG.md`
