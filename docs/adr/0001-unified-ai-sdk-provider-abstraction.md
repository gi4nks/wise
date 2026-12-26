# ADR-0001: Unified Vercel AI SDK Provider Abstraction with Live Discovery and Cache

## Status
Accepted

## Date
2026-04-17 (initial implementation `dbe4c9c`; static fallbacks added 2026-04-18 in `c1c896b`)

## Context
Multiple gi4nks applications needed one API across several AI providers with dynamic model catalogs, reduced latency/rate-limit pressure, and compatibility with `generateText`/`streamText` from the `ai` package. Provider `/models` responses differ and external discovery can fail.

## Decision
- Expose `listModels`, `listAllModels`, and `createAIModel` in `src/core/factory.ts`, returning Vercel AI SDK `LanguageModel` instances; add `@gi4nks/wise` and `@gi4nks/wise/react` as separate public entry points.
- Discover models from provider APIs on demand, caching non-empty results in a process-local `TTLCache` (`modelCache`) keyed by `provider:JSON.stringify(config[provider])` with a 5-minute default TTL and optional `AbortSignal`. `listAllModels` uses `Promise.allSettled` so one failing provider does not hide others.
- For Anthropic, Gemini, and OpenAI, return a static fallback model list when discovery fails; Ollama, OpenCode, and oMLX return `[]`.
- Provide React integration (`WiseProvider`, `ModelSelector`, `ProviderKeyConfig`) on top of the core factory.

## Consequences
- Consumers share one model-discovery and client-creation seam; failures degrade to static lists or empty catalogs rather than throwing from `listModels`.
- Cache is per-process and keyed on full provider config, including secrets in the key string (inferred: simple memoization chosen over a persistent or key-scrubbed cache).
- Static fallback IDs may lag provider catalogs; gateway route catalogs supersede them during migration.

## Scope/Files
`src/core/factory.ts`, `src/core/types.ts`, `src/core/cache.ts`, `src/core/providers/*`, `src/react/*`, `src/index.ts`, `src/core/index.ts`, `GEMINI.md`
