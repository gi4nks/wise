# ADR-0008: React `WiseProvider` `initialConfig` Snapshot Semantics

## Status
Accepted

## Date
2026-12-26

## Context
`WiseProvider` is a React context owning `{ config, updateConfig, models, isLoading, error, refreshModels }`. Its `config` prop is named `initialConfig` internally and seeds `useState`; model discovery runs in a `useEffect` over `config` with an explicit `eslint-disable-next-line react-hooks/set-state-in-effect` because discovery is asynchronous. Existing host apps also mutate config through `updateConfig(patch)`.

## Decision
- `WiseProvider` snapshots the `config` prop once on mount; subsequent prop changes do not overwrite internal state.
- `updateConfig(patch)` is the single supported way to change config after mount; it merges the patch, sets `isLoading`, clears `error`, and triggers model rediscovery.
- Discovery errors are surfaced in context `error` while `models` and `isLoading` remain consistent; `useWise` throws outside a provider.

## Consequences
- Config ownership is explicit and patch-driven; consumers with reactive external config must call `updateConfig` or remount the provider with a changing `key`.
- Prop updates alone cannot rotate keys or endpoints, preventing surprising re-discovery from unrelated parent renders.

## Scope/Files
`src/react/WiseProvider.tsx`, `src/react/WiseProvider.test.tsx`, `src/react/index.ts`
