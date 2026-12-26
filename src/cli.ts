#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { chmod, mkdir, open, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { WiseCredentialStore, type CredentialStore } from './gateway/credential-store.js';
import {
  createAppToken,
  hashAppToken,
  readWiseConfig,
  validateBaseURL,
  validateRouteId,
  wiseConfigPath,
  writeWiseConfig,
  type WiseGatewayConfig,
} from './gateway/config.js';
import { parseWiseGatewayHost, parseWiseGatewayPort, startWiseGateway } from './gateway/service.js';

const LOCK_STALE_MS = 30_000;
const LOCK_RETRY_MS = 10;
const SHUTDOWN_DRAIN_MS = 5_000;
const inProcessLocks = new Map<string, Promise<void>>();

/** Raised for invalid CLI arguments or usage; the entry point prints full usage and exits 2. */
export class WiseCliUsageError extends Error {
  constructor(message = 'Unknown or incomplete command.') {
    super(message);
    this.name = 'WiseCliUsageError';
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function clearStaleLock(lockPath: string): Promise<void> {
  const content = await readFile(lockPath, 'utf8').catch(() => null);
  if (content === null) return;
  const info = await stat(lockPath).catch(() => null);
  const expired = info !== null && Date.now() - info.mtimeMs > LOCK_STALE_MS;
  const pid = Number(content.trim());
  if (!expired && Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)) return;
  await unlink(lockPath).catch(() => {});
}

/** Serializes CLI config mutations in-process and across processes using an exclusive lockfile. */
export async function withWiseConfigLock<T>(configPath: string, task: () => Promise<T>): Promise<T> {
  const lockPath = `${configPath}.lock`;
  const directory = join(configPath, '..');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);

  const previous = inProcessLocks.get(lockPath) ?? Promise.resolve();
  let releaseQueue!: () => void;
  const gate = new Promise<void>((resolve) => { releaseQueue = resolve; });
  const tail = previous.then(() => gate);
  inProcessLocks.set(lockPath, tail);
  await previous;

