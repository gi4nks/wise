import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WiseCredentialStore, type CredentialStore } from './credential-store.js';
import {
  hashAppToken,
  loadWiseConfigSnapshot,
  sameWiseConfigStat,
  statWiseConfig,
  WiseConfigError,
  wiseConfigPath,
  type WiseConfigSnapshot,
} from './config.js';
import { WiseGatewayError, WisePayloadTooLargeError } from './errors.js';
import {
  assertWiseEgressAllowed,
  createStrictWiseGatewayHandler,
  WiseCredentialUnavailableError,
  type WiseGatewayRoute,
} from './index.js';

const MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;
const UNRESTRICTED_EGRESS = { httpsOnly: false, allowLoopback: true, allowPrivateHosts: true } as const;

/** Validates a bind host from the CLI or environment before handing it to `server.listen`. */
export function parseWiseGatewayHost(value: string, name = 'Host'): string {
  if (!value.trim() || !/^[a-zA-Z0-9.:_%+-]+$/.test(value)) {
    throw new Error(`${name} must be an IP address or simple hostname.`);
  }
  return value;
}

/** Validates a TCP port; `allowZero` permits ephemeral port `0` for tests. */
export function parseWiseGatewayPort(value: string | number, name = 'Port', allowZero = false): number {
  const port = typeof value === 'number' ? value : Number(value);
  const min = allowZero ? 0 : 1;
  if ((typeof value === 'string' && !value.trim()) || !Number.isInteger(port) || port < min || port > 65535) {
    throw new Error(`${name} must be an integer between ${min} and 65535.`);
  }
  return port;
}

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let exceeded = false;
    request.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > MAX_REQUEST_BODY_BYTES) {
        exceeded = true;
        reject(new WisePayloadTooLargeError());
        // Drain remaining bytes so the 413 response is not lost to a forced socket teardown.
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!exceeded) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', (error) => {
      if (!exceeded) reject(error);
    });
  });
}

async function sendResponse(response: Response, target: ServerResponse): Promise<void> {
  const reader = response.body?.getReader();
  let disconnected = false;
  const onDisconnect = () => {
    disconnected = true;
  };
  target.once('close', onDisconnect);
  target.once('error', onDisconnect);
  const cancelUpstream = async () => {
    if (reader) await reader.cancel().catch(() => {});
  };
  try {
    target.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    if (!reader) {
      if (!disconnected) target.end();
      return;
    }
    while (!disconnected) {
      const { done, value } = await reader.read();
      if (done) break;
      if (disconnected) {
        await cancelUpstream();
        return;
      }
      if (!target.write(value)) {
        await new Promise<void>((resolve) => {
          const settle = () => {
            target.off('drain', settle);
            target.off('close', settle);
            target.off('error', settle);
            resolve();
          };
          target.once('drain', settle);
          target.once('close', settle);
          target.once('error', settle);
        });
      }
    }
    if (disconnected) await cancelUpstream();
    else target.end();
  } catch (error) {
    await cancelUpstream();
    throw error;
  } finally {
    target.off('close', onDisconnect);
    target.off('error', onDisconnect);
    reader?.releaseLock();
  }
}

/** Immutable config snapshot cache refreshed on `(dev, ino, size, mtimeMs)` change or SIGHUP. */
class LiveWiseConfigLoader {
  private snapshot: WiseConfigSnapshot | null = null;
  private pending: Promise<WiseConfigSnapshot> | undefined;
  private dirty = false;

  constructor(private readonly path: string) {}

  invalidate(): void {
    this.dirty = true;
  }

  current(): Promise<WiseConfigSnapshot> {
    if (this.pending) return this.pending;
    const load = this.refresh();
    this.pending = load;
    const clear = () => {
      if (this.pending === load) this.pending = undefined;
    };
    load.then(clear, clear);
    return load;
  }

  private async refresh(): Promise<WiseConfigSnapshot> {
    try {
      if (this.snapshot && !this.dirty) {
        const currentStat = await statWiseConfig(this.path);
        if (sameWiseConfigStat(this.snapshot.stat, currentStat)) return this.snapshot;
      }
      const snapshot = await loadWiseConfigSnapshot(this.path);
      this.snapshot = snapshot;
      this.dirty = false;
      return snapshot;
    } catch (error) {
      // Fail closed: a corrupt or unreadable config must never serve a stale snapshot.
      this.snapshot = null;
      this.dirty = false;
      throw error;
    }
  }
}

