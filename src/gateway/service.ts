import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WiseCredentialStore, type CredentialStore } from './credential-store.js';
import {
  appCanUseRoute,
  appRoutes,
  hasAppToken,
  loadWiseConfigSnapshot,
  sameWiseConfigStat,
  statWiseConfig,
  WiseConfigError,
  wiseConfigPath,
  type WiseConfigSnapshot,
} from './config.js';
import {
  createWiseGatewayHandler,
  WiseCredentialUnavailableError,
  type WiseGatewayRoute,
} from './index.js';

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        reject(new Error('Request body exceeds 10 MiB.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

async function sendResponse(response: Response, target: ServerResponse): Promise<void> {
  target.writeHead(response.status, Object.fromEntries(response.headers.entries()));
  if (!response.body) {
    target.end();
    return;
  }
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!target.write(value)) await new Promise<void>((resolve) => target.once('drain', resolve));
    }
    target.end();
  } finally {
    reader.releaseLock();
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

  const handle = createWiseGatewayHandler({
    authenticate: async (token) => hasAppToken(await currentConfig(), token),
    authorizeRoute: async (token, routeId) => appCanUseRoute(await currentConfig(), token, routeId),
    listRoutes: async (token) => appRoutes(await currentConfig(), token),
    resolveRoute: async (routeId): Promise<WiseGatewayRoute | undefined> => {
      const route = (await currentConfig()).routes[routeId];
      if (!route) return undefined;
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
      if (outgoing.headersSent) outgoing.destroy();
      else if (error instanceof WiseConfigError) {
        outgoing.writeHead(503, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify({ error: { message: 'Wise gateway configuration unavailable' } }));
      } else {
        const status = (error as Error).message.includes('10 MiB') ? 413 : 400;
        outgoing.writeHead(status, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify({ error: { message: status === 413 ? 'Request too large' : 'Invalid request' } }));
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
}) {
  const server = createWiseGatewayServer({
    configPath: options.configPath,
    credentials: options.credentials,
    fetch: options.fetch,
  });
  const host = options.host ?? process.env.WISE_GATEWAY_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.WISE_GATEWAY_PORT ?? '3917');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}
