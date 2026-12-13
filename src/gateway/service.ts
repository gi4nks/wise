import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WiseCredentialStore, type CredentialStore } from './credential-store.js';
import { appCanUseRoute, appRoutes, hasAppToken, readWiseConfig, type WiseGatewayConfig } from './config.js';
import { createWiseGatewayHandler, type WiseGatewayRoute } from './index.js';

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

export function createWiseGatewayServer(options: {
  config: WiseGatewayConfig;
  credentials?: CredentialStore;
  fetch?: typeof fetch;
}) {
  const credentials = options.credentials ?? new WiseCredentialStore();
  const handle = createWiseGatewayHandler({
    authenticate: (token) => hasAppToken(options.config, token),
    authorizeRoute: (token, routeId) => appCanUseRoute(options.config, token, routeId),
    listRoutes: (token) => appRoutes(options.config, token),
    resolveRoute: async (routeId): Promise<WiseGatewayRoute | undefined> => {
      const route = options.config.routes[routeId];
      if (!route) return undefined;
      const apiKey = await credentials.get(route.provider, route.credentialAccount);
      return { baseURL: route.baseURL, model: route.model, apiKey: apiKey ?? undefined };
    },
    fetch: options.fetch,
  });

  return createServer(async (incoming, outgoing) => {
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
      else {
        const status = (error as Error).message.includes('10 MiB') ? 413 : 400;
        outgoing.writeHead(status, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify({ error: { message: status === 413 ? 'Request too large' : 'Invalid request' } }));
      }
    }
  });
}

export async function startWiseGateway(options: {
  host?: string;
  port?: number;
  config?: WiseGatewayConfig;
  credentials?: CredentialStore;
  fetch?: typeof fetch;
}) {
  const config = options.config ?? await readWiseConfig();
  const server = createWiseGatewayServer({ config, credentials: options.credentials, fetch: options.fetch });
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