export function createWiseGatewayServer(options: {
  /** Path to `gateway.json`; defaults to `wiseConfigPath()` and reloads live on change or SIGHUP. */
  configPath?: string;
  credentials?: CredentialStore;
  fetch?: typeof fetch;
}) {
  const credentials = options.credentials ?? new WiseCredentialStore();
  const liveConfig = new LiveWiseConfigLoader(options.configPath ?? wiseConfigPath());
  const currentConfig = async () => (await liveConfig.current()).config;

  const handle = createStrictWiseGatewayHandler({
    authenticateByTokenHash: async (tokenHash) => (await liveConfig.current()).appTokensByHash.get(tokenHash),
    authorizeRoute: async (token, routeId) => {
      const snapshot = await liveConfig.current();
      const appId = snapshot.appTokensByHash.get(hashAppToken(token));
      return Boolean(appId && snapshot.config.appTokens[appId]?.routes.includes(routeId));
    },
    listRoutes: async (appId) => {
      const config = await currentConfig();
      return config.appTokens[appId]?.routes.filter((id) => Boolean(config.routes[id])) ?? [];
    },
    resolveRoute: async (routeId): Promise<WiseGatewayRoute | undefined> => {
      const route = (await currentConfig()).routes[routeId];
      if (!route) return undefined;
      // Re-validate the resolved upstream URL on every request against the live config's egress policy.
      assertWiseEgressAllowed(route.baseURL, route.egress ?? UNRESTRICTED_EGRESS);
      if (route.requiresCredential === false) {
        return { baseURL: route.baseURL, model: route.model };
      }
      const apiKey = await credentials.get(route.provider, route.credentialAccount);
      if (!apiKey) {
        throw new WiseCredentialUnavailableError('Wise provider credential unavailable');
      }
      return { baseURL: route.baseURL, model: route.model, apiKey };
    },
    fetch: options.fetch,
  });

  const server = createServer(async (incoming, outgoing) => {
    const abortController = new AbortController();
    incoming.on('aborted', () => abortController.abort());
    outgoing.on('close', () => {
      if (!outgoing.writableEnded) abortController.abort();
    });
    try {
      const method = incoming.method ?? 'GET';
      const body = ['GET', 'HEAD'].includes(method) ? undefined : await readRequestBody(incoming);
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) value.forEach((item) => headers.append(name, item));
        else if (value !== undefined) headers.set(name, value);
      }
      const request = new Request(`http://${incoming.headers.host ?? '127.0.0.1'}${incoming.url ?? '/'}`, {
        method,
        headers,
        body,
        signal: abortController.signal,
      });
      await sendResponse(await handle(request), outgoing);
    } catch (error) {
      if (outgoing.headersSent) {
        outgoing.destroy();
      } else {
        const status = error instanceof WiseGatewayError
          ? error.status
          : error instanceof WiseConfigError ? 503 : 400;
        const message = error instanceof WiseGatewayError
          ? error.message
          : status === 503 ? 'Wise gateway configuration unavailable' : 'Invalid request';
        outgoing.writeHead(status, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify({ error: { message } }));
      }
    }
  });

  const onSighup = () => liveConfig.invalidate();
  process.on('SIGHUP', onSighup);
  server.once('close', () => process.off('SIGHUP', onSighup));

  return server;
}

export async function startWiseGateway(options: {
  host?: string;
  port?: number;
  configPath?: string;
  credentials?: CredentialStore;
  fetch?: typeof fetch;
  /** Grace period for in-flight requests before remaining connections are closed on shutdown. */
  shutdownTimeoutMs?: number;
}) {
  const server = createWiseGatewayServer({
    configPath: options.configPath,
    credentials: options.credentials,
    fetch: options.fetch,
  });
  const host = parseWiseGatewayHost(
    options.host ?? process.env.WISE_GATEWAY_HOST ?? '127.0.0.1',
    'WISE_GATEWAY_HOST',
  );
  const port = options.port !== undefined
    ? parseWiseGatewayPort(options.port, 'Port', true)
    : parseWiseGatewayPort(process.env.WISE_GATEWAY_PORT ?? '3917', 'WISE_GATEWAY_PORT');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const shutdown = () => {
    const deadline = setTimeout(
      () => server.closeAllConnections(),
      options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    );
    deadline.unref?.();
    server.close(() => clearTimeout(deadline));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.once('close', () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  });
  return server;
}
