#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, unlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { WiseCredentialStore } from './gateway/credential-store.js';
import {
  createAppToken,
  hashAppToken,
  readWiseConfig,
  validateBaseURL,
  validateRouteId,
  wiseConfigPath,
  writeWiseConfig,
} from './gateway/config.js';
import { startWiseGateway } from './gateway/service.js';

const credentialStore = new WiseCredentialStore();
const cliArgs = process.argv.slice(2);
const target = cliArgs[0] === '--target'
  ? cliArgs.splice(0, 2)[1]
  : process.env.WISE_TARGET ?? 'local';
const [command, subcommand, ...args] = cliArgs;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function delegateToTarget(): boolean {
  if (target === 'local') return false;
  if (target !== 'aristotele') throw new Error(`Unknown target "${target}". Use local or aristotele.`);
  const host = process.env.WISE_ARISTOTELE_SSH_HOST || 'aristotele.home';
  const nodeVersion = process.env.WISE_ARISTOTELE_NODE_VERSION || '24';
  if (!/^v?\d+(\.\d+){0,2}$/.test(nodeVersion)) throw new Error('WISE_ARISTOTELE_NODE_VERSION must be a Node version such as 24.');
  const wiseCommand = ['wise', ...cliArgs].map(shellQuote).join(' ');
  const commandLine = `source ~/.nvm/nvm.sh && nvm use ${shellQuote(nodeVersion)} --silent >/dev/null && ${wiseCommand}`;
  const sshArgs = ['-o', 'HostKeyAlias=aristotele', ...(stdin.isTTY && stdout.isTTY ? ['-t'] : []), host, commandLine];
  const result = spawnSync('ssh', sshArgs, { stdio: 'inherit' });
  if (result.error) throw new Error(`Could not run Wise on Aristotele: ${result.error.message}`);
  process.exitCode = result.status ?? 1;
  return true;
}

function usage(): never {
  stdout.write(`Wise gateway and credential manager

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

Config: ${wiseConfigPath()}
`);
  process.exit(2);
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

function launchAgentPath(): string {
  return join(homedir(), 'Library', 'LaunchAgents', 'com.gi4nks.wise.gateway.plist');
}

function escapeXML(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]!);
}

function launchctl(...args: string[]): void {
  const result = spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `launchctl ${args[0]} failed (${result.status}).`);
}

async function installService(host: string, port: number): Promise<void> {
  if (process.platform !== 'darwin') throw new Error('The service installer currently supports macOS launchd hosts.');
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('Could not determine the current macOS user ID.');
  const path = launchAgentPath();
  const logs = join(homedir(), 'Library', 'Logs');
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
  try { launchctl('bootout', `gui/${uid}/com.gi4nks.wise.gateway`); } catch { /* first install */ }
  try {
    launchctl('bootstrap', `gui/${uid}`, path);
    launchctl('kickstart', '-k', `gui/${uid}/com.gi4nks.wise.gateway`);
  } catch (error) {
    throw new Error(`LaunchAgent written to ${path}, but launchd could not start it: ${(error as Error).message}`);
  }
  stdout.write(`Wise gateway LaunchAgent installed for UID ${uid}; bound to ${host}:${port}.\n`);
}

