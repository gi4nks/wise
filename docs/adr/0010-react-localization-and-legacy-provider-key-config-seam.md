# ADR-0010: Hardcoded Italian React UI and Legacy `ProviderKeyConfig` Deprecation Seam

## Status
Accepted (deprecation seam)

## Date
2026-12-26

## Context
`src/react/ModelSelector.tsx` and `src/react/ProviderKeyConfig.tsx` render hardcoded Italian strings (`Caricamento modelli...`, `Errore:`, `Seleziona un modello`, `Errore`, `Salva configurazione`) and DaisyUI class names, with no i18n layer despite DOM libs in `tsconfig.json` and optional React peer dependencies. `ProviderKeyConfig` remains exported from `src/react/index.ts` and documented in `README.md`, yet collects provider API keys in browser-visible state even though the gateway security boundary (ADR-0003) requires provider keys and app tokens to stay server-side. It also renders no oMLX card and no `baseUrl` inputs for Anthropic/Gemini/OpenAI despite declaring `omlx` in defaults/test status.

## Decision
- Keep the existing hardcoded Italian UI strings and DaisyUI classes as the current contract for consumer apps; do not introduce a translation layer until an app requests localization.
- Retain `ProviderKeyConfig` as a **legacy direct-key migration seam** for apps that have not yet moved to the gateway, but do not extend it with new provider cards or endpoint fields.
- New React surface area for gateway-based apps should consume app-scoped route IDs and server-side app tokens instead of collecting provider API keys in the browser; remove or gate `ProviderKeyConfig` behind an explicit legacy entry point in a future major release once `docs/gateway-migration.md` consumers have migrated.

## Consequences
- Existing consumer settings screens keep working unchanged during migration, but browser-visible key handling remains a deliberate exception to the gateway boundary until the deprecation seam is closed.
- Italian-only copy and DaisyUI coupling are explicit technical debt for any non-Italian or non-DaisyUI consumer.

## Scope/Files
`src/react/ModelSelector.tsx`, `src/react/ProviderKeyConfig.tsx`, `src/react/index.ts`, `src/react/*.test.tsx`, `README.md`, `docs/gateway-migration.md`
