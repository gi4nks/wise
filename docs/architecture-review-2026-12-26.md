# Architecture Review — `@gi4nks/wise` (2026-12-26)

Scope: read-only review of the current codebase, configuration, docs and git history at `e1f01c0` (plus untracked flow-managed `PLAN.md`/`PROGRESS.md`). Sections 1–3 below are verified from the files listed in T1, with gateway/CLI spot-checks to validate ADR claims; deeper issue analysis and improvement roadmap are deferred to later sections. `AGENTS.md` is absent in this repository (verified via file lookup).

## 1. Context & ADR alignment

Baseline documents: `CONTEXT.md:1-36`, `README.md:1-127`, `CHANGELOG.md:1-102`, `.flow.toml:1-45`, `package.json:1-121`, `tsup.config.ts:1-47`, `tsconfig.json:1-33`, `.github/workflows/release.yml:1-44`, `Makefile:1-31`, `docs/gateway-migration.md:1-47`. All six ADRs (`docs/adr/0001..0006`) have status `Accepted`; flags below distinguish literal implementation fidelity from partial violations, stale details, and undocumented decisions.

| ADR / decision | Flag | Verified evidence and delta |
|---|---|---|
| **ADR-0001** Unified AI SDK abstraction, live discovery, TTL cache, static fallbacks | **Aligned / partially violated** | `src/core/factory.ts:22-94` (`listModels`), `:96-106` (`listAllModels` via `Promise.allSettled`), `:108-161` (`createAIModel` → `LanguageModel`); `src/core/cache.ts:6-38` (`TTLCache`, default 5 min at `factory.ts:90`); static fallbacks for Anthropic/Gemini/OpenAI at `src/core/providers/{anthropic.ts:32-40,gemini.ts:38-46,openai.ts:33-40}`, `[]` for Ollama/OpenCode/oMLX (`ollama.ts:15-29`, `opencode.ts:30-32`, `omlx.ts:30-32`). Partial violation of the credential boundary in `CONTEXT.md:22-23`: the cache key embeds the raw provider config including `apiKey` (`factory.ts:27`), and `factory.ts:85` logs raw `error` objects via `console.error`, while Gemini discovery puts the key in the URL (`gemini.ts:14`). ADR-0001:20 itself marks the secret-bearing key as an inferred consequence. |
| **ADR-0001** Static fallback model catalogs | **Obsolete (in practice)** | `anthropic.ts:34-39` (`claude-3-5-haiku-20241022`, `claude-3-opus-20240229`), `gemini.ts:40-45` (`gemini-1.5-pro`, `gemini-1.5-flash`), `openai.ts:35-39` (`o1-preview`) are stale 2024–2025 IDs; ADR-0001:21 acknowledges that fallbacks lag live catalogs and `docs/gateway-migration.md:39-47` shifts catalog ownership to Wise routes. |
| **ADR-0002** Per-provider `ProviderConfig`, configurable endpoints, OpenAI-compatible adapters | **Aligned / partially violated** | `src/core/types.ts:1-27` (union fields `apiKey`, `baseUrl?`, `extraBody?`; Ollama default `http://localhost:11434` + optional bearer key); `factory.ts:35-83`, `:108-158` (key guards; `extraBody` root + `options` for Ollama at `:125-134`, `transformRequestBody` for OpenCode/oMLX at `opencode.ts:35-45`, `omlx.ts:35-45`); base URL override tests at `src/core/providers/base-url.test.ts:23-85`. Deltas: `src/core/index.ts:4-8` does **not** re-export `./providers/openai` although ADR-0002:24 lists it in scope; `src/react/ProviderKeyConfig.tsx:16-36` declares `omlx` in defaults/test status but renders no oMLX card (`:52-288`) and no `baseUrl` inputs for Anthropic/Gemini/OpenAI despite ADR-0002:24 citing this file. `CHANGELOG.md:16-26` and `:41-52` both claim `# 2.0.0` with different compare bases, a documentation drift vs ADR-0002:19. |
| **ADR-0003** Host OS credential store and app-token-scoped `gateway.json` v2 | **Aligned** | `src/gateway/credential-store.ts:10-26` (`@napi-rs/keyring`, service `com.gi4nks.wise.provider`, account `provider:account`); `src/gateway/config.ts:13-17` (`version: 2`, `routes`, `appTokens` hashes + route allow-lists), `:19-25` (`WISE_CONFIG_DIR` or `~/.config/wise/gateway.json`), `:44-52` (atomic temp+rename, `0700`/`0600`), `:54-68` (`wise_` + 32 random bytes, SHA-256, `timingSafeEqual`), `:84-98` (`validateRouteId`, `validateBaseURL`); `src/cli.ts:74-106` (hidden interactive secret entry), `:171-251` (key/route/app-token commands). No plaintext keys or tokens in config. |
| **ADR-0004** OpenAI-compatible chat-completions gateway protocol slice and migration | **Aligned** | `src/gateway/index.ts:19-37` (`listWiseGatewayModels`), `:43-56` (`createWiseGatewayModel` via `createOpenAICompatible`), `:81-169` (`createWiseGatewayHandler`: `/healthz` `:86-88`, `/models` `:89,106-109`, `/chat/completions` `:90,111-164`, 404 otherwise `:91-93`; auth at `:95-104` precedes route resolution `:124-135`; `redirect: 'error'` `:150`; redacted upstream error `:157-163`). `src/gateway/service.ts:6-22` (10 MiB cap → 413 at `:86`), `:24-41` (streaming pass-through). `docs/gateway-migration.md:1-47` tracks one-seam-at-a-time migration; `README.md:22-37` documents the client contract. |
| **ADR-0005** macOS GUI LaunchAgent and SSH target administration | **Aligned** | `src/gateway/service.ts:103-104` (`127.0.0.1:3917` default, `WISE_GATEWAY_HOST`/`PORT` overrides); `src/cli.ts:130-163` (macOS-only check `:131`, `~/Library/LaunchAgents/com.gi4nks.wise.gateway.plist` `:114-116,151-154`, `RunAtLoad`/`KeepAlive` `:145`, `gui/<uid>` `bootout`/`bootstrap`/`kickstart` `:155-158`); `src/cli.ts:22-44` (`--target aristotele` / `WISE_TARGET`, shell-quoted args, `HostKeyAlias=aristotele`, nvm Node selection, no vault transfer). Matches the Aristotele Keychain incident in `docs/gateway-migration.md:10`. |
| **ADR-0006** Multi-entry tsup packaging and trusted npm publishing | **Aligned / partially violated** | Five build targets in `tsup.config.ts:3-47` (`index`, `react/index`, `gateway/index`, `gateway/server-entry`, `cli` CJS-only) matching `package.json:5-32` exports/bin; strict `tsconfig.json:14-29` with optional React peers (`package.json:87-98`); `.github/workflows/release.yml:1-44` runs `npm install`, `lint`, `test`, `build`, `npx semantic-release` on `main` with `id-token: write` (`:14`) and `publishConfig.provenance: true` / `registry.npmjs.org` (`package.json:39-43`). Partial violation: `CONTEXT.md:7` and ADR-0006:13 claim sourcemaps across targets, but `sourcemap: true` is set only for the root entry (`tsup.config.ts:11`). `package.json:3` is `2.2.0` while `CHANGELOG.md:1-6` still has only `# Unreleased` entries. |

