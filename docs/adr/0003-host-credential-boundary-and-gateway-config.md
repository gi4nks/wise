# ADR-0003: Host OS Credential Store and App-Token-Scoped Gateway Config

## Status
Accepted

## Date
2026-12-13 (`45dbe05`)

## Context
Consumer applications each held provider API keys in their own secret stores (see `docs/gateway-migration.md`). Wise needed to own provider credentials on each host without plaintext secrets in config files or application environments, with per-application revocation and route-level authorization.

## Decision
- Store provider secrets in the host OS credential store via `@napi-rs/keyring` (`WiseCredentialStore`, service `com.gi4nks.wise.provider`, account `provider:account`). CLI `wise key set` reads secrets interactively without echo.
- Persist only route metadata and app-token SHA-256 digests in `version: 2` `gateway.json` (`$WISE_CONFIG_DIR` or `~/.config/wise/gateway.json`); write atomically via temp file + rename with directory `0700` and file `0600`.
- Generate app tokens as `wise_` + 32 random bytes (`base64url`), show them once, verify with `timingSafeEqual` over digests, and enforce explicit per-app route allow-lists (`hasAppToken`, `appCanUseRoute`, `appRoutes`).
- Validate route IDs (`1–64` chars, `[a-zA-Z0-9._-]`) and base URLs (http(s), no embedded credentials, query, or fragment).

## Consequences
- Provider keys never enter `gateway.json`, model catalogs, or gateway responses; revoking an app token does not affect other apps or provider keys.
- Each host has an independent keyring and config file; there is no key replication.
- OS keyring availability and file permissions are a hard runtime requirement (inferred: `0700`/`0600` modes protect digest/route metadata against local reads).

## Scope/Files
`src/gateway/credential-store.ts`, `src/gateway/config.ts`, `src/gateway/config.test.ts`, `src/cli.ts`, `docs/gateway-architecture.md`, `docs/gateway-manual.it.md`
