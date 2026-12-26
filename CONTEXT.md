# Wise Context

`@gi4nks/wise` is a shared TypeScript library for unified multi-provider AI access plus an opt-in host-local gateway that centralizes credentials. Consumer migration queue and seams are tracked in `docs/gateway-migration.md` (Drops, Homo, Napoleon, Scriba, Mercure, Clive, and others); `docs/architecture-review-2026-12-26.md` records the I1–I13 audit.

## Architecture

- **Entry points** (`package.json`, `tsup.config.ts`): `.` core (`src/index.ts`), `./react` (`src/react/index.ts`), `./gateway` (`src/gateway/index.ts`), `./gateway/server` (`src/gateway/server-entry.ts`), `bin: wise` (`src/cli.ts`). Built with tsup (CJS, ESM, DTS, `sourcemap: true` on all five targets; React external; CLI CJS only).
- **`src/core/`**: `types.ts` (`ProviderName`: anthropic, gemini, ollama, omlx, openai, opencode; `ProviderConfig`, `ModelInfo`, `WiseConfig`, `ListModelsOptions`); `factory.ts` (`listModels`, `listAllModels` via `Promise.allSettled`, `createAIModel` returning Vercel AI SDK `LanguageModel`, hashed cache keys + secret redaction); `cache.ts` (bounded LRU `TTLCache`, default 5 min TTL).
- **`src/core/providers/`**: one `listModels` + `createClient` pair per provider over `@ai-sdk/*`, `ai-sdk-ollama`, `@ai-sdk/openai-compatible`. Anthropic/Gemini/OpenAI fall back to static lists on discovery failure; Ollama/OpenCode/oMLX return `[]`. Ollama and `/api/tags` accept optional bearer `apiKey`.
- **`src/react/`**: `WiseProvider` context (`initialConfig` snapshot, `updateConfig`, models, loading/error, refresh, auto-discovery), `ModelSelector` (groups models by provider, optional provider filter, hardcoded Italian UI), `ProviderKeyConfig` (legacy browser-visible direct-key form, per-provider Test via `listModels`, DaisyUI classes).
- **`src/gateway/`**: `config.ts` (v2 `gateway.json`, deep Zod validation, frozen snapshots, `(dev, ino, size, mtimeMs)` stat, O(1) SHA-256 app-token index, atomic `0600` write / `0700` dir with fsync); `credential-store.ts` (`@napi-rs/keyring`, service `com.gi4nks.wise.provider`); `errors.ts` (typed 400/403/413/502/503); `index.ts` (`createWiseGatewayModel`, `listWiseGatewayModels`, Fetch `createWiseGatewayHandler` with required `authorizeRoute`, exact paths, strict `Bearer`, `assertWiseEgressAllowed`/`createWiseEgressValidator`); `service.ts` / `server-entry.ts` (Node `http` adapter, live config reload on stat change or SIGHUP with fail-closed 503, 10 MiB body cap, streaming pass-through with upstream abort/drain, default `127.0.0.1:3917`, SIGINT/SIGTERM shutdown drain deadline).
- **`src/cli.ts`**: key, route, app-token, gateway, service and target commands; serialized config mutations via lockfile/`flock`; macOS GUI LaunchAgent installer; `wise --target aristotele` SSH delegation; exported `runCli` for tests.
- **Persistence**: provider secrets in host OS keyring (macOS Keychain / Linux Secret Service); route metadata and token digests in `$WISE_CONFIG_DIR/gateway.json` (default `~/.config/wise/gateway.json`); LaunchAgent plist in `~/Library/LaunchAgents/`. No database.
- **Execution/deploy**: GitHub Actions lint/test/build + semantic-release to npmjs.org with provenance; local `make install|build|test|lint|link`; gateway runs via CLI or macOS LaunchAgent.

## Shared Helpers