**Undocumented or under-documented decisions (not in ADR-0001..0006):**

- **Ollama `think` semantics and dual `extraBody` injection** (`src/core/factory.ts:125-134`, inline 2026-08-17 rationale): root spread plus `options` spread for backward compatibility, deliberately not forcing `think:false`. Mentioned only in a code comment and briefly in ADR-0002:15, no dedicated ADR.
- **React UI localization and styling contract**: hardcoded Italian strings (`ModelSelector.tsx:38,45,61`, `ProviderKeyConfig.tsx:285`) and DaisyUI classes (`ModelSelector.tsx:36,51`, `ProviderKeyConfig.tsx:53-287`), despite `tsconfig.json:8` including DOM libs and no i18n layer; ADR-0001:16 only states that React integration exists.
- **React config prop semantics**: `WiseProvider` snapshots `initialConfig` into `useState` (`WiseProvider.tsx:32`), so later prop updates are ignored; `useEffect` auto-discovery carries an explicit `eslint-disable-next-line react-hooks/set-state-in-effect` (`WiseProvider.tsx:60-64`). No documented ownership rule for config updates.
- **Gateway client `/v1` base URL contract**: `createWiseGatewayModel` and `listWiseGatewayModels` concatenate `/chat/completions` and `/models` directly onto a caller-supplied `baseURL` (`src/gateway/index.ts:24,52,137`), requiring the app env to include `/v1` (`README.md:30`, `docs/gateway-migration.md:42`) without validation or normalization; no ADR records this convention.
- **Local flow workflow guardrails**: `.flow.toml:1-45` (`workflow = "local"`, `profile = "local-fast"`, context caps `max_lines = 100`, `max_tokens = 2000`, `max_rule_tokens = 400`, auto-branch/no-ff merge) governs development but is not reflected in ADR-0006's release/deploy narrative.
- **Legacy direct-key React component vs gateway boundary**: `ProviderKeyConfig.tsx` remains a public `@gi4nks/wise/react` export (`src/react/index.ts:3`, `README.md:92`) that collects provider API keys in browser-visible component state; `CONTEXT.md:10` and `README.md:5` call it legacy for migration, but no ADR defines its deprecation/removal seam.

## 2. Architecture map (verified file:line evidence)

### 2.1 Entry points and package surface

| Entry | Source | Built artifact / consumer contract |
|---|---|---|
| `.` (core) | `src/index.ts:1` → `src/core/index.ts:1-8` | `dist/index.{js,mjs,d.ts}` (`package.json:11-16`, `tsup.config.ts:4-14`) |
| `./react` | `src/react/index.ts:1-3` | `dist/react/index.{js,mjs,d.ts}` (`package.json:17-21`, `tsup.config.ts:15-23`) |
| `./gateway` (client + Fetch handler) | `src/gateway/index.ts:1-169` | `dist/gateway/index.{js,mjs,d.ts}` (`package.json:22-26`, `tsup.config.ts:24-31`) |
| `./gateway/server` (Node server adapter) | `src/gateway/server-entry.ts:1-3` | `dist/gateway-server/index.{js,mjs,d.ts}` (`package.json:27-31`, `tsup.config.ts:32-39`) |
| `bin: wise` (CLI) | `src/cli.ts:1-303` | `dist/cli.js`, CJS only (`package.json:8-10`, `tsup.config.ts:40-46`) |

### 2.2 Core modules (`src/core/*`)