async function main(): Promise<void> {
  if (delegateToTarget()) return;
  if (command === 'target') {
    stdout.write(`local: this machine\naristotele: ${process.env.WISE_ARISTOTELE_SSH_HOST || 'aristotele.home'} via SSH\n`);
    return;
  }
  if (command === 'key' && subcommand === 'set') {
    const provider = requireValue(args[0], 'Provider').toLowerCase();
    const account = args[1]?.trim() || 'default';
    const secret = await promptSecret();
    await credentialStore.set(provider, account, secret);
    stdout.write(`Saved ${provider}/${account} in the host credential store.\n`);
    return;
  }
  if (command === 'key' && subcommand === 'remove') {
    const provider = requireValue(args[0], 'Provider').toLowerCase();
    const account = args[1]?.trim() || 'default';
    const removed = await credentialStore.delete(provider, account);
    stdout.write(removed ? `Removed ${provider}/${account}.\n` : `No key found for ${provider}/${account}.\n`);
    return;
  }
  if (command === 'key' && subcommand === 'status') {
    const config = await readWiseConfig();
    const references = [...new Map(Object.values(config.routes).map((route) => [
      `${route.provider}/${route.credentialAccount}`,
      { provider: route.provider, account: route.credentialAccount },
    ])).values()];
    if (references.length === 0) stdout.write('No provider keys are referenced by routes.\n');
    for (const item of references) {
      const exists = await credentialStore.get(item.provider, item.account);
      stdout.write(`${item.provider}/${item.account}: ${exists ? 'configured' : 'missing'}\n`);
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
    const config = await readWiseConfig();
    config.routes[id] = { provider, model, baseURL, credentialAccount };
    await writeWiseConfig(config);
    stdout.write(`Saved route ${id} -> ${provider}/${model}.\n`);
    return;
  }
  if (command === 'route' && subcommand === 'list') {
    const config = await readWiseConfig();
    for (const [id, route] of Object.entries(config.routes)) {
      stdout.write(`${id}: ${route.provider}/${route.model} @ ${route.baseURL} [${route.credentialAccount}]\n`);
    }
    if (Object.keys(config.routes).length === 0) stdout.write('No routes configured.\n');
    return;
  }
  if (command === 'route' && subcommand === 'remove') {
    const id = validateRouteId(requireValue(args[0], 'Route ID'));
    const config = await readWiseConfig();
    if (!config.routes[id]) throw new Error(`Unknown route: ${id}`);
    delete config.routes[id];
    await writeWiseConfig(config);
    stdout.write(`Removed route ${id}.\n`);
    return;
  }
  if (command === 'app-token' && subcommand === 'create') {
    const id = validateRouteId(requireValue(args[0], 'App ID'));
    const config = await readWiseConfig();
    if (config.appTokens[id]) throw new Error(`An app token already exists for ${id}; revoke it before rotating.`);
    const routeIds = [...new Set(args.slice(1).map(validateRouteId))];
    if (routeIds.length === 0) throw new Error('At least one allowed route ID is required.');
    const unknownRoutes = routeIds.filter((routeId) => !config.routes[routeId]);
    if (unknownRoutes.length > 0) throw new Error(`Unknown route(s): ${unknownRoutes.join(', ')}`);
    const token = createAppToken();
    config.appTokens[id] = { hash: hashAppToken(token), routes: routeIds };
    await writeWiseConfig(config);
    stdout.write(`Wise app token for ${id} (shown once):\n${token}\nStore it as a server-side secret.\n`);
    return;
  }
  if (command === 'app-token' && subcommand === 'revoke') {
    const id = validateRouteId(requireValue(args[0], 'App ID'));
    const config = await readWiseConfig();
    if (!config.appTokens[id]) throw new Error(`No app token found for: ${id}`);
    delete config.appTokens[id];
    await writeWiseConfig(config);
    stdout.write(`Revoked app token for ${id}.\n`);
    return;
  }
  if (command === 'gateway' && subcommand === 'start') {
    const host = option(args, '--host', '127.0.0.1');
    const port = Number(option(args, '--port', '3917'));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
    const server = await startWiseGateway({ host, port });
    const address = server.address();
    stdout.write(`Wise gateway listening on ${typeof address === 'object' && address ? `${address.address}:${address.port}` : address}\n`);
    const stop = () => server.close(() => process.exit(0));
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }
  if (command === 'service' && subcommand === 'install') {
    const host = option(args, '--host', '127.0.0.1');
    if (!/^[a-zA-Z0-9.:_%+-]+$/.test(host)) throw new Error('Host must be an IP address or simple hostname.');
    const port = Number(option(args, '--port', '3917'));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
    await installService(host, port);
    return;
  }
  if (command === 'service' && subcommand === 'uninstall') {
    if (process.platform !== 'darwin') throw new Error('The service installer currently supports macOS launchd hosts.');
    const uid = process.getuid?.();
    if (uid === undefined) throw new Error('Could not determine the current macOS user ID.');
    try { launchctl('bootout', `gui/${uid}/com.gi4nks.wise.gateway`); } catch { /* not loaded */ }
    await unlink(launchAgentPath()).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    stdout.write('Wise gateway LaunchAgent removed.\n');
    return;
  }
  if (command === '--help' || command === '-h' || subcommand === '--help' || subcommand === '-h') {
    stdout.write(`Wise gateway and credential manager\n\n${[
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
  usage();
}

void main().catch((error: unknown) => {
  stdout.write(`wise: ${(error as Error).message}\n`);
  process.exitCode = 1;
});
