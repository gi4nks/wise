# ADR-0005: macOS GUI LaunchAgent Service and SSH Target Administration

## Status
Accepted

## Date
2026-12-13 (`45dbe05`)

## Context
Wise is administered on two independent macOS hosts (local Mac and Aristotele). `docs/gateway-migration.md` records that direct Keychain access from an SSH session on Aristotele failed with `User interaction is not allowed`; the gateway must run under the logged-in GUI user to unlock Keychain access.

## Decision
- Bind the gateway to `127.0.0.1:3917` by default (`WISE_GATEWAY_HOST`, `WISE_GATEWAY_PORT` overrides); require TLS or a private host network for remote app containers.
- `wise service install` writes `~/Library/LaunchAgents/com.gi4nks.wise.gateway.plist` with `RunAtLoad`/`KeepAlive`, loads it into the `gui/<uid>` launchd domain, and supports `wise service uninstall`; installer is macOS-only.
- `wise --target aristotele <command...>` (or `WISE_TARGET`) delegates the CLI to Aristotele over `ssh` via nvm-selected Node, with shell-quoted arguments and `HostKeyAlias=aristotele`; no vault contents are transferred.
- Keep both hosts' keyrings and route files independent and configure them separately.

## Consequences
- Service runs with GUI Keychain access without syncing secrets across hosts.
- Linux supports CLI credential storage via Secret Service/kernel keyring and `wise gateway start`, but not the LaunchAgent installer.
- Remote administration depends on SSH access and the target's Node/nvm setup (inferred: `WISE_ARISTOTELE_SSH_HOST` and `WISE_ARISTOTELE_NODE_VERSION` provide the needed flexibility).

## Scope/Files
`src/cli.ts`, `src/gateway/service.ts`, `README.md`, `docs/gateway-architecture.md`, `docs/gateway-manual.it.md`, `docs/gateway-migration.md`