- **`types.ts:1-27`**: `ProviderName` (`anthropic`, `gemini`, `ollama`, `omlx`, `openai`, `opencode`), `ModelInfo`, `ProviderConfig` (per-provider optional objects with `apiKey`, `baseUrl?`, `extraBody?`), `ListModelsOptions` (`ttl?`, `signal?`), `WiseConfig` (`defaultProvider?`, `defaultModel?`).
- **`cache.ts:1-38`**: generic `TTLCache<T>` (`get` with expiry deletion `:9-19`, `set`, `invalidate`, `invalidateAll`) and process-global `modelCache = new TTLCache<ModelInfo[]>()` (`:38`).
- **`factory.ts:22-161`**: `listModels` builds `cacheKey = '${provider}:${JSON.stringify(config[provider])}'` (`:27`), dispatches to provider `listModels` helpers (`:34-83`), catches errors with `console.error` and returns `[]` (`:84-87`), caches only non-empty results with default 5 min TTL (`:89-91`); `listAllModels` fans out with `Promise.allSettled` and flattens fulfilled values (`:96-106`); `createAIModel` enforces required keys for keyed providers and returns Vercel AI SDK `LanguageModel` (`:108-161`).
- **`providers/*`** — one `listModels` + `createClient` pair each:
  - `anthropic.ts:4-48`: `GET {baseUrl ?? https://api.anthropic.com/v1}/models` with `x-api-key`, static fallback; `createAnthropic`.
  - `gemini.ts:4-54`: `GET {baseUrl ?? https://generativelanguage.googleapis.com/v1beta}/models?key=...`, filters `generateContent`, static fallback; `createGoogleGenerativeAI`.
  - `openai.ts:4-48`: `GET {baseUrl ?? https://api.openai.com/v1}/models` with Bearer key, static fallback; `createOpenAI` (internal only — not exported by `src/core/index.ts`).
  - `ollama.ts:4-37`: `GET {baseUrl ?? http://localhost:11434}/api/tags`, optional `Authorization: Bearer`, returns `[]` on error; `createOllama` with optional `apiKey`.
  - `opencode.ts:4-45`: `GET {baseUrl ?? https://opencode.ai/zen/v1}/models`, returns `[]` on error; `createOpenAICompatible({ name: 'opencode', transformRequestBody })`.
  - `omlx.ts:4-45`: `GET {baseUrl ?? http://localhost:8000/v1}/models`, returns `[]` on error; `createOpenAICompatible({ name: 'omlx', transformRequestBody })`.
- **Core tests**: `src/core/cache.test.ts:1-43`, `factory.test.ts:1-84`, `providers/base-url.test.ts:1-86`, `providers/ollama.test.ts:1-31`.

### 2.3 React modules (`src/react/*`)

- **`WiseProvider.tsx:25-88`**: context holding `{ config, updateConfig, models, isLoading, error, refreshModels }`; `useState(initialConfig)` (`:32`), `updateConfig` patches config and resets loading/error (`:37-41`), `loadModels` calls `listAllModels(config)` (`:43-52`), `refreshModels` (`:54-58`), auto-load in `useEffect` (`:60-64`), `useWise` guard throwing outside provider (`:82-88`).
- **`ModelSelector.tsx:12-77`**: consumes `useWise`; groups models by `provider` with optional `providers?: ProviderName[]` allow-list (`:20-32`); loading spinner / error states when no models (`:34-47`); `<select>` with `<optgroup>` per provider and `onChange(modelId, provider)` lookup (`:49-76`).
- **`ProviderKeyConfig.tsx:11-289`**: legacy direct-key settings form with DaisyUI cards for OpenAI (`:54-94`), Anthropic (`:96-136`), Gemini (`:138-178`), Ollama base URL (`:180-220`), OpenCode key + base URL (`:222-279`), and a save button invoking `onSave?.(config)` (`:281-286`); `handleTest` calls `listModels(provider, config)` and sets `success`/`error` badge by non-empty result (`:38-50`).

### 2.4 Gateway, CLI, persistence and build/execution

- **Gateway config/credentials**: `src/gateway/config.ts:19-25` path resolution, `:27-42` v2 parsing with `ENOENT` → empty config, `:44-52` atomic write, `:54-82` token create/hash/constant-time lookup/allow-list helpers, `:84-98` route ID and base URL validators; `src/gateway/credential-store.ts:10-26` `@napi-rs/keyring` wrapper.
- **Gateway runtime**: `src/gateway/index.ts:81-169` Fetch handler; `src/gateway/service.ts:43-92` Node `http` adapter (request body cap `:6-22`, abort propagation `:63-67`, streaming reader→`ServerResponse` drain loop `:24-41`, error mapping `:83-90`); `:94-113` `startWiseGateway` (loopback `127.0.0.1:3917` default); `src/gateway/server-entry.ts:1-3` re-exports config, credentials, service.
- **CLI**: `src/cli.ts:22-44` target delegation; `:46-67,283-297` usage/help; `:74-106` hidden TTY secret prompt; `:114-163` macOS LaunchAgent installer; `:165-282` `key`, `route`, `app-token`, `gateway`, `service`, `target` commands; `:300-303` top-level error handler.
- **End-to-end flows**:
  1. *Direct discovery/inference*: `listAllModels(config, options)` → `Promise.allSettled(listModels(p, config, options))` → cache hit or provider `fetch` → static fallback / `[]` → `createAIModel(provider, modelId, config)` → AI SDK `generateText`/`streamText` in the consumer (`README.md:39-87`).
  2. *React settings UI*: `WiseProvider` → `listAllModels` → `ModelSelector`; `ProviderKeyConfig` test → `listModels` → `onSave` hands `ProviderConfig` back to the host app (`README.md:89-116`); this is the pre-gateway direct-key path.
  3. *Gateway provisioning and calls*: `wise key set` (keyring) + `wise route set` / `wise app-token create` (`gateway.json`) → `wise gateway start` or GUI LaunchAgent → app `createWiseGatewayModel(routeId, { baseURL, token })` / `listWiseGatewayModels` → `POST .../chat/completions` with `Bearer <app token>` → auth (`hasAppToken`) → `appCanUseRoute` → `resolveRoute` + `credentials.get(provider, account)` → upstream `POST {route.baseURL}/chat/completions` with replaced `model: route.model` and `Bearer <provider key>`, `redirect: 'error'`, streaming pass-through (`README.md:22-37`, `docs/gateway-migration.md:19-27`, `src/gateway/*`).
