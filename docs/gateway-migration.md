# Wise Gateway Application Migration

This is the tracked application migration queue for the Wise gateway. Provider keys must remain in each app's current secret store until that app's gateway route is deployed and verified. Remove an app-side provider key only in the same reviewed change that proves the app works through Wise.

## Current progress (2026-10-16)

- Canonical Wise now builds a gateway, host-keyring CLI, route-scoped app tokens, OpenAI-compatible streaming service, macOS LaunchAgent installer, and SSH target for Aristotele.
- A local Mac Keychain set/get/delete smoke test passed with a disposable credential that was removed.
- A packaged Wise CLI install was tested on Aristotele; remote `target` and route-list commands worked. Direct Keychain access from the SSH session failed with `User interaction is not allowed`. No real provider keys were written there. The Aristotele LaunchAgent must be started from its logged-in GUI user session and Keychain access verified before adding keys.
- Scriba code is migrated to the Wise Gateway client and app-token-scoped route discovery. Unit coverage verifies route filtering/parsing and safe 401 handling; Scriba type-check/build pass. Live Wise route/token configuration and deployment are still pending.

## Migration contract

For each application:

1. Add a Wise app token to that application's server-side secret store and configure its route ID/base URL.
2. Replace `createAIModel(provider, model, ProviderConfig)` at the server-side model factory seam with `createWiseGatewayModel(routeId, { baseURL, token })`.
3. Route model discovery through Wise's `/v1/models` catalog or a Wise server action; never send app tokens to browser code.
4. Verify generation and streaming, tool calls where used, cancellation, timeout behavior, structured output, and provider/model attribution.
5. Deploy and confirm live calls through Wise, then remove only the obsolete provider keys from that app's runtime config.
6. Record the app, deployment, tests, and removed environment variables below.

## Queue

| Status | Application | Current integration / migration seam | Notes |
|---|---|---|---|
| Todo | Drops | `src/app/actions/analysis.actions.ts`; `commons/wise/` vendored | Smallest first migration: OpenRouter text generation in one server action; verify timeout and retry behavior. |
| Todo | Homo | `src/lib/ai-factory.ts`, `src/app/actions/model-discovery.actions.ts`; `commons/wise/` vendored | Main multi-provider consumer. Migrate the factory once; preserve all existing `generateText`/`streamText` behavior and dynamic model selection. |
| Todo | Napoleon | `lib/llm/index.ts`, `(modules)/actions/ai.actions.ts`; `commons/wise/` vendored | Verify `generateObject`/structured output fallback and streaming before removing provider settings. |
| Code migrated; live setup pending | Scriba | `scriba/src/app/actions/ai.actions.ts`, `api/settings/models/route.ts`; `commons/wise/` vendored | All generation actions now share the Wise route model; settings discover app-authorized routes. Set server-side `WISE_GATEWAY_URL`, `WISE_APP_TOKEN`, and `WISE_DEFAULT_ROUTE`, verify a real generation, then deploy and remove obsolete provider keys from the Scriba runtime env. |
| Todo | Watson | `frontend/lib/ai-factory.ts`, `frontend/app/actions/model-discovery.actions.ts`; shared local package | Server actions should hold the app token; check any browser-facing provider settings first. |
| Todo | Master | `src/lib/ai/factory.ts`, `src/lib/db/actions/models.ts`; shared package | Migrate generation and model discovery; keep DB provider/model selection as route metadata. |
| Todo | PH | `src/ai/wise.ts`; registry package | Preserve OpenRouter and MLX-Serve selection and existing model discovery behavior. |
| Todo | Quincy | `lib/ai.ts`, `app/api/assistant/route.ts`; local package | Migrate the streaming assistant; keep project snapshot assembly in Quincy and provider secrets in Wise. |
| Todo | Lens | `src/ai/WiseProvider.ts`; registry/local package | Preserve stream handling and embeddings; embeddings are outside the initial chat gateway protocol and need a separate route/protocol before migration. |
| Todo | Mercure | `src/lib/wise.ts`; shared package | Ollama use is OpenAI-compatible only if its endpoint supports the chat-completions contract; verify live streaming/tool behavior. |
| Todo | Clive | `frontend/src/ai/runtime.ts`, `vendor/wise/`; Rust/desktop gateway also exists | Audit the existing Rust gateway and Tauri secret boundary first; avoid layering a second network hop without a clear owner. |
| Todo | Biblio | `src/frontend/vite-project/src/ai/runtime.ts`; registry package currently pinned to `^1.3.0` | Desktop/Tauri boundary: store Wise app token in the native host side and keep it out of the webview. Upgrade package source/version first. |
| Todo | Tecla | `src/ai/Provider.ts`; local package | CLI consumer; store its app token in a local OS credential store and preserve interactive streaming. |

## Package-copy reconciliation

Before broad app migration, replace or refresh independent Wise copies in HOMO, Drops, Napoleon, Scriba, and Clive. Prefer the canonical published package once the new CLI/server subpath has a release. Keep vendoring only where a deployment requires it, and pin all copies to the same source release. Confirm local package sources/versions for Watson, Quincy, Tecla, and other local-linked consumers at migration time; Biblio must move from its older registry version.

## Host rollout

Mac and Aristotele are independent Wise installations. Both hosts currently run macOS, so configure their independent Keychains and route files separately with the same CLI. Do not sync vault contents. On Aristotele, first verify Keychain access under the exact SSH/launchd session that will run Wise; then install Wise for the intended user, add launchd supervision, and expose it only on the private application network. Per-app tokens are distinct and independently revocable on each host.