Reuse before adding primitives: `TTLCache`/`modelCache` (`src/core/cache.ts`), `ProviderName`/`ModelInfo`/`ProviderConfig` (`src/core/types.ts`), `listModels`/`listAllModels`/`createAIModel` (`src/core/factory.ts`), `createOpenAICompatible` adapters (`src/core/providers/opencode.ts`, `omlx.ts`, `src/gateway/index.ts`), `createWiseGatewayHandler`/`createWiseGatewayServer` (`src/gateway/`), `wiseGatewayErrorResponse` (`src/gateway/errors.ts`), `WiseCredentialStore`, `loadWiseConfigSnapshot`/`readWiseConfig`/`writeWiseConfig`, `statWiseConfig`/`sameWiseConfigStat`, `hashAppToken`/`hasAppToken`/`appCanUseRoute`/`appRoutes`/`indexAppTokens`, `validateRouteId`/`validateBaseURL`, `assertWiseEgressAllowed`/`createWiseEgressValidator`.

## Domain Invariants

- Provider secrets resolve only inside the gateway via OS keyring (`provider:account`), never in `/models`, errors, or logs; missing credentials return local 503 before any upstream fetch (`requiresCredential: false` opts out) and keyring/upstream failures are redacted to generic 401/403/413/502/503.
- `gateway.json` v2 stores SHA-256 app-token digests and route metadata only; plaintext tokens and provider keys are never persisted there. Tokens (`wise_` + 32 random bytes) are shown once.
- Authentication precedes route resolution; the client `model` is a Wise route ID (`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`), never an arbitrary upstream URL/model; `/models` lists only routes allowed for the token. Embedders must supply `authorizeRoute`; paths are exact (`/v1/...` or root `/healthz`, `/models`, `/chat/completions`).
- Route base URLs are http(s) without embedded credentials, query, or fragment; upstream fetch sets `redirect: 'error'`; request bodies are capped at 10 MiB; per-route egress policies (`httpsOnly`, `allowLoopback`, `allowPrivateHosts`, `allowedHosts`) are re-checked at runtime, blocking private/metadata hosts by default.
- Live config reload fails closed on malformed config (503) and never serves a stale snapshot. App tokens and provider keys are server-side secrets; browser code must never receive them. Gateway binds to loopback by default; remote exposure requires a private network/TLS.
- Mac and Aristotele have independent keyrings and configs with no automatic key sync; `--target aristotele` runs `wise` over SSH without transferring vault contents. **Unverified gap:** real macOS Keychain unlock and GUI-domain LaunchAgent credential access on Aristotele require manual GUI verification; tests mock `@napi-rs/keyring` and `launchctl`.

## ADR Index

- [ADR-0001](docs/adr/0001-unified-ai-sdk-provider-abstraction.md): Vercel AI SDK abstraction, live discovery, TTL cache, static fallbacks.
- [ADR-0002](docs/adr/0002-provider-config-and-openai-compatible-adapters.md): `ProviderConfig` contract, configurable endpoints, `extraBody`, OpenAI-compatible providers.
- [ADR-0003](docs/adr/0003-host-credential-boundary-and-gateway-config.md): OS keyring, `gateway.json` v2 schema, app-token auth and route allow-lists.
- [ADR-0004](docs/adr/0004-openai-compatible-gateway-protocol-and-migration.md): Chat-completions-only protocol slice and incremental consumer migration.
- [ADR-0005](docs/adr/0005-macos-launchd-and-ssh-target-administration.md): macOS GUI LaunchAgent deployment and SSH administration of independent hosts.
- [ADR-0006](docs/adr/0006-multi-entry-build-and-trusted-publishing.md): tsup multi-entry packaging, sourcemaps, semantic-release, npm trusted publishing.
- [ADR-0007](docs/adr/0007-gateway-v1-base-url-convention.md): `/v1` baseURL convention for gateway clients and app config.
- [ADR-0008](docs/adr/0008-react-initialconfig-snapshot-semantics.md): `WiseProvider` `initialConfig` snapshot and config ownership.
- [ADR-0009](docs/adr/0009-ollama-extrabody-and-think-policy.md): Ollama dual `extraBody` injection and caller-controlled `think`.
- [ADR-0010](docs/adr/0010-react-localization-and-legacy-provider-key-config-seam.md): Hardcoded Italian UI and legacy `ProviderKeyConfig` deprecation seam.