- **Dependencies**: runtime `@ai-sdk/{anthropic,google,openai,openai-compatible}`, `ai`, `ai-sdk-ollama`, `@napi-rs/keyring`, `zod` (`package.json:77-86`); optional `react`/`react-dom` peers (`:87-98`); dev `tsup`, `typescript`, `vitest`, `eslint`, `semantic-release` plugins (`:99-120`).
- **Persistence**: process-local `modelCache` (`src/core/cache.ts:38`); `$WISE_CONFIG_DIR/gateway.json` default `~/.config/wise/gateway.json` (`src/gateway/config.ts:19-25`); OS keyring (`src/gateway/credential-store.ts:10-26`); macOS `~/Library/LaunchAgents/com.gi4nks.wise.gateway.plist` (`src/cli.ts:114-116`). No database (`CONTEXT.md:13`).
- **Execution/release**: `make install|build|lint|test|link` (`Makefile:1-31`); GitHub Actions on `main` runs lint/test/build + `npx semantic-release` publishing to npmjs.org with provenance (`.github/workflows/release.yml:1-44`, `package.json:39-69`); gateway served by `wise gateway start` or launchd (`docs/gateway-migration.md:14`, `CONTEXT.md:14`).

## 3. Verified strengths

1. **Single provider seam with uniform `LanguageModel` output**: `src/core/types.ts:1-27` + `src/core/factory.ts:22-161` collapse six SDK-specific providers behind `listModels`/`listAllModels`/`createAIModel`, with consistent `ModelInfo` normalization across every `src/core/providers/*.ts` and a typed `ProviderConfig` discriminated object (`types.ts:10-17`).
2. **Per-provider failure isolation and graceful degradation**: `listAllModels` uses `Promise.allSettled` (`factory.ts:101-105`), so a broken provider never hides others; Anthropic/Gemini/OpenAI degrade to static lists (`anthropic.ts:32-40`, `gemini.ts:38-46`, `openai.ts:33-40`), local/OpenAI-compatible providers to `[]` (`ollama.ts:26-29`, `opencode.ts:30-32`, `omlx.ts:30-32`), verified by `src/core/factory.test.ts:48-59`.
3. **Bounded process-local caching with explicit invalidation**: `TTLCache` expires entries on read (`cache.ts:13-16`) and offers `invalidate`/`invalidateAll` (`:28-34`), used by `listModels` with configurable TTL and a 5-minute default (`factory.ts:27-29,89-91`); cache tests cover expiry and invalidation (`cache.test.ts:20-42`).
4. **Real credential boundary on the gateway host**: provider secrets live only in the OS keyring under `com.gi4nks.wise.provider` / `provider:account` (`credential-store.ts:10-26`), are entered via a hidden TTY prompt (`cli.ts:74-106`), and are resolved inside `resolveRoute` only during chat completions (`service.ts:53-58`, `gateway/index.ts:137-141`); `gateway.json` stores only SHA-256 app-token digests and route metadata (`config.ts:13-17,54-60`), verified by constant-time comparison (`:62-68`).
5. **Auth-before-route-resolution plus tight routing contract**: `createWiseGatewayHandler` returns 404 for unexpected paths (`gateway/index.ts:86-93`), authenticates before resolving any route (`:95-104` vs `:124-135`), binds `body.model` to an allow-listed Wise route ID via `appCanUseRoute` (`:120-126`, `config.ts:74-77`), and validates IDs/URLs on write (`config.ts:84-98`); clients cannot supply arbitrary upstream URLs.
6. **Upstream request hardening and error redaction**: `redirect: 'error'` (`gateway/index.ts:150`), request `AbortSignal` propagation to upstream (`:149`, `service.ts:63-67`), 10 MiB body cap with 413 response (`service.ts:6-22,86`), allow-listed forwarded response headers (`gateway/index.ts:152-156`), streaming pass-through via `sendResponse` (`service.ts:24-41`), and generic upstream error bodies (`gateway/index.ts:157-167`).
7. **Atomic config writes with restrictive permissions**: `writeWiseConfig` creates `0700` directory, writes a `0600` temp file and renames it into place (`config.ts:44-52`), avoiding partial JSON on crash; missing config is handled as an empty v2 config (`:39`).
8. **Multi-entry packaging with automated quality gates**: five tsup entries cover library/React/gateway/server/CLI (`tsup.config.ts:3-47`, `package.json:11-32`), strict TypeScript (`tsconfig.json:14-29`) with optional React peers (`package.json:87-98`), and CI enforces `lint`, `test` and `build` before semantic-release with npm provenance (`.github/workflows/release.yml:29-44`, `package.json:39-43`). Unit tests exist for cache, factory, base URLs, Ollama auth, gateway config/handler/service.

## 4. Issues, bugs & technical debt (severity-ordered)

Labels: **VERIFIED** = directly established from file:line evidence or `git log`/`git show`; **INFERRED** = consequence that depends on deployment/runtime conditions not reproduced here. All gateway and CLI code entered the tree in one commit `45dbe05` ("feat: commit pending gateway, ollama provider and docs updates", 2026-12-13) with no subsequent gateway fixes in `git log -- src/gateway src/cli.ts`.

