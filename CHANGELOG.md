# [2.4.0](https://github.com/gi4nks/wise/compare/v2.3.0...v2.4.0) (2026-12-26)


### Features

* **flow:** T1 — Inspect `git log`, `git diff --stat v2.2.1..HEAD`, `git diff v2.2.1..HEAD`, `docs/architecture-review-2026-12-26.md`, `CONTEXT.md`, `docs/adr/0006..0010` and `tsup.config.ts`; write section 1 of `docs/wise-consumer-impact-2026-12-26.md` listing exact [#91](https://github.com/gi4nks/wise/issues/91) behavioral/breaking changes with `file:line` anchors: `createWiseGatewayHandler` now requires `authenticateByTokenHash` + `authorizeRoute`, `listRoutes(appId)` signature change, exact path matching + strict `Bearer`, `configPath`/live reload replacing `options.config`, local missing-key 503 + `requiresCredential: false` keyless opt-out, deep Zod `gateway.json` validation and fail-closed 503, per-route egress policy (`assertWiseEgressAllowed`), typed 400/403/413/503 errors with 10 MiB cap and upstream abort/drain, hashed cache keys/redacted logs/LRU cap/Gemini query-key redaction, CLI lock+fsync/lifecycle, and `sourcemap: true` on all five targets (no `CONTRACTS` file if absent); add the initial per-consumer verdict table. ([c7a36be](https://github.com/gi4nks/wise/commit/c7a36be2738e02341a8d6514306ca74fdbf992ab))
* **flow:** T2 — Audit canonical-linked active consumers `sunflower` (`"@gi4nks/wise": "../commons/wise"`, `sunflower/deploy.sh:39` rsync of canonical `commons/wise` incl. freshly built `dist`), `mercure` (`"../../commons/wise"`, `mercure/Makefile:10` symlink) and `master` (`"file:../commons/wise"`); inspect all imports from the four `@gi4nks/wise` entry points, `ProviderConfig` construction, `listModels`/`createAIModel` error handling and 401/503 assumptions; run read-only typecheck/targeted tests where feasible and append exact `file:line` evidence, verification results and `no action` verdicts with the deploy-freshness note. ([e58db3d](https://github.com/gi4nks/wise/commit/e58db3d27a84a67a09b72c617fd0a276a3724a0b))
* **flow:** T3 — Audit stale-vendored active consumers `drops` (`file:./commons/wise` at 2.2.0, `drops/deploy.sh:7` excludes `commons/wise/dist`, deployed `/srv/data/projects/drops/source/commons/wise` at 2.2.0), `homo` and `napoleon` (`file:./commons/wise` at 1.3.0 with `openrouter` `ProviderName` absent from canonical, deployed copies at 1.3.0), and `scriba/scriba` (`file:../commons/wise` from `scriba/commons/wise` at 2.1.0, `scriba/scriba/deploy.sh:36-39` rsync); check deploy scripts for stale-copy risk, all imports, `openrouter` call sites and tests, `createWiseGatewayHandler` usage (note none if absent), 401/503 assumptions; run read-only targeted tests and append exact `file:line` evidence, `adaptation needed` verdicts, concrete recommended changes and deploy-script refreshes. ([ffefd08](https://github.com/gi4nks/wise/commit/ffefd08f3ea34cdb9ecc815aa641d326e83d5d92))
* **flow:** T4 — Append frozen/vendored no-action notes (`watson/frontend/package.json:18` `file:../vendor/gi4nks-wise-2.2.0.tgz`, `clive/vendor/wise` 2.1.0, `biblio` npm `^1.3.0`), finalize the per-consumer verdict table, and enqueue four surgical follow-up jobs via `flow enqueue -- -y --complete --bump patch --profile opencode "<goal>"` from their repo directories: (drops) refresh `drops/commons/wise` from canonical built `dist` and stop excluding `commons/wise/dist` in `drops/deploy.sh:7` with verify `node --import tsx --test src/lib/recommendations/provider.test.mjs && npx tsc --noEmit --incremental false`; (homo) map `OPENROUTER` to `'openai'` + `baseUrl` in `src/lib/ai-factory.ts` and `src/app/actions/model-discovery.actions.ts`, drop the `openrouter` `ProviderConfig` key, refresh `homo/commons/wise` from canonical built `dist` with verify `npx vitest run tests/ai-factory.test.ts tests/mlx-serve-provider.test.ts`; (napoleon) map `OPENROUTER` to `'openai'` + `baseUrl` in `lib/llm/index.ts` and `app/(modules)/actions/ai.actions.ts`, update `lib/llm/__tests__/resolve-model.test.ts` expectation to `openai`/`config.openai`, refresh `napoleon/commons/wise` from canonical built `dist` with verify `npx vitest run lib/llm/__tests__/resolve-model.test.ts`; (scriba) refresh `scriba/commons/wise` from canonical built `dist` and ensure `scriba/scriba/deploy.sh:36-39` syncs canonical `dist` (client APIs unchanged) with verify `npm run type-check`. Record all four enqueued job IDs in the report, confirm `CONTEXT.md` is unchanged, and confirm only the report (plus flow-managed files) changed in `commons/wise`. ([d8e4e03](https://github.com/gi4nks/wise/commit/d8e4e0363b33afffda4f703dcd5ad3d2a3c64f75))

# [2.3.0](https://github.com/gi4nks/wise/compare/v2.2.0...v2.3.0) (2026-12-26)


### Features

* **flow): T1 — (I1, step A:** Add Zod deep-validation schema for `gateway.json` v2 (routes with `provider`, `model`, `baseURL`, `credentialAccount`, optional `requiresCredential`/egress policy; appTokens with 64-hex SHA-256 hashes and route allow-lists; fail closed on malformed/unreadable config), immutable `ConfigSnapshot` helpers (`statWiseConfig`, `loadWiseConfigSnapshot`), and O(1) SHA-256 `indexAppTokens` lookup in `src/gateway/config.ts`, keeping `readWiseConfig` as a compatible adapter; add validation/snapshot tests in `src/gateway/config.test.ts`. ([e899d49](https://github.com/gi4nks/wise/commit/e899d49873b6d7014f6a39e88e96616d51a2dafd))
* **flow): T10 — (I7:** Add deterministic tests mocking `@napi-rs/keyring` and `launchctl` for `src/gateway/credential-store.ts`, `src/react/WiseProvider.tsx`, `src/react/ModelSelector.tsx`, `src/react/ProviderKeyConfig.tsx`, and `createAIModel` dispatch (`src/core/factory.ts`), plus 10 MiB cap, 413/503/404 responses, live config reload, abort/drain, and concurrent requests in `src/gateway/service.test.ts`. ([6e6e3ca](https://github.com/gi4nks/wise/commit/6e6e3caf291e584c77841d1562dd3e9680fb44af))
* **flow): T11 — (I8/I13, context-sync:** Replace-don't-append update of `CONTEXT.md` (<100 lines / <2000 tokens) reflecting live config reload, credential semantics, egress policy, and new ADRs; unify `CHANGELOG.md` (remove duplicate `# 2.0.0`, add accurate unreleased/release entries for gateway and fixes); set `sourcemap: true` on all five targets in `tsup.config.ts` and align `docs/adr/0006-multi-entry-build-and-trusted-publishing.md`; correct `docs/gateway-architecture.md` model-discovery claim (route-ID discovery exists, upstream catalog discovery does not) and document the manual macOS Keychain/LaunchAgent verification gap on Aristotele; add ADRs `0007` (`/v1` baseURL convention), `0008` (React `initialConfig` snapshot semantics), `0009` (Ollama dual `extraBody`/`think` policy), and `0010` (hardcoded Italian UI + legacy browser-visible `ProviderKeyConfig` deprecation seam). ([769de1e](https://github.com/gi4nks/wise/commit/769de1e9a8fd24c01237456dec751d6a6b4642c6))
* **flow): T2 — (I1, step B:** Migrate `authenticate`, `authorizeRoute`, `listRoutes`, and `resolveRoute` in `src/gateway/service.ts` from the once-at-boot `options.config` object to the live snapshot loader refreshed on `(mtimeMs, size, ino)` change or SIGHUP, returning 503 on corrupt config; keep `options.config` as a temporary static adapter and default `startWiseGateway` to live file reload. ([891cc57](https://github.com/gi4nks/wise/commit/891cc572177922c97b50d4565ce8257fef7084f8))
* **flow): T3 — (I1, step C:** Remove the temporary `options.config` static adapter from `createWiseGatewayServer`/`startWiseGateway` (replace with optional `configPath`), migrate `src/gateway/service.test.ts` to temp-file config, and add live reload/revocation tests: revoked token -> 401, removed route -> 404/403, added route+token usable, invalid JSON grants no access. ([5f07c3f](https://github.com/gi4nks/wise/commit/5f07c3f2a7c962bdfd2d8845cfb390e4faa32855))
* **flow): T4 — (I2/I3/I9:** In `src/gateway/service.ts` return local 503 `'Wise provider credential unavailable'` when `credentials.get` resolves `null` (zero upstream fetch) and keep thrown keyring errors mapped to 503, with explicit `requiresCredential: false` keyless-upstream opt-out; hash/normalize `cacheKey` in `src/core/factory.ts` so `apiKey` is never stored verbatim and redact `console.error`; redact query-string keys and raw `Error` objects in `src/core/providers/gemini.ts`; add bounded max-entry LRU capacity to `TTLCache` in `src/core/cache.ts`; add tests for missing key, keyring throw, plaintext-free cache keys, and eviction at capacity. ([db0afe1](https://github.com/gi4nks/wise/commit/db0afe1a83f06a5873c11e469f0be4ca5012eaf5))
* **flow): T5 — (I4/I6/I10/I11, step A:** Add typed `WiseBadRequestError`/`WisePayloadTooLargeError`/`WiseServiceUnavailableError` in `src/gateway/errors.ts` and a new strict `createStrictWiseGatewayHandler` in `src/gateway/index.ts` with required `authorizeRoute`, exact path checks, strict `Bearer` prefix, SHA-256 token index lookup, and opt-in per-route HTTPS/egress policy helper (block private/metadata hosts unless explicitly allowed for loopback/local upstreams), keeping the existing `createWiseGatewayHandler` as a temporary permissive adapter. ([241b139](https://github.com/gi4nks/wise/commit/241b1397149e4674c601b0eee2b58a8266ac91ca))
* **flow): T6 — (I4/I6/I10/I11, step B:** Migrate `src/gateway/service.ts` to `createStrictWiseGatewayHandler` with the O(1) token index and runtime `route.baseURL` re-validation/egress policy; replace `'10 MiB'` string matching with typed errors mapping 400/413/503 explicitly; cancel upstream `ReadableStream` on failure/disconnect and race `drain` against `close`/`error` in `sendResponse`; enforce a shutdown drain deadline in `startWiseGateway`. ([36ac2c0](https://github.com/gi4nks/wise/commit/36ac2c0b026613f1e7d41d1ea48803b2b0f6e851))
* **flow): T7 — (I4/I6/I10/I11, step C:** Remove the legacy `createWiseGatewayHandler` adapter, make `authorizeRoute` required in `WiseGatewayOptions`, enforce exact paths and `Bearer` prefix unconditionally in `src/gateway/index.ts`, and update `src/gateway/index.test.ts` + `src/gateway/service.test.ts` with tests for required `authorizeRoute`, exact paths, O(1) token lookup, egress policy, oversized body -> 413, client abort cancels upstream, and abort/drain. ([dc6469e](https://github.com/gi4nks/wise/commit/dc6469edd6a74ea83815c2402d19145d3e2b83e7))
* **flow): T8 — (I5:** Add serialized `readWiseConfig` -> mutate -> `writeWiseConfig` via lockfile/`flock` in `src/cli.ts` (exporting `runCli` for deterministic tests), `fsync` temp file and parent directory before `rename` in `writeWiseConfig`, deep Zod validation so malformed config fails fast with clear 503 instead of 400, and `--target` argument validation giving a clear usage error when omitted; add tests for lock serialization, fsync/rename call order, deep validation, and CLI arg errors. ([3bbf3c2](https://github.com/gi4nks/wise/commit/3bbf3c2952e966d0a710fece917feb18e41f1143))
* **flow): T9 — (I12:** Add shutdown drain deadline on SIGINT/SIGTERM in `wise gateway start`, clean stale plist on `service install` failure, remove `~/Library/Logs/wise-gateway*.log` on `service uninstall`, make `key status` resilient to single keyring errors, and validate `WISE_GATEWAY_HOST`/`WISE_GATEWAY_PORT` in `startWiseGateway`; add corresponding CLI/service tests with mocked `launchctl`. ([a4bd491](https://github.com/gi4nks/wise/commit/a4bd49185be065926c462628bb2eed94421a6f04))

# [2.2.0](https://github.com/gi4nks/wise/compare/v2.1.0...v2.2.0) (2026-12-26)


### Features

* commit pending gateway, ollama provider and docs updates ([45dbe05](https://github.com/gi4nks/wise/commit/45dbe059066144f1cafd1e8fa946c72ca6610f29))
* **flow:** T1 — Read `CONTEXT.md`, `AGENTS.md` (if present), `README.md`, `CHANGELOG.md`, `.flow.toml`, `package.json`, `tsup.config.ts`, `tsconfig.json`, `.github/workflows/release.yml`, `Makefile`, `docs/gateway-migration.md`, all ADRs `docs/adr/0001..0006`, and `src/core/*` + `src/react/*`; write sections 1–3 of `docs/architecture-review-2026-12-26.md` (Context & ADR alignment table with aligned / partially violated / obsolete / undocumented flags, architecture map for core/React/entry points, and verified strengths) ([7813956](https://github.com/gi4nks/wise/commit/7813956fc3faad8ca0b3895386d34e02e49cd3e3))
* **flow:** T2 — Read `src/gateway/*`, `src/cli.ts`, all `*.test.ts`, `docs/gateway-architecture.md`, and relevant `git log`/`git show` history; append sections 4–6 to `docs/architecture-review-2026-12-26.md` (severity-ordered issues with exact `file:line`/impact/effort/trade-off and verified-vs-inferred labels, improvement table + 2–3 ready-to-run `flow` prompt blocks, and verification block) then confirm with `git diff --name-only` / `git status --short` that only the report (and flow-managed files) changed ([c2c1e62](https://github.com/gi4nks/wise/commit/c2c1e628e3a685d4d27d5cd6b8b3e463756d440d))

# Unreleased

### Features

* **gateway:** add app-token-scoped Wise gateway route discovery helper (`listWiseGatewayModels`) and hardened `createWiseGatewayHandler` with mandatory `authorizeRoute`, exact paths, strict `Bearer` prefix, O(1) SHA-256 app-token lookup, and opt-in per-route HTTPS/egress policies
* **gateway:** reload `gateway.json` live on `(dev, ino, size, mtimeMs)` change or SIGHUP with deep Zod validation and fail-closed 503 on malformed config
* **cli:** serialize config mutations via lockfile/`flock`, fsync temp file and parent directory before atomic rename, validate `--target` and gateway host/port, clean stale plists and gateway logs, and enforce a shutdown drain deadline
* **build:** enable sourcemaps on all five tsup targets
* support optional bearer API keys for Ollama model listing and inference

### Bug Fixes

* **gateway:** return local 503 when a provider credential is unavailable, re-validate resolved upstream URLs against the live egress policy per request, cap bodies at 10 MiB with typed 400/413/503 errors, and cancel upstream reads on client abort
* **core:** hash and normalize cache keys, bound `TTLCache` with LRU eviction, and redact API keys and Bearer tokens from discovery error logs
* **cli:** make `key status` resilient to individual keyring errors

## [2.2.3] - 2026-12-26

- Release v2.2.3

## [2.2.2] - 2026-12-26

- Release v2.2.2

## [2.2.1] - 2026-12-26

- Release v2.2.1

# [2.1.0](https://github.com/gi4nks/wise/compare/v2.0.0...v2.1.0) (2026-10-06)


### Features

* **providers:** add omlx provider with model listing and client creation ([d220ee8](https://github.com/gi4nks/wise/commit/d220ee8f294bebb31d1e4b7313e57e4ef315e0ce))
* **types:** add omlx provider type ([7674bee](https://github.com/gi4nks/wise/commit/7674bee5a00285a145990a953d6de7964b880d0c))

# [2.0.0](https://github.com/gi4nks/wise/compare/v1.3.0...v2.0.0) (2026-05-16)


### Features

* mark v2.0.0 as breaking change ([96a8ea6](https://github.com/gi4nks/wise/commit/96a8ea63aad08dfec3d4fdd1b58d68c183193f6b))


### BREAKING CHANGES

* ProviderConfig discriminated union per provider type (anthropic.apiKey, gemini.apiKey, ollama.baseUrl, openai.apiKey+endpoint, opencode.apiKey+baseUrl); factory API updated accordingly

# [1.3.0](https://github.com/gi4nks/wise/compare/v1.2.0...v1.3.0) (2026-05-16)


### Bug Fixes

* update factory test for static fallback models ([74bf27e](https://github.com/gi4nks/wise/commit/74bf27e169b07f3a9df548f55ddcc297b8ee26c9))


### Features

* **core:** implement dynamic model discovery with static fallbacks for gemini and anthropic ([c1c896b](https://github.com/gi4nks/wise/commit/c1c896b5c9b98420960358e0b83123e486e72a13))
* **opencode:** new OpenCode provider — listModels + createClient via OpenAI-compatible API
* **react:** ProviderKeyConfig component with dynamic per-provider fields (apiKey for Anthropic/Gemini/OpenAI/OpenCode, baseUrl for Ollama/OpenCode)
* **core:** factory now supports opencode provider name, proper ProviderConfig type narrowing
* v2.0.0 — OpenCode provider, ProviderKeyConfig, ProviderConfig types ([2595f4e](https://github.com/gi4nks/wise/commit/2595f4e2dc83ba63c5c683303f1dc728c155b0b0))

# [1.2.0](https://github.com/gi4nks/wise/compare/v1.1.1...v1.2.0) (2026-04-18)


### Features

* **core:** add extraBody support for custom provider parameters ([8ba41f3](https://github.com/gi4nks/wise/commit/8ba41f3d47fd3f8aca5147bc81dff9bf133e4697))

## [1.1.1](https://github.com/gi4nks/wise/compare/v1.1.0...v1.1.1) (2026-04-18)


### Bug Fixes

* **ollama:** use native ollama-ai-provider to avoid version mismatch ([3a66823](https://github.com/gi4nks/wise/commit/3a66823bedfa6b44662bfb6d44e89aee6afb7bed))

# [1.1.0](https://github.com/gi4nks/wise/compare/v1.0.3...v1.1.0) (2026-04-18)


### Features

* add openai provider support ([1e5a022](https://github.com/gi4nks/wise/commit/1e5a022cbcafda4877682dc05246a407ecc2fc3d))

## [1.0.3](https://github.com/gi4nks/wise/compare/v1.0.2...v1.0.3) (2026-04-18)


### Bug Fixes

* upgrade zod for compatibility ([ebca461](https://github.com/gi4nks/wise/commit/ebca461fee110e55cc71de23b89434e6447dd7d3))

## [1.0.2](https://github.com/gi4nks/wise/compare/v1.0.1...v1.0.2) (2026-04-17)


### Bug Fixes

* **release:** publish to npmjs.org instead of github packages ([b736f9e](https://github.com/gi4nks/wise/commit/b736f9ecccf24ede39195fbc51d690918aa27219))

## [1.0.1](https://github.com/gi4nks/wise/compare/v1.0.0...v1.0.1) (2026-04-17)


### Bug Fixes

* **ci:** use GITHUB_TOKEN for publishing to GitHub Packages ([6813e55](https://github.com/gi4nks/wise/commit/6813e550cace0423311e75dffe47c40349719eee))

# 1.0.0 (2026-04-17)


### Features

* initial implementation of @gi4nks/wise ([dbe4c9c](https://github.com/gi4nks/wise/commit/dbe4c9ca77dc06456ff375f434ce6b70ee7b7947))
* initial release of @gi4nks/wise ([334fc6d](https://github.com/gi4nks/wise/commit/334fc6df0b66c202d7f83d736dc1ebd1581a4980))
