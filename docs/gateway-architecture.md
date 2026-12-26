# Wise Gateway Architecture

## Decision

Wise owns provider credentials and performs inference calls. Applications use a Wise route ID and an app-scoped Wise token; provider API keys stay inside the Wise process. The Mac and Aristotele have independent vaults administered by the same Wise CLI. There is no automatic key replication.

## First protocol slice

The gateway protocol is OpenAI Chat Completions compatible. It supports compatible upstreams such as OpenRouter, MLX Serve, Ollama-compatible servers, OpenCode-compatible servers, and other OpenAI-compatible endpoints. It preserves request bodies and streams responses through, including tool declarations and tool-call chunks. Native Anthropic and Gemini transports need explicit protocol adapters before those providers can be routed through the gateway.

The SDK consumer calls `createWiseGatewayModel(routeId, { baseURL, token })` and continues to pass the resulting model to `generateText` or `streamText`. Route IDs are configured by Wise and map to an upstream base URL, model ID, and credential resolver. Each app token has an explicit allow-list of route IDs; route-ID discovery (`listWiseGatewayModels` / `GET /models`) returns only routes granted to that app. An app token authorizes the app to use Wise; it is distinct from any provider key.

## Security boundary

- Provider secrets are resolved only by the Wise gateway and are never returned in model catalogs or errors.
- `wise key set/remove` stores provider credentials in the host OS credential store. Both current hosts, this Mac and Aristotele, run macOS and use independent Keychains.
- The route file contains endpoints, model IDs, provider/account labels, per-app route allow-lists, and SHA-256 digests of app tokens. Wise writes it with directory mode `0700` and file mode `0600`; provider keys and plaintext app tokens are not written there.
- Apps must keep their Wise app token server-side. Browser code must never receive it.
- Route resolution is an allow-list. Clients cannot choose an arbitrary upstream URL or provider model.
- The handler does not log prompts, responses, app tokens, or provider keys.
- Production deployments must use TLS or a private host network and independently managed app tokens.
- Each host owns its own OS credential store. The same Wise CLI can be installed locally on each host; it does not copy or sync keys between hosts.
- `wise --target aristotele <command...>` delegates management to Aristotele over SSH; it does not transfer vault contents. The default target is always the current host.
- The gateway binds to loopback by default. For remote app containers, expose it only on a private host network behind the deployment's existing network boundary; do not publish the unauthenticated port directly to the public internet.
- `wise service install` creates a per-user LaunchAgent in the GUI domain so it can use the user's Keychain after that Keychain is unlocked. An SSH shell alone is not sufficient to unlock or authorize Keychain access on Aristotele. **Verification gap:** real macOS Keychain unlock and GUI-domain LaunchAgent credential access on Aristotele have not been verified end to end; automated tests mock `@napi-rs/keyring` and `launchctl` only, so a live check in Aristotele's GUI session (unlock login Keychain, run `wise key set`, start the service, call a real route) is still required before migrating Aristotele-hosted apps.

## Limits and migration

This slice deliberately handles OpenAI-compatible chat endpoints. Route-ID discovery is implemented (`GET /models`, `listWiseGatewayModels`), but upstream provider catalog discovery is not: it does not claim native support for Anthropic or Gemini request formats, embeddings, or image generation. Existing direct-key `ProviderConfig` APIs remain available during migration. HOMO's server-side model factory is a good first app seam because the rest of its generation code already consumes AI SDK models.

## Follow-up sequence

1. Install Wise and initialize its keyring/config separately on Mac and Aristotele; verify Keychain access in the actual SSH/service session on Aristotele.
2. Run Wise under the intended user on Aristotele, bind to a private interface, and add launchd supervision plus TLS/private-network access.
3. Add native Anthropic and Gemini protocol adapters, plus route capability metadata for tool calling, vision, and structured output.
4. Migrate one server-side consumer at a time; remove provider keys from app environments only after its gateway path is deployed and verified.
5. Reconcile vendored Wise copies and publish the canonical package before migrating the remaining projects.