### Critical / High

**I1. Gateway snapshots `gateway.json` once at boot; revocations and route changes never take effect in a running service** — **VERIFIED** (impact: **INFERRED** for live deployments, direct from code for behavior)
- Evidence: `src/gateway/service.ts:101-102` (`const config = options.config ?? await readWiseConfig()` once, passed to `createWiseGatewayServer`); `service.ts:49-58` closes over `options.config` for `authenticate` (`hasAppToken`), `authorizeRoute` (`appCanUseRoute`), `listRoutes` (`appRoutes`) and `resolveRoute` (`options.config.routes[routeId]`); `src/cli.ts:252-263` (`gateway start` keeps that server alive until SIGINT/SIGTERM); `cli.ts:114-163` (LaunchAgent only bootstraps/kickstarts during `service install`, not after CLI `app-token revoke` / `route remove` / `key remove`).
- Impact: `wise app-token revoke` (`cli.ts:243-251`), `wise route remove` (`:220-228`) and `wise key remove` (`:179-185`) do not affect an already-running gateway; a revoked token keeps authorizing inference and a removed route keeps forwarding until the process is manually restarted. `docs/gateway-architecture.md:19` promises app-scoped allow-lists, so this is a security-control gap, not merely a convenience bug.
- Effort: Medium. Trade-off: re-reading config per request (or on mtime/`SIGHUP` with atomic swap) adds a small disk read and requires handling malformed config without an auth bypass; caching by file inode/mtime preserves throughput but adds staleness of one poll interval.

**I2. Direct-key discovery embeds raw provider credentials in cache keys and error logs** — **VERIFIED** (downstream log exposure **INFERRED**)
- Evidence: `src/core/factory.ts:27` (`cacheKey = '${provider}:${JSON.stringify(config[provider])}'` includes `apiKey`); `factory.ts:84-87` (`console.error('Error listing models for ${provider}:', error)` logs raw `Error` objects); `src/core/providers/gemini.ts:14` (key embedded in request URL `${base}/models?key=${apiKey}`, so fetch errors/stack traces can include it); `src/core/cache.ts:7,21-26` stores that secret-bearing key in a process-global `Map` (`cache.ts:38`).
- Impact: secrets can reach host application stdout/log aggregation or crash reports, contradicting `CONTEXT.md:22-23` (credential boundary); ADR-0001:20 already notes the inferred consequence.
- Effort: Low–Medium. Trade-off: hashing/salting the cache key avoids plaintext secrets in memory but still requires redacting `console.error`/URLs; removing logging entirely hurts debuggability, so structured redaction is preferable.

### Medium-High

**I3. Missing keyring entry silently forwards an unauthenticated upstream request instead of failing locally** — **VERIFIED** (operational impact **INFERRED**)
- Evidence: `src/gateway/service.ts:56-57` (`const apiKey = await credentials.get(...); return { ..., apiKey: apiKey ?? undefined }`); `src/gateway/index.ts:141` (`if (route.apiKey) upstreamHeaders.set('authorization', ...)`); `src/gateway/index.ts:127-132` (only *thrown* credential-store errors map to 503 `'Wise credential store unavailable'`); `src/cli.ts:186-197` (`key status` calls `credentialStore.get` without catch, so one keyring error aborts the whole status command).
- Impact: when a provider key is missing or deleted (`wise key remove`), the gateway still calls the upstream and returns the upstream's 401/403 through `gateway/index.ts:157-163`, giving app operators no local signal that Wise's Keychain entry is missing; conversely a keyring outage makes `wise key status` fail ungracefully.
- Effort: Low. Trade-off: returning 503 on `apiKey === null` makes misconfiguration explicit but means routes whose upstream genuinely needs no key must be modeled explicitly (e.g. `credentialAccount: ''` or a `requiresCredential` flag).

**I4. Admin-configured `route.baseURL` is not re-validated at runtime; no egress allow-list, though redirects are blocked** — **VERIFIED** (SSRF/credential-exfiltration impact **INFERRED**, requires config-write or keyring compromise)
- Evidence: `src/gateway/config.ts:27-42` (`readWiseConfig` validates only `version === 2` and that `routes`/`appTokens` are objects); `src/gateway/config.ts:92-98` (`validateBaseURL` permits any `http:`/`https:` host including loopback, RFC1918 and link-local metadata addresses; called only by CLI `route set` at `src/cli.ts:204`); `src/gateway/index.ts:137-151` (concatenates `/chat/completions` onto caller-supplied `route.baseURL` and sends `route.apiKey` as Bearer; `redirect: 'error'` at `:150`); `src/gateway/index.ts:72-74` (`resolveRoute` option can return any baseURL); `src/gateway/service.ts:76` (builds `Request` URL from untrusted `incoming.headers.host`).
- Impact: `redirect: 'error'` verifiedly blocks redirect-based SSRF, but if `gateway.json` is edited or a custom `resolveRoute` is supplied, provider secrets can be sent to an arbitrary HTTP or internal endpoint; plaintext `http:` is accepted, exposing the Bearer key on the wire. This is a deliberate admin-trust boundary in `docs/gateway-architecture.md:9-11`, not a client-reachable hole, but lacks defense-in-depth.
- Effort: Medium. Trade-off: an egress allow-list / HTTPS-only policy reduces SSRF and cleartext credential leakage but breaks local Ollama/oMLX and private-IP OpenAI-compatible upstreams documented in `docs/gateway-architecture.md:10`; make it opt-in per route or enforce HTTPS only for non-loopback hosts.

