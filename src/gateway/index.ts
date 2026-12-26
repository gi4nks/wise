import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

export interface WiseGatewayClientOptions {
  /** Wise gateway origin, for example https://wise.internal.example/v1. */
  baseURL: string;
  /** Per-application Wise token. This is not a provider credential. */
  token: string;
  /** Optional fetch implementation, useful for controlled runtimes and tests. */
  fetch?: typeof fetch;
}

export interface WiseGatewayModelInfo {
  id: string;
  object?: string;
  owned_by?: string;
}

/** Lists only route IDs allowed for this application token. */
export async function listWiseGatewayModels(
  options: WiseGatewayClientOptions & { signal?: AbortSignal },
): Promise<WiseGatewayModelInfo[]> {
  if (!options.baseURL.trim()) throw new Error('Wise gateway URL is required');
  if (!options.token.trim()) throw new Error('Wise gateway token is required');
  const response = await (options.fetch ?? fetch)(`${options.baseURL.replace(/\/$/, '')}/models`, {
    headers: { authorization: `Bearer ${options.token}` },
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`Wise gateway model discovery failed (HTTP ${response.status})`);
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { data?: unknown }).data)) {
    throw new Error('Wise gateway returned an invalid model catalog');
  }
  return (payload as { data: unknown[] }).data.flatMap((item): WiseGatewayModelInfo[] => {
    if (!item || typeof item !== 'object' || typeof (item as { id?: unknown }).id !== 'string') return [];
    return [{ id: (item as { id: string }).id }];
  });
}

/**
 * Creates an AI SDK compatible model reference. The model name is a Wise route
 * ID configured on the gateway; provider credentials never enter this process.
 */
export function createWiseGatewayModel(
  routeId: string,
  options: WiseGatewayClientOptions,
) {
  if (!routeId.trim()) throw new Error('Wise gateway route ID is required');
  if (!options.token.trim()) throw new Error('Wise gateway token is required');

  const provider = createOpenAICompatible({
    name: 'wise-gateway',
    baseURL: options.baseURL.replace(/\/$/, ''),
    apiKey: options.token,
  });
  return provider.chatModel(routeId);
}

/** Thrown by `resolveRoute` when a route's provider credential is unavailable (503). */
export class WiseCredentialUnavailableError extends Error {
  constructor(message = 'Wise provider credential unavailable') {
    super(message);
    this.name = 'WiseCredentialUnavailableError';
  }
}

export interface WiseGatewayRoute {
  /** OpenAI-compatible upstream endpoint, including `/v1` when required. */
  baseURL: string;
  /** Upstream model identifier. */
  model: string;
  /** Resolved inside the gateway process and never returned to the client. */
  apiKey?: string;
  headers?: Record<string, string>;
}

export interface WiseGatewayOptions {
  /** Validate app-scoped tokens; return false for unknown/revoked tokens. */
  authenticate: (token: string) => boolean | Promise<boolean>;
  /** Enforce the app token's route allow-list. */
  authorizeRoute?: (token: string, routeId: string) => boolean | Promise<boolean>;
  /** Resolve an allow-listed route to its upstream and secret. */
  resolveRoute: (routeId: string) => WiseGatewayRoute | undefined | Promise<WiseGatewayRoute | undefined>;
  listRoutes?: (token: string) => string[] | Promise<string[]>;
  fetch?: typeof fetch;
}

/** Fetch handler for an OpenAI-compatible Wise gateway. Suitable for Node's
 * `http.createServer` via a small Request/Response adapter, or Fetch runtimes. */
export function createWiseGatewayHandler(options: WiseGatewayOptions) {
  const fetcher = options.fetch ?? fetch;

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname.endsWith('/healthz')) {
      return Response.json({ status: 'ok' });
    }
    const isModelsRequest = request.method === 'GET' && url.pathname.endsWith('/models');
    const isCompletionRequest = request.method === 'POST' && url.pathname.endsWith('/chat/completions');
    if (!isModelsRequest && !isCompletionRequest) {
      return Response.json({ error: { message: 'Not found' } }, { status: 404 });
    }

    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    let authenticated = false;
    try {
      authenticated = Boolean(token && await options.authenticate(token));
    } catch {
      return Response.json({ error: { message: 'Wise authentication store unavailable' } }, { status: 503 });
    }
    if (!authenticated) {
      return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    if (isModelsRequest) {
      const routes = await options.listRoutes?.(token!) ?? [];
      return Response.json({ data: routes.map((id) => ({ id, object: 'model', owned_by: 'wise' })) });
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      body = parsed as Record<string, unknown>;
    } catch {
      return Response.json({ error: { message: 'Invalid JSON request body' } }, { status: 400 });
    }

    const routeId = body.model;
    if (typeof routeId !== 'string' || !routeId.trim()) {
      return Response.json({ error: { message: 'A Wise route ID is required in model' } }, { status: 400 });
    }
    if (options.authorizeRoute && !(await options.authorizeRoute(token!, routeId))) {
      return Response.json({ error: { message: 'This app is not authorized for the requested Wise route' } }, { status: 403 });
    }
    let route: WiseGatewayRoute | undefined;
    try {
      route = await options.resolveRoute(routeId);
    } catch (error) {
      if (error instanceof WiseCredentialUnavailableError) {
        return Response.json({ error: { message: error.message } }, { status: 503 });
      }
      return Response.json({ error: { message: 'Wise credential store unavailable' } }, { status: 503 });
    }
    if (!route) {
      return Response.json({ error: { message: `Unknown Wise route: ${routeId}` } }, { status: 404 });
    }

    const upstreamURL = `${route.baseURL.replace(/\/$/, '')}/chat/completions`;
    const upstreamHeaders = new Headers(route.headers);
    upstreamHeaders.set('content-type', 'application/json');
    upstreamHeaders.set('accept', request.headers.get('accept') ?? 'application/json');
    if (route.apiKey) upstreamHeaders.set('authorization', `Bearer ${route.apiKey}`);

    const upstreamBody = { ...body, model: route.model };
    try {
      const upstream = await fetcher(upstreamURL, {
        method: 'POST',
        headers: upstreamHeaders,
        body: JSON.stringify(upstreamBody),
        signal: request.signal,
        redirect: 'error',
      });
      const responseHeaders = new Headers();
      for (const name of ['content-type', 'cache-control', 'x-request-id']) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return Response.json({ error: { message: 'Provider request failed', type: 'wise_upstream_error' } }, {
          status: upstream.status,
          headers: responseHeaders,
        });
      }
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    } catch {
      return Response.json({ error: { message: 'Wise upstream request failed' } }, { status: 502 });
    }
  };
}
