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