**I5. CLI config mutations race on read-modify-write and atomic writes lack durability guarantees** — **VERIFIED** (lost-update/durability impact **INFERRED**)
- Evidence: `src/cli.ts:206-208`, `:222-225`, `:231-239`, `:245-248` (all `readWiseConfig()` → mutate → `writeWiseConfig()` with no lock, CAS or file-version check); `src/gateway/config.ts:44-52` (`mkdir`/`chmod 0700`, temp `${path}.${process.pid}.tmp` with `0600`, `rename`; no `fsync` on temp file or parent directory); `config.ts:27-40` (shallow validation: malformed `appTokens[id].hash` or `routes[id]` shapes pass and later throw inside `matchingApp` at `config.ts:63-67`, which `service.ts:83-90` misreports as 400 `'Invalid request'`).
- Impact: concurrent CLI commands (e.g. two `route set` or `app-token create` invocations, or CLI during LaunchAgent operation) can silently overwrite each other's changes; power loss shortly after `rename` can leave an empty/corrupt `gateway.json`.
- Effort: Medium. Trade-off: file locking (`flock`/lockfile) and `fsync` add syscalls and platform-specific code; deep schema validation (Zod is already a runtime dependency, `package.json:86`) adds startup cost but makes corrupt config fail fast with a clear 503 instead of a 400.

**I6. Streaming response/drain handling can hang or leak upstream streams on client disconnect** — **VERIFIED** (resource leak **INFERRED** under network failure)
- Evidence: `src/gateway/service.ts:24-41` (`sendResponse` calls `target.write` and awaits `target.once('drain', resolve)` with no error/close listener; `finally` calls `reader.releaseLock()` but never `reader.cancel()` on failure); `service.ts:63-67` (`outgoing.on('close', ...)` aborts `abortController` only if `!outgoing.writableEnded`); `service.ts:83-90` (catch destroys socket if headers sent, otherwise maps any non-`10 MiB` error to 400 via brittle `message.includes('10 MiB')` string match from `:13`).
- Impact: a client disconnect during a stalled `drain` can leave an unresolved promise and an uncancelled upstream `ReadableStream`; unrelated keyring/filesystem errors in the request path are reported to clients as 400 `'Invalid request'`.
- Effort: Medium. Trade-off: cancelling the reader and racing `drain` against `close`/`error` adds complexity but prevents leaked upstream connections; typed error classes instead of string matching make 413/400/500 mapping explicit.

**I7. Large untested surface: CLI, credential store, React UI, and gateway error/concurrency paths** — **VERIFIED**
- Evidence: only 8 test files exist (`src/core/cache.test.ts`, `factory.test.ts`, `providers/base-url.test.ts`, `providers/ollama.test.ts`, `src/gateway/config.test.ts:1-40`, `index.test.ts:1-128`, `service.test.ts:1-62`); zero tests for `src/cli.ts` (303 lines), `src/gateway/credential-store.ts`, `src/react/*.tsx`, `createAIModel` dispatch (`src/core/factory.ts:108-161`), 10 MiB cap (`service.ts:6-22`), 413/503/404 responses, config reload, abort/drain, or concurrent requests. `git show --stat 45dbe05` confirms 1,596 added lines (including 303 CLI lines) landed with 230 lines of gateway tests.
- Impact: regressions in secret entry, LaunchAgent installation, token revocation and streaming backpressure are invisible to CI (`.github/workflows/release.yml:29-44` runs only `lint`, `test`, `build`).
- Effort: Medium–High. Trade-off: mocking `@napi-rs/keyring` and `launchctl` is mechanical but only tests adapter behavior, not real macOS Keychain/GUI-domain access (which `docs/gateway-architecture.md:34` flags as needing live verification on Aristotele).

**I8. Release/version and documentation drift across `package.json`, `CHANGELOG.md`, `CONTEXT.md` and `docs/gateway-architecture.md`** — **VERIFIED** (from files + `git log`/`git show`)
- Evidence: `package.json:3` is `2.2.0`, manually bumped in `45dbe05` while `CHANGELOG.md:1-6` has only `# Unreleased` entries; earlier releases `1c88866` (`2.1.0`) and `3fdd40a` (`2.0.0`) were semantic-release commits, so release authority is mixed; `CONTEXT.md:7` and ADR-0006:13 claim sourcemaps across targets but `git show 09100ed -- tsup.config.ts` and current `tsup.config.ts:11` set `sourcemap: true` only on the root entry; `docs/gateway-architecture.md:34-35` says the slice "does not claim ... model discovery" although `/models` and `listWiseGatewayModels` are implemented (`src/gateway/index.ts:19-37,106-109`) — route-ID discovery exists, upstream catalog discovery does not; `CHANGELOG.md:16-26` and `:41-52` duplicate `# 2.0.0` with different compare bases (§1).
- Impact: consumers and operators cannot tell which version actually includes the gateway, sourcemaps, or breaking changes; `semantic-release` on `main` will derive the next version from commit messages rather than the manual 2.2.0 bump.
- Effort: Low. Trade-off: aligning docs and enabling sourcemaps on all five tsup targets increases published artifact size slightly.

### Medium / Low

**I9. `TTLCache` is unbounded and expired entries are only purged on read** — **VERIFIED** (memory-growth impact **INFERRED** under many distinct credentials/configs)
- Evidence: `src/core/cache.ts:6-26` (`Map` with no max size or sweep; `get` deletes only the accessed expired key at `:13-16`); `src/core/cache.ts:38` (single process-global `modelCache`); `src/core/factory.ts:27,89-91` (keys include full `ProviderConfig` JSON and are cached 5 min by default).
- Impact: a long-lived host app rotating keys or cycling many `baseUrl`/`extraBody` combinations accumulates dead entries until `get` hits them; secret strings remain resident in heap for the TTL.
- Effort: Low. Trade-off: a max-entry bound with LRU eviction or periodic sweep adds bookkeeping and can cause extra discovery calls under high cardinality.