  try {
    let acquired = false;
    const deadline = Date.now() + LOCK_STALE_MS;
    while (!acquired) {
      try {
        const handle = await open(lockPath, 'wx', 0o600);
        try {
          await handle.writeFile(`${process.pid}\n`);
        } finally {
          await handle.close();
        }
        acquired = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await clearStaleLock(lockPath);
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for Wise config lock at ${lockPath}.`);
        }
        await delay(LOCK_RETRY_MS);
      }
    }
    try {
      return await task();
    } finally {
      await unlink(lockPath).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
    }
  } finally {
    if (inProcessLocks.get(lockPath) === tail) inProcessLocks.delete(lockPath);
    releaseQueue();
  }
}

/** Reads, mutates and durably writes `gateway.json` while holding the config lock. */
export async function updateWiseConfig<T>(
  configPath: string,
  mutate: (config: WiseGatewayConfig) => T | Promise<T>,
): Promise<T> {
  return withWiseConfigLock(configPath, async () => {
    // `readWiseConfig` returns a deep-frozen snapshot; clone before mutating.
    const config: WiseGatewayConfig = structuredClone(await readWiseConfig(configPath));
    const result = await mutate(config);
    await writeWiseConfig(config, configPath);
    return result;
  });
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function parseTarget(args: readonly string[], env: NodeJS.ProcessEnv): { target: string; remaining: string[] } {
  if (args[0] !== '--target') return { target: env.WISE_TARGET ?? 'local', remaining: [...args] };
  const value = args[1];
  if (!value?.trim() || value.startsWith('-')) {
    throw new WiseCliUsageError('--target requires a value: local or aristotele.');
  }
  const target = value.trim();
  if (target !== 'local' && target !== 'aristotele') {
    throw new WiseCliUsageError(`Unknown target "${target}". Use local or aristotele.`);
  }
  return { target, remaining: args.slice(2) };
}

export interface RunCliOptions {
  /** Arguments after the executable name; defaults to `process.argv.slice(2)`. */
  argv?: readonly string[];
  /** Environment overrides; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Path to `gateway.json`; defaults to `wiseConfigPath()`. */
  configPath?: string;
  /** Credential store; defaults to a new `WiseCredentialStore`. */
  credentials?: CredentialStore;
  /** Output sink; defaults to `stdout.write`. */
  write?: (text: string) => void;
  /** Injectable gateway starter for deterministic tests. */
  startGateway?: typeof startWiseGateway;
  /** Injectable SSH executor for deterministic tests. */
  spawn?: typeof spawnSync;
  /** Injectable target delegate for deterministic tests. */
  delegate?: (target: string, args: readonly string[]) => boolean;
  /** Injectable secret prompt for deterministic tests. */
  promptSecret?: () => Promise<string>;
  /** Grace period for in-flight requests on SIGINT/SIGTERM before connections are closed. */
  shutdownTimeoutMs?: number;
  /** Injectable home directory for LaunchAgent and log paths in tests. */
  homeDir?: string;
  /** Injectable platform for service commands in tests. */
  platform?: NodeJS.Platform;
}

function delegateToTarget(
  target: string,
  cliArgs: readonly string[],
  env: NodeJS.ProcessEnv,
  spawn: typeof spawnSync,
): boolean {
  if (target === 'local') return false;
  if (target !== 'aristotele') throw new WiseCliUsageError(`Unknown target "${target}". Use local or aristotele.`);
  const host = env.WISE_ARISTOTELE_SSH_HOST || 'aristotele.home';
  const nodeVersion = env.WISE_ARISTOTELE_NODE_VERSION || '24';
  if (!/^v?\d+(\.\d+){0,2}$/.test(nodeVersion)) throw new Error('WISE_ARISTOTELE_NODE_VERSION must be a Node version such as 24.');
  const wiseCommand = ['wise', ...cliArgs].map(shellQuote).join(' ');
  const commandLine = `source ~/.nvm/nvm.sh && nvm use ${shellQuote(nodeVersion)} --silent >/dev/null && ${wiseCommand}`;
  const sshArgs = ['-o', 'HostKeyAlias=aristotele', ...(stdin.isTTY && stdout.isTTY ? ['-t'] : []), host, commandLine];
  const result = spawn('ssh', sshArgs, { stdio: 'inherit' });
  if (result.error) throw new Error(`Could not run Wise on Aristotele: ${result.error.message}`);
  process.exitCode = result.status ?? 1;
  return true;
}

function usageText(configPath: string): string {
  return `Wise gateway and credential manager

Commands:
  wise key set <provider> [account]       Save a provider key in the host keyring
  wise key remove <provider> [account]    Remove a provider key from the host keyring
  wise key status                         Show configured provider/account status
  wise route set <id> <provider> <model> <baseURL> [account]
  wise route list                         List configured routes
  wise route remove <id>
  wise app-token create <app-id> <route> [route...]  Create a route-scoped token, shown once
  wise app-token revoke <app-id>
  wise gateway start [--host HOST] [--port PORT]
  wise service install [--host HOST] [--port PORT]
  wise service uninstall
  wise --target aristotele <command...>   Run a command on Aristotele over SSH
  wise target                             Show available targets

Config: ${configPath}
`;
}

function requireValue(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`${name} is required.`);
  return value.trim();
}

function promptSecret(): Promise<string> {
  if (!stdin.isTTY || !stdin.setRawMode) throw new Error('Secret input requires an interactive terminal.');
  return new Promise((resolve, reject) => {
    stdout.write('Provider API key (input hidden): ');
    stdin.setRawMode(true);
    stdin.resume();
    let secret = '';
    const onData = (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 3) {
          cleanup();
          stdout.write('\n');
          reject(new Error('Cancelled.'));
          return;
        }
        if (byte === 13 || byte === 10) {
          cleanup();
          stdout.write('\n');
          resolve(secret);
          return;
        }
        if (byte === 127 || byte === 8) secret = secret.slice(0, -1);
        else if (byte >= 32) secret += String.fromCharCode(byte);
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

function option(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  return requireValue(args[index + 1], name);
}

function launchAgentPath(homeDir = homedir()): string {
  return join(homeDir, 'Library', 'LaunchAgents', 'com.gi4nks.wise.gateway.plist');
}

function launchLogsDir(homeDir = homedir()): string {
  return join(homeDir, 'Library', 'Logs');
}

async function removeGatewayLogs(logsDir: string): Promise<void> {
  const entries = await readdir(logsDir).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  await Promise.all(entries
    .filter((name) => /^wise-gateway.*\.log$/.test(name))
    .map((name) => unlink(join(logsDir, name)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    })));
}

function escapeXML(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]!);
}

function launchctl(spawn: typeof spawnSync, ...args: string[]): void {
  const result = spawn('/bin/launchctl', args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `launchctl ${args[0]} failed (${result.status}).`);
}

async function installService(
  host: string,
  port: number,
  write: (text: string) => void,
  spawn: typeof spawnSync,
  homeDir: string,
  platform: NodeJS.Platform,
): Promise<void> {
  if (platform !== 'darwin') throw new Error('The service installer currently supports macOS launchd hosts.');
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('Could not determine the current macOS user ID.');
  const path = launchAgentPath(homeDir);
  const logs = launchLogsDir(homeDir);
  const args = [process.execPath, realpathSync(process.argv[1]!), 'gateway', 'start', '--host', host, '--port', String(port)];
  const argumentsXML = args.map((value) => `<string>${escapeXML(value)}</string>`).join('\n      ');
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.gi4nks.wise.gateway</string>
  <key>ProgramArguments</key><array>
      ${argumentsXML}
  </array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${escapeXML(join(logs, 'wise-gateway.log'))}</string>
  <key>StandardErrorPath</key><string>${escapeXML(join(logs, 'wise-gateway-error.log'))}</string>
</dict></plist>
`;
  await mkdir(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true, mode: 0o700 });
  await mkdir(logs, { recursive: true, mode: 0o700 });
  await writeFile(path, plist, { mode: 0o600 });
  await chmod(path, 0o600);
  try { launchctl(spawn, 'bootout', `gui/${uid}/com.gi4nks.wise.gateway`); } catch { /* first install */ }
  try {
    launchctl(spawn, 'bootstrap', `gui/${uid}`, path);
    launchctl(spawn, 'kickstart', '-k', `gui/${uid}/com.gi4nks.wise.gateway`);
  } catch (error) {
    // Never leave a stale plist behind that launchd would keep retrying on boot.
    await unlink(path).catch(() => {});
    try { launchctl(spawn, 'bootout', `gui/${uid}/com.gi4nks.wise.gateway`); } catch { /* not loaded */ }
    throw new Error(`LaunchAgent could not start: ${(error as Error).message}; removed stale plist ${path}.`);
  }
  write(`Wise gateway LaunchAgent installed for UID ${uid}; bound to ${host}:${port}.\n`);
}

/** Runs a Wise CLI invocation; injectable so commands can be tested deterministically. */
export async function runCli(options: RunCliOptions = {}): Promise<void> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const configPath = options.configPath ?? wiseConfigPath();
  const write = options.write ?? ((text: string) => { stdout.write(text); });
  const credentials = options.credentials ?? new WiseCredentialStore();
  const spawn = options.spawn ?? spawnSync;
  const promptForSecret = options.promptSecret ?? promptSecret;
  const delegate = options.delegate ?? ((target: string, args: readonly string[]) => delegateToTarget(target, args, env, spawn));
  const start = options.startGateway ?? startWiseGateway;
  const homeDir = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_DRAIN_MS;
  const { target, remaining } = parseTarget(argv, env);
  const [command, subcommand, ...args] = remaining;

  if (delegate(target, remaining)) return;
  if (command === 'target') {
    write(`local: this machine\naristotele: ${env.WISE_ARISTOTELE_SSH_HOST || 'aristotele.home'} via SSH\n`);
    return;
  }
  if (command === 'key' && subcommand === 'set') {
    const provider = requireValue(args[0], 'Provider').toLowerCase();
    const account = args[1]?.trim() || 'default';
    const secret = await promptForSecret();
    await credentials.set(provider, account, secret);
    write(`Saved ${provider}/${account} in the host credential store.\n`);
    return;
  }
  if (command === 'key' && subcommand === 'remove') {
    const provider = requireValue(args[0], 'Provider').toLowerCase();
    const account = args[1]?.trim() || 'default';
    const removed = await credentials.delete(provider, account);
    write(removed ? `Removed ${provider}/${account}.\n` : `No key found for ${provider}/${account}.\n`);
    return;
  }
  if (command === 'key' && subcommand === 'status') {
    const config = await readWiseConfig(configPath);
    const references = [...new Map(Object.values(config.routes).map((route) => [
      `${route.provider}/${route.credentialAccount}`,
      { provider: route.provider, account: route.credentialAccount },
    ])).values()];
    if (references.length === 0) write('No provider keys are referenced by routes.\n');
    for (const item of references) {
      let status: string;
      try {
        const exists = await credentials.get(item.provider, item.account);
        status = exists ? 'configured' : 'missing';
      } catch (error) {
        status = `unavailable (${(error as Error).message})`;
      }
      write(`${item.provider}/${item.account}: ${status}\n`);
    }
    return;
  }
  if (command === 'route' && subcommand === 'set') {
    const [rawId, rawProvider, rawModel, rawURL, rawAccount] = args;
    const id = validateRouteId(requireValue(rawId, 'Route ID'));
    const provider = requireValue(rawProvider, 'Provider').toLowerCase();
    const model = requireValue(rawModel, 'Model');
    const baseURL = validateBaseURL(requireValue(rawURL, 'Base URL'));
    const credentialAccount = rawAccount?.trim() || 'default';
    await updateWiseConfig(configPath, (config) => {
      config.routes[id] = { provider, model, baseURL, credentialAccount };
    });
    write(`Saved route ${id} -> ${provider}/${model}.\n`);
    return;
  }
  if (command === 'route' && subcommand === 'list') {
    const config = await readWiseConfig(configPath);
    for (const [id, route] of Object.entries(config.routes)) {
      write(`${id}: ${route.provider}/${route.model} @ ${route.baseURL} [${route.credentialAccount}]\n`);
    }
    if (Object.keys(config.routes).length === 0) write('No routes configured.\n');
    return;
  }
  if (command === 'route' && subcommand === 'remove') {
    const id = validateRouteId(requireValue(args[0], 'Route ID'));
    await updateWiseConfig(configPath, (config) => {
      if (!config.routes[id]) throw new Error(`Unknown route: ${id}`);
      delete config.routes[id];
    });
    write(`Removed route ${id}.\n`);
    return;
  }
  if (command === 'app-token' && subcommand === 'create') {
    const id = validateRouteId(requireValue(args[0], 'App ID'));
    const token = await updateWiseConfig(configPath, (config) => {
      if (config.appTokens[id]) throw new Error(`An app token already exists for ${id}; revoke it before rotating.`);
      const routeIds = [...new Set(args.slice(1).map(validateRouteId))];
      if (routeIds.length === 0) throw new Error('At least one allowed route ID is required.');
      const unknownRoutes = routeIds.filter((routeId) => !config.routes[routeId]);
      if (unknownRoutes.length > 0) throw new Error(`Unknown route(s): ${unknownRoutes.join(', ')}`);
      const created = createAppToken();
      config.appTokens[id] = { hash: hashAppToken(created), routes: routeIds };
      return created;
    });
    write(`Wise app token for ${id} (shown once):\n${token}\nStore it as a server-side secret.\n`);
    return;
  }
  if (command === 'app-token' && subcommand === 'revoke') {
    const id = validateRouteId(requireValue(args[0], 'App ID'));
    await updateWiseConfig(configPath, (config) => {
      if (!config.appTokens[id]) throw new Error(`No app token found for: ${id}`);
      delete config.appTokens[id];
    });
    write(`Revoked app token for ${id}.\n`);
    return;
  }
  if (command === 'gateway' && subcommand === 'start') {
    const host = parseWiseGatewayHost(option(args, '--host', '127.0.0.1'), 'Host');
    const port = parseWiseGatewayPort(option(args, '--port', '3917'), 'Port');
    const server = await start({ host, port, shutdownTimeoutMs });
    const address = server.address();
    write(`Wise gateway listening on ${typeof address === 'object' && address ? `${address.address}:${address.port}` : address}\n`);
    const stop = () => {
      const deadline = setTimeout(() => server.closeAllConnections(), shutdownTimeoutMs);
      deadline.unref?.();
      server.close(() => clearTimeout(deadline));
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    server.once('close', () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    });
    return;
  }
  if (command === 'service' && subcommand === 'install') {
    const host = parseWiseGatewayHost(option(args, '--host', '127.0.0.1'), 'Host');
    const port = parseWiseGatewayPort(option(args, '--port', '3917'), 'Port');
    await installService(host, port, write, spawn, homeDir, platform);
    return;
  }
  if (command === 'service' && subcommand === 'uninstall') {
    if (platform !== 'darwin') throw new Error('The service installer currently supports macOS launchd hosts.');
    const uid = process.getuid?.();
    if (uid === undefined) throw new Error('Could not determine the current macOS user ID.');
    try { launchctl(spawn, 'bootout', `gui/${uid}/com.gi4nks.wise.gateway`); } catch { /* not loaded */ }
    await unlink(launchAgentPath(homeDir)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    await removeGatewayLogs(launchLogsDir(homeDir));
    write('Wise gateway LaunchAgent and logs removed.\n');
    return;
  }
  if (command === '--help' || command === '-h' || subcommand === '--help' || subcommand === '-h') {
    write(`Wise gateway and credential manager\n\n${[
      'wise key set <provider> [account]',
      'wise key remove <provider> [account]',
      'wise key status',
      'wise route set <id> <provider> <model> <baseURL> [account]',
      'wise route list',
      'wise route remove <id>',
      'wise app-token create <app-id> <route> [route...]',
      'wise app-token revoke <app-id>',
      'wise gateway start [--host HOST] [--port PORT]',
    ].join('\n')}\n`);
    return;
  }
  throw new WiseCliUsageError();
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return /(?:^|[\\/])cli\.(?:ts|js|mjs|cjs)$/.test(realpathSync(entry));
  } catch {
    return false;
  }
}

if (isCliEntry()) {
  void runCli().catch((error: unknown) => {
    if (error instanceof WiseCliUsageError) {
      stdout.write(`wise: ${error.message}\n${usageText(wiseConfigPath())}`);
      process.exitCode = 2;
    } else {
      stdout.write(`wise: ${(error as Error).message}\n`);
      process.exitCode = 1;
    }
  });
}
