import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface WiseRouteConfig {
  provider: string;
  model: string;
  baseURL: string;
  credentialAccount: string;
}

export interface WiseGatewayConfig {
  version: 2;
  routes: Record<string, WiseRouteConfig>;
  appTokens: Record<string, { hash: string; routes: string[] }>;
}

export function wiseConfigDirectory(): string {
  return process.env.WISE_CONFIG_DIR || join(homedir(), '.config', 'wise');
}

export function wiseConfigPath(): string {
  return join(wiseConfigDirectory(), 'gateway.json');
}

export async function readWiseConfig(path = wiseConfigPath()): Promise<WiseGatewayConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || (parsed as WiseGatewayConfig).version !== 2) {
      throw new Error('unsupported config format');
    }
    const config = parsed as WiseGatewayConfig;
    if (!config.routes || typeof config.routes !== 'object' || !config.appTokens || typeof config.appTokens !== 'object') {
      throw new Error('invalid config structure');
    }
    return config;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 2, routes: {}, appTokens: {} };
    throw new Error(`Cannot read Wise gateway config at ${path}: ${(error as Error).message}`);
  }
}

export async function writeWiseConfig(config: WiseGatewayConfig, path = wiseConfigPath()): Promise<void> {
  const directory = join(path, '..');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}

export function createAppToken(): string {
  return `wise_${randomBytes(32).toString('base64url')}`;
}

export function hashAppToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function matchingApp(config: WiseGatewayConfig, token: string): string | undefined {
  const candidate = Buffer.from(hashAppToken(token));
  return Object.entries(config.appTokens).find(([, entry]) => {
    const expected = Buffer.from(entry.hash);
    return expected.length === candidate.length && timingSafeEqual(expected, candidate);
  })?.[0];
}

export function hasAppToken(config: WiseGatewayConfig, token: string): boolean {
  return matchingApp(config, token) !== undefined;
}

export function appCanUseRoute(config: WiseGatewayConfig, token: string, routeId: string): boolean {
  const app = matchingApp(config, token);
  return Boolean(app && config.appTokens[app]?.routes.includes(routeId));
}

export function appRoutes(config: WiseGatewayConfig, token: string): string[] {
  const app = matchingApp(config, token);
  return app ? config.appTokens[app]?.routes.filter((id) => Boolean(config.routes[id])) ?? [] : [];
}

export function validateRouteId(id: string): string {
  const normalized = id.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(normalized)) {
    throw new Error('Route ID must be 1–64 characters: letters, numbers, dot, underscore, hyphen.');
  }
  return normalized;
}

export function validateBaseURL(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Base URL must be an http(s) URL without embedded credentials, query, or fragment.');
  }
  return url.toString().replace(/\/$/, '');
}
