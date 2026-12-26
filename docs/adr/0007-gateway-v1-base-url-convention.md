# ADR-0007: Gateway `/v1` baseURL Convention

## Status
Accepted

## Date
2026-12-26

## Context
`@gi4nks/wise/gateway` is an OpenAI-compatible Chat Completions slice consumed by AI SDK `createOpenAICompatible` and by `listWiseGatewayModels`. Both client helpers receive a configured gateway origin `baseURL` (for example `https://wise.internal.example/v1`) and append only the endpoint path (`/models`, `/chat/completions`). Independently, every route in `gateway.json` has an upstream `baseURL` which may itself require a provider `/v1` prefix.

## Decision
- Clients put the API prefix in `WiseGatewayClientOptions.baseURL` (commonly `/v1`); helpers strip only a trailing slash and never insert or normalize `/v1`.
- `createWiseGatewayHandler` accepts exact paths `/healthz`, `/models`, and `/chat/completions`, with an optional `/v1` prefix; suffix or substring matching is forbidden.
- Route `baseURL` values include `/v1` when the upstream requires it; the handler appends `/chat/completions` and replaces the client `model` with the configured upstream model ID.

## Consequences
- Identical `baseURL` conventions work for direct OpenAI-compatible providers and the Wise gateway, so consumers can switch endpoints without rewriting paths.
- A misconfigured `/v1` prefix yields an explicit 404 instead of an implicit rewrite; authentication still precedes route resolution and no arbitrary upstream URL is accepted from clients.

## Scope/Files
`src/gateway/index.ts`, `src/gateway/service.ts`, `README.md`, `docs/gateway-architecture.md`
