import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const ROUTE_ID_PATTERN = '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$';
const APP_HASH_PATTERN = '^[0-9a-f]{64}$';
const BASE_URL_ERROR = 'Base URL must be an http(s) URL without embedded credentials, query, or fragment.';

const routeIdSchema = z.string().regex(new RegExp(ROUTE_ID_PATTERN), 'Route ID must be 1–64 characters: letters, numbers, dot, underscore, hyphen.');

/** Opt-in per-route egress restrictions applied to `baseURL` at runtime. */
export const wiseEgressPolicySchema = z.object({
  httpsOnly: z.boolean().optional(),
  allowLoopback: z.boolean().optional(),
  allowPrivateHosts: z.boolean().optional(),
  allowedHosts: z.array(z.string().trim().min(1)).optional(),
}).strict();

export const wiseRouteConfigSchema = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  baseURL: z.string().refine((value) => {
    try {
      validateBaseURL(value);
      return true;
    } catch {
      return false;
    }
  }, BASE_URL_ERROR),
  credentialAccount: z.string(),
  requiresCredential: z.boolean().optional(),
  egress: wiseEgressPolicySchema.optional(),
}).strict();

export const wiseAppTokenEntrySchema = z.object({
  hash: z.string().regex(new RegExp(APP_HASH_PATTERN), 'App-token hash must be a lowercase 64-character SHA-256 hex digest.'),
  routes: z.array(routeIdSchema),
}).strict();

export const wiseGatewayConfigSchema = z.object({
  version: z.literal(2),
  routes: z.record(routeIdSchema, wiseRouteConfigSchema),
  appTokens: z.record(z.string().trim().min(1), wiseAppTokenEntrySchema),
}).strict();

export type WiseEgressPolicy = z.infer<typeof wiseEgressPolicySchema>;
export type WiseRouteConfig = z.infer<typeof wiseRouteConfigSchema>;
export type WiseAppTokenEntry = z.infer<typeof wiseAppTokenEntrySchema>;
export type WiseGatewayConfig = z.infer<typeof wiseGatewayConfigSchema>;

/** Raised when `gateway.json` is unreadable or fails deep validation (fail closed). */
export class WiseConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WiseConfigError';
  }
}

export interface WiseConfigStat {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}

export interface WiseConfigSnapshot {
  readonly config: WiseGatewayConfig;
  readonly stat: WiseConfigStat | null;
  readonly appTokensByHash: ReadonlyMap<string, string>;
}

export function wiseConfigDirectory(): string {
  return process.env.WISE_CONFIG_DIR || join(homedir(), '.config', 'wise');
}

export function wiseConfigPath(): string {
  return join(wiseConfigDirectory(), 'gateway.json');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toConfigStat(info: { dev: number; ino: number; size: number; mtimeMs: number }): WiseConfigStat {
  return { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function createSnapshot(config: WiseGatewayConfig, fileStat: WiseConfigStat | null): WiseConfigSnapshot {
  return {
    config: deepFreeze(config),
    stat: fileStat,
    appTokensByHash: indexAppTokens(config),
  };
}

function emptySnapshot(): WiseConfigSnapshot {
  return createSnapshot({ version: 2, routes: {}, appTokens: {} }, null);
}

/** Cheap change detector for polling; returns `null` when the config file is absent. */
export async function statWiseConfig(path = wiseConfigPath()): Promise<WiseConfigStat | null> {
  try {
    return toConfigStat(await stat(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new WiseConfigError(`Cannot read Wise gateway config at ${path}: ${errorMessage(error)}`, { cause: error });
  }
}

export function sameWiseConfigStat(a: WiseConfigStat | null, b: WiseConfigStat | null): boolean {
  return a?.dev === b?.dev && a?.ino === b?.ino && a?.size === b?.size && a?.mtimeMs === b?.mtimeMs;
}

/** Reads and deep-validates `gateway.json` from one file descriptor; an absent file yields an empty snapshot. */
export async function loadWiseConfigSnapshot(path = wiseConfigPath()): Promise<WiseConfigSnapshot> {
  let raw: string;
  let fileStat: WiseConfigStat;
  try {
    const handle = await open(path, 'r');
    try {
      fileStat = toConfigStat(await handle.stat());
      raw = await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptySnapshot();
    throw new WiseConfigError(`Cannot read Wise gateway config at ${path}: ${errorMessage(error)}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new WiseConfigError(`Cannot read Wise gateway config at ${path}: invalid JSON (${errorMessage(error)})`, { cause: error });
  }
  const result = wiseGatewayConfigSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`).join('; ');
    throw new WiseConfigError(`Cannot read Wise gateway config at ${path}: ${details}`);
  }
  return createSnapshot(result.data, fileStat);
}

/** Compatible adapter returning only the validated config object. */
export async function readWiseConfig(path = wiseConfigPath()): Promise<WiseGatewayConfig> {
  return (await loadWiseConfigSnapshot(path)).config;
}

/** Atomically replaces `gateway.json`, fsyncing the temp file and parent directory before rename. */
export async function writeWiseConfig(config: WiseGatewayConfig, path = wiseConfigPath()): Promise<void> {
  const directory = join(path, '..');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const temporary = `${path}.${process.pid}.tmp`;
  const file = await open(temporary, 'w', 0o600);
  try {
    await file.writeFile(`${JSON.stringify(config, null, 2)}\n`);
    await file.chmod(0o600);
    await file.sync();
  } finally {
    await file.close();
  }
  const parent = await open(directory, 'r');
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
  await rename(temporary, path);
}

export function createAppToken(): string {
  return `wise_${randomBytes(32).toString('base64url')}`;
}

export function hashAppToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** O(1) SHA-256 digest → app ID index; first app wins on duplicate digests. */
export function indexAppTokens(config: WiseGatewayConfig): ReadonlyMap<string, string> {
  const index = new Map<string, string>();
  for (const [appId, entry] of Object.entries(config.appTokens)) {
    if (!index.has(entry.hash)) index.set(entry.hash, appId);
  }
  return index;
}

function matchingApp(index: ReadonlyMap<string, string>, token: string): string | undefined {
  return index.get(hashAppToken(token));
}

export function hasAppToken(config: WiseGatewayConfig, token: string): boolean {
  return matchingApp(indexAppTokens(config), token) !== undefined;
}

export function appCanUseRoute(config: WiseGatewayConfig, token: string, routeId: string): boolean {
  const app = matchingApp(indexAppTokens(config), token);
  return Boolean(app && config.appTokens[app]?.routes.includes(routeId));
}

export function appRoutes(config: WiseGatewayConfig, token: string): string[] {
  const app = matchingApp(indexAppTokens(config), token);
  return app ? config.appTokens[app]?.routes.filter((id) => Boolean(config.routes[id])) ?? [] : [];
}

export function validateRouteId(id: string): string {
  const normalized = id.trim();
  if (!new RegExp(ROUTE_ID_PATTERN).test(normalized)) {
    throw new Error('Route ID must be 1–64 characters: letters, numbers, dot, underscore, hyphen.');
  }
  return normalized;
}

export function validateBaseURL(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(BASE_URL_ERROR);
  }
  return url.toString().replace(/\/$/, '');
}
