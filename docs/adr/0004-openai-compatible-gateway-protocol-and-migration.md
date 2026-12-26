# ADR-0004: OpenAI-Compatible Chat Completions as First Gateway Protocol Slice

## Status
Accepted

## Date
2026-12-13 (`45dbe05`)

## Context
A single gateway cannot immediately translate every provider's native request format. Existing consumers already use Vercel AI SDK models, and `docs/gateway-migration.md` tracks a per-application migration queue; some apps need streaming and tool calling, while embeddings and other modalities are out of scope.

## Decision
- Implement a Fetch-based `createWiseGatewayHandler` supporting only `GET .../healthz`, `GET .../models`, and `POST .../chat/completions` with OpenAI-compatible semantics; other paths return 404.
- Expose client helpers `createWiseGatewayModel(routeId, { baseURL, token })` (`@ai-sdk/openai-compatible`) and `listWiseGatewayModels({ baseURL, token })`; both use only the app-scoped token, never provider credentials.
- Authenticate before route resolution, map `body.model` (a Wise route ID) to an allow-listed upstream `baseURL` + `model` + keyring-resolved `apiKey`, forward the body with streaming pass-through, cap request bodies at 10 MiB in the Node adapter (`createWiseGatewayServer`), set `redirect: 'error'`, and redact upstream error bodies to generic messages.
- Keep direct `ProviderConfig` / `createAIModel` APIs available during migration; migrate apps one seam at a time and remove app-side provider keys only after live verification (`docs/gateway-migration.md`).

## Consequences
- OpenRouter, MLX Serve, Ollama-compatible, and OpenCode-compatible upstreams work immediately; native Anthropic/Gemini transports, embeddings, and image generation need explicit adapters.
- Clients cannot choose arbitrary upstream URLs or models; route metadata is controlled by Wise administrators.
- Failure codes are deliberately coarse (401/403/413/502/503) to avoid leaking credentials (inferred: error redaction also avoids echoing prompts/keys in upstream messages).

## Scope/Files
`src/gateway/index.ts`, `src/gateway/index.test.ts`, `src/gateway/service.ts`, `src/gateway/service.test.ts`, `src/gateway/server-entry.ts`, `README.md`, `docs/gateway-architecture.md`, `docs/gateway-migration.md`
