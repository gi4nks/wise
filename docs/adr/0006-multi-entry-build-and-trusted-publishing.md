# ADR-0006: Multi-Entry tsup Packaging and Trusted npm Publishing

## Status
Accepted

## Date
2026-04-17 (`334fc6d`, `b736f9e`, `cbe6175`; sourcemaps `09100ed` 2026-04-18; all-target sourcemaps 2026-12-26)

## Context
Wise is consumed by multiple TypeScript/Next.js apps as a library, as a React component package, and as a CLI/gateway server; it publishes to the public npm registry from GitHub Actions.

## Decision
- Build five tsup targets: root `.`, `./react`, `./gateway`, `./gateway/server`, and the `wise` CLI bin; emit CJS, ESM, and declarations (CLI CJS only), with `sourcemap: true` on every target and `react`/`react-dom` external.
- Expose strict TypeScript declarations from `src/` (`tsconfig.json`: strict, `react-jsx`, `bundler` module resolution) and ship `dist`, README, CHANGELOG, and `docs/` in the package.
- Run `npm run lint`, `npm test`, and `npm run build` in `.github/workflows/release.yml` on `main`, then `npx semantic-release` with conventional commits and `publishConfig.provenance: true` / npm trusted publishing (OIDC via `id-token: write`), publishing to `registry.npmjs.org`.

## Consequences
- Consumers can import only the surface they need; React stays an optional peer dependency for server-side callers.
- Releases are versioned automatically from commit messages; breaking changes require explicit `feat!` or BREAKING CHANGE notes (as in v2.0.0).
- Dependency upgrades and entry-point changes must keep all built subpaths in sync (inferred: multi-config tsup array avoids a single fat bundle).

## Scope/Files
`tsup.config.ts`, `package.json`, `tsconfig.json`, `.github/workflows/release.yml`, `Makefile`, `CHANGELOG.md`