**I10. App-token authentication is O(N) SHA-256 per request with no rate limiting, expiry or rotation metadata** — **VERIFIED** (brute-force/operational impact **INFERRED**)
- Evidence: `src/gateway/config.ts:62-82` (`matchingApp` hashes the token and linearly scans `config.appTokens`, using `timingSafeEqual` with a length check at `:66`); `src/gateway/index.ts:98` (`authenticate`), `:107` (`listRoutes`), `:124` (`authorizeRoute`) each call it again, so a single completion request performs up to three full scans; `WiseGatewayConfig.appTokens` (`config.ts:16`) stores only `{ hash, routes }`; `src/gateway/index.ts:95-104` (401 on failure with no throttle or backoff).
- Impact: latency grows linearly with app count; compromised tokens have no expiry or last-used audit signal and must be manually revoked via `cli.ts:243-251`. `timingSafeEqual` avoids length-oracle exceptions (verified).
- Effort: Low–Medium. Trade-off: a `Map` indexed by SHA-256 digest gives O(1) lookup but must be rebuilt on config reload; rate limiting needs shared state across LaunchAgent restarts to be effective.

**I11. Generic gateway handler makes route authorization optional and uses suffix path matching** — **VERIFIED** (embedder risk **INFERRED**)
- Evidence: `src/gateway/index.ts:72` (`authorizeRoute?` optional), `:124-126` (only enforced when supplied), `:86-93` (`url.pathname.endsWith('/healthz'|'/models'|'/chat/completions')`, so `/anything/healthz` is unauthenticated and `/foo/models` is accepted), `:95` (`authorization?.replace(/^Bearer\s+/i, '')` passes non-Bearer values through to `authenticate`).
- Impact: the shipped Node service is safe because `src/gateway/service.ts:49-52` always supplies `authorizeRoute`, and `config.ts:74-77` enforces the allow-list; third-party callers of `@gi4nks/wise/gateway`'s `createWiseGatewayHandler` can accidentally ship an endpoint where any authenticated token reaches any `resolveRoute` ID.
- Effort: Low. Trade-off: making `authorizeRoute` required and paths exact (`/v1/...` or `/healthz` with optional prefix) is a breaking API change for embedders, mitigated by a major/minor release note.

**I12. CLI/LaunchAgent lifecycle gaps and unvalidated startup options** — **VERIFIED**
- Evidence: `src/cli.ts:259-261` (`server.close()` on SIGINT/SIGTERM with no timeout; waits for all in-flight streaming connections); `cli.ts:155-161` (bootout failure swallowed, bootstrap/kickstart error leaves plist written on disk); `cli.ts:272-281` (`service uninstall` removes plist only, leaving `~/Library/Logs/wise-gateway*.log` configured at `:140-141` and not stopping a manually started `gateway start`); `cli.ts:22-44` (`--target` recognized only as `cliArgs[0]`, and `cliArgs.splice(0,2)[1]` yields `undefined` → `Unknown target "undefined"` when the value is omitted); `src/gateway/service.ts:103-104` (`WISE_GATEWAY_HOST`/`WISE_GATEWAY_PORT` env values are not validated when calling `startWiseGateway` directly, unlike CLI `cli.ts:253-255` and `:265-268`).
- Impact: graceful shutdown can hang during long streams; repeated `service install` failures leave stale plists; uninstall leaves plaintext log files; invalid env port crashes with a raw `RangeError`.
- Effort: Low–Medium. Trade-off: forced socket termination after a drain deadline causes abrupt upstream disconnects; stricter arg parsing is straightforward but changes CLI error text.

**I13. Undocumented architectural decisions not yet captured in an ADR** — **VERIFIED** (absence of ADRs from `docs/adr/0001..0006`; need for ADR **INFERRED**)
- Evidence (§1): gateway client `/v1` baseURL convention (`src/gateway/index.ts:24,52,137`, `README.md:30`); React `initialConfig` snapshot semantics and `eslint-disable-next-line react-hooks/set-state-in-effect` (`src/react/WiseProvider.tsx:32,60-64`); Ollama dual `extraBody` injection and non-forced `think:false` (`src/core/factory.ts:125-134`); hardcoded Italian UI strings + DaisyUI dependency (`ModelSelector.tsx:38,45,61`, `ProviderKeyConfig.tsx:285`); legacy browser-visible `ProviderKeyConfig` deprecation seam (`src/react/index.ts:3`, `CONTEXT.md:10`, `README.md:5,92`); local flow workflow guardrails (`.flow.toml:1-45`).
- Impact: future contributors can change these implicit contracts (e.g. normalizing `/v1`, making `WiseProvider` reactive to prop changes, defaulting `think:false`) and break downstream apps silently.
- Effort: Low. Trade-off: documenting adds no runtime cost but creates maintenance obligations for ADR status updates.

## 5. High-value improvement opportunities

Prioritized by security/operational leverage vs. cost; no generic refactors.

| # | Opportunity (evidence anchor) | Impact | Effort | Trade-off |
|---|---|---|---|---|
| 1 | **Live config reload + explicit revocation for the gateway** (I1): watch/reload `gateway.json` safely on mtime/`SIGHUP` or per-request with atomic immutable snapshot; add regression tests for `app-token revoke`, `route remove`, `key remove` on a running server (`service.ts:49-58,101-102`) | High — revoked tokens/routes become effective without manual restart; closes a real security-control gap | Medium | Per-request disk I/O or mtime polling complexity; must fail closed (keep last valid config or 503) on corrupt writes |
| 2 | **Credential-store failure semantics + secret hygiene** (I2, I3, I9): return 503 when a route's key resolves to `null`; hash cache keys and redact `console.error`/URL query secrets; bound `TTLCache` size (`factory.ts:27,85`, `gemini.ts:14`, `service.ts:56-57`) | High — turns silent upstream 401s into explicit host misconfiguration signals and stops key leakage into logs | Low–Medium | Routes to keyless upstreams need an explicit opt-out; cache eviction may trigger extra discovery calls |
| 3 | **Harden gateway ingress/egress and streaming lifecycle** (I4, I6, I10, I11): make `authorizeRoute` required, exact path matching, O(1) hash-indexed token lookup, typed 400/413/503 errors, `reader.cancel()` + `drain` race against `close`/`error`, opt-in egress/HTTPS policy for routes (`gateway/index.ts:86-151`, `service.ts:24-41`, `config.ts:62-82`) | Medium-High — closes embedder auth gaps, prevents stream hangs and limits credential exfiltration surface | Medium | Stricter handler API and HTTPS-only policy can break local Ollama/oMLX or third-party embedders; ship as a versioned option |
| 4 | **CLI/config concurrency, durability and lifecycle** (I5, I12): lock read-modify-write, `fsync` before rename, deep-validate `gateway.json` with Zod, add shutdown drain deadline and uninstall cleanup (`config.ts:27-52`, `cli.ts:155-163,206-248,259-261,272-281`) | Medium — eliminates lost CLI updates and hang-on-shutdown | Medium | Platform-specific locking/fsync code; forced shutdown may truncate in-flight streams |
| 5 | **Fill test gaps and close documentation/release drift** (I7, I8, I13): CLI/keyring adapter/React/error-path tests, manual Mac+Aristotele Keychain check, unify CHANGELOG + sourcemaps across all tsup entries, add ADRs for the undocumented contracts | Medium — makes CI a real gate for the gateway and restores trustworthy release notes | Medium–High | More CI time and test doubles; all-target sourcemaps slightly enlarge npm artifacts |

### Ready-to-run `flow` prompt blocks

**P1 — Live config reload (top priority, addresses I1/I5):**

```text
flow "T1 — Reload gateway.json in the running Wise gateway without restart and verify revocation.
Scope: src/gateway/service.ts, src/gateway/config.ts, src/gateway/service.test.ts; do NOT change the public @gi4nks/wise/gateway client API.
Implement an immutable config snapshot per request refreshed when the config file's mtime/size/inode changes (or on SIGHUP), with deep validation of routes and appTokens; on a corrupt/unreadable config, fail closed with 503 and keep serving the last valid snapshot only if explicitly designed, never widen auth.
Cover with tests: revoked app token returns 401 after config rewrite, removed route returns 404/403, new route+token become usable, and invalid JSON does not grant access.
Verify: npm run lint && npm test && npm run build, then git diff --name-only." --bump patch -y
```

**P2 — Explicit credential-store failure + secret hygiene (addresses I2/I3/I9):**

```text
flow "T1 — Make missing Wise provider credentials an explicit local 503 and remove secrets from core discovery cache keys/logs.
Scope: src/gateway/service.ts, src/gateway/index.ts, src/core/factory.ts, src/core/cache.ts, src/core/providers/gemini.ts, and their tests.
When credentials.get returns null for a route, return 503 'Wise provider credential unavailable' instead of forwarding without Authorization; keep thrown keyring errors mapped to 503. Hash/normalize the listModels cache key so apiKey strings are not stored verbatim, redact query-string keys and error objects in console.error, and add a bounded max-entry policy to TTLCache.
Cover with tests: missing key => 503 with no upstream fetch, keyring throw => 503, cache key does not contain plaintext apiKey, cache evicts at capacity.
Verify: npm run lint && npm test && npm run build, then git diff --name-only." --bump patch -y
```

**P3 — Streaming lifecycle and CLI/config hardening (addresses I4/I6/I12):**

```text
flow "T1 — Harden Wise gateway streaming shutdown, error mapping, and CLI config write/teardown.
Scope: src/gateway/service.ts, src/gateway/index.ts, src/gateway/config.ts, src/cli.ts, and gateway tests.
Cancel the upstream ReadableStream when sendResponse fails or the client disconnects; race 'drain' against 'close'/'error'; replace '10 MiB' string matching with typed errors for 400/413/503. Make authorizeRoute required in createWiseGatewayHandler and use exact path checks. Add fsync before rename in writeWiseConfig and a drain deadline on SIGINT/SIGTERM in 'wise gateway start'.
Cover with tests: oversized body => 413, client abort cancels upstream, handler without authorizeRoute is rejected at compile/test time, graceful shutdown completes with an open stream.
Verify: npm run lint && npm test && npm run build, then git diff --name-only." --bump patch -y
```

## 6. Verification

- Scope audit: this task is read-only with respect to application code; the only edited deliverable is `docs/architecture-review-2026-12-26.md` (plus flow-managed `PLAN.md`/`PROGRESS.md`).
- Checked with `git diff --name-only` and `git status --short`: no changes under `src/`, `package.json`, `tsup.config.ts`, `tsconfig.json`, `CONTEXT.md`, `docs/adr/` or `docs/specs/`.
- `flow complete --bump patch -y` will archive the spec, commit the report, merge, and push to `origin` and `gitea`; no deploy performed.
