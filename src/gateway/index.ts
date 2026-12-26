import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  WiseBadRequestError,
  WiseCredentialUnavailableError,
  WiseEgressDeniedError,
  WiseGatewayError,
  wiseGatewayErrorResponse,
  WiseServiceUnavailableError,
} from './errors.js';

export {
  WiseBadRequestError,
  WiseCredentialUnavailableError,
  WiseEgressDeniedError,
  WiseGatewayError,
  WisePayloadTooLargeError,
  WiseServiceUnavailableError,
} from './errors.js';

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

/**
 * Temporary permissive adapter kept for existing embedders. New integrations must use
 * `createStrictWiseGatewayHandler`, which requires route authorization, exact paths,
 * strict Bearer auth, hash-indexed tokens, and opt-in egress checks.
 */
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

    return await forwardWiseCompletion(request, route, body, fetcher);
  };
}

/** Optional per-route egress restrictions applied to `route.baseURL` at runtime. */
export interface WiseGatewayEgressPolicy {
  /** Require https: (default true); loopback cleartext needs `allowLoopback: true`. */
  httpsOnly?: boolean;
  /** Permit loopback hosts (`localhost`, `127.0.0.0/8`, `::1`) for local Ollama/oMLX. */
  allowLoopback?: boolean;
  /** Permit RFC1918/link-private hosts (metadata hosts remain blocked unless explicitly listed). */
  allowPrivateHosts?: boolean;
  /** Explicit host or `host:port` allow-list; bypasses private/loopback and cleartext blocking. */
  allowedHosts?: string[];
}

/** Hardened gateway options: authorization and O(1) hash-indexed authentication are mandatory. */
export interface StrictWiseGatewayOptions {
  /** O(1) lookup keyed by lowercase hex SHA-256 digest of the Bearer app token; returns the app ID. */
  authenticateByTokenHash: (tokenHash: string) => string | undefined | Promise<string | undefined>;
  /** Enforce the app token's route allow-list. */
  authorizeRoute: (token: string, routeId: string) => boolean | Promise<boolean>;
  /** Resolve an allow-listed route to its upstream and secret. */
  resolveRoute: (routeId: string) => WiseGatewayRoute | undefined | Promise<WiseGatewayRoute | undefined>;
  /** List routes allowed for the authenticated app ID. */
  listRoutes?: (appId: string) => string[] | Promise<string[]>;
  /** Opt-in egress policies keyed by route ID; routes without a policy are unrestricted. */
  egressPolicies?: Readonly<Record<string, WiseGatewayEgressPolicy>>;
  /** Custom egress validator override (receives route ID and resolved baseURL). */
  validateEgressURL?: (baseURL: string) => void;
  fetch?: typeof fetch;
}

function assertValidWiseBaseURL(baseURL: string): URL {
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new WiseBadRequestError('Invalid Wise upstream base URL');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new WiseBadRequestError('Invalid Wise upstream base URL');
  }
  return url;
}

function parseIPv4(host: string): number | undefined {
  const parts = host.split('.');
  if (parts.length !== 4) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

function isIPv4In(host: string, network: string, prefixBits: number): boolean {
  const ip = parseIPv4(host);
  const base = parseIPv4(network);
  if (ip === undefined || base === undefined) return false;
  const mask = prefixBits === 0 ? 0 : (0xffffffff << (32 - prefixBits)) >>> 0;
  return (ip & mask) === (base & mask);
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', 'metadata', 'instance-data']);

/** Classifies a hostname for egress policy checks; DNS resolution itself is not performed. */
function classifyWiseHost(rawHost: string): 'loopback' | 'private' | 'public' {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';
  if (METADATA_HOSTS.has(host)) return 'private';
  const mappedIPv4 = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedIPv4) return classifyWiseHost(mappedIPv4[1]);
  if (host === '::1' || host === '::') return 'loopback';
  if (/^f[cd]/.test(host) || /^fe[89ab]/.test(host)) return 'private';
  if (isIPv4In(host, '127.0.0.0', 8)) return 'loopback';
  if (
    isIPv4In(host, '0.0.0.0', 8) ||
    isIPv4In(host, '10.0.0.0', 8) ||
    isIPv4In(host, '100.64.0.0', 10) ||
    isIPv4In(host, '169.254.0.0', 16) ||
    isIPv4In(host, '172.16.0.0', 12) ||
    isIPv4In(host, '192.0.0.0', 24) ||
    isIPv4In(host, '192.0.2.0', 24) ||
    isIPv4In(host, '192.168.0.0', 16) ||
    isIPv4In(host, '198.18.0.0', 15) ||
    isIPv4In(host, '198.51.100.0', 24) ||
    isIPv4In(host, '203.0.113.0', 24) ||
    isIPv4In(host, '224.0.0.0', 4) ||
    isIPv4In(host, '240.0.0.0', 4)
  ) return 'private';
  return 'public';
}

/** Asserts a resolved upstream baseURL satisfies a route's egress policy (throws 403 otherwise). */
export function assertWiseEgressAllowed(baseURL: string, policy: WiseGatewayEgressPolicy = {}): void {
  let url: URL;
  try {
    url = assertValidWiseBaseURL(baseURL);
  } catch {
    throw new WiseEgressDeniedError();
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowedHost = policy.allowedHosts?.some((entry) => {
    const normalized = entry.toLowerCase();
    return normalized === host || normalized === `${host}:${url.port}`;
  }) === true;
  const classification = classifyWiseHost(host);
  if (!allowedHost) {
    if (classification === 'private' && policy.allowPrivateHosts !== true) throw new WiseEgressDeniedError();
    if (classification === 'loopback' && policy.allowLoopback !== true) throw new WiseEgressDeniedError();
  }
  if ((policy.httpsOnly ?? true) && url.protocol !== 'https:' && !allowedHost) {
    if (!(classification === 'loopback' && policy.allowLoopback === true)) throw new WiseEgressDeniedError();
  }
}

/** Builds an opt-in per-route egress validator; routes without a policy entry are unrestricted. */
export function createWiseEgressValidator(
  policies: Readonly<Record<string, WiseGatewayEgressPolicy>> = {},
): (routeId: string, baseURL: string) => void {
  return (routeId, baseURL) => {
    const policy = policies[routeId];
    if (policy) assertWiseEgressAllowed(baseURL, policy);
  };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Accepts only `/healthz`, `/models`, `/chat/completions`, with an optional `/v1` API prefix. */
function strictGatewayPath(pathname: string): string | undefined {
  const path = pathname === '/v1' ? '' : pathname.startsWith('/v1/') ? pathname.slice(3) : pathname;
  if (path === '/healthz' || path === '/models' || path === '/chat/completions') return path;
  return undefined;
}

async function forwardWiseCompletion(
  request: Request,
  route: WiseGatewayRoute,
  body: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<Response> {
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
}

/**
 * Hardened Fetch handler for an OpenAI-compatible Wise gateway: exact paths, strict Bearer
 * auth, O(1) SHA-256 app-token index lookup, required route authorization, and opt-in
 * per-route HTTPS/egress policy enforcement.
 */
export function createStrictWiseGatewayHandler(options: StrictWiseGatewayOptions) {
  if (typeof options.authenticateByTokenHash !== 'function') {
    throw new TypeError('createStrictWiseGatewayHandler requires authenticateByTokenHash');
  }
  if (typeof options.authorizeRoute !== 'function') {
    throw new TypeError('createStrictWiseGatewayHandler requires authorizeRoute');
  }
  const fetcher = options.fetch ?? fetch;
  const validateEgress = options.validateEgressURL
    ? (_routeId: string, baseURL: string) => options.validateEgressURL!(baseURL)
    : createWiseEgressValidator(options.egressPolicies);

  return async function handleStrict(request: Request): Promise<Response> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return wiseGatewayErrorResponse(new WiseBadRequestError('Invalid request URL'));
    }
    const path = strictGatewayPath(url.pathname);
    if (path === '/healthz' && request.method === 'GET') {
      return Response.json({ status: 'ok' });
    }
    const isModelsRequest = path === '/models' && request.method === 'GET';
    const isCompletionRequest = path === '/chat/completions' && request.method === 'POST';
    if (!isModelsRequest && !isCompletionRequest) {
      return Response.json({ error: { message: 'Not found' } }, { status: 404 });
    }

    const authorization = request.headers.get('authorization');
    const match = authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }
    const token = match[1];
    let appId: string | undefined;
    try {
      appId = await options.authenticateByTokenHash(await sha256Hex(token));
    } catch {
      return wiseGatewayErrorResponse(new WiseServiceUnavailableError('Wise authentication store unavailable'));
    }
    if (!appId) {
      return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    if (isModelsRequest) {
      let routes: string[];
      try {
        routes = await options.listRoutes?.(appId) ?? [];
      } catch {
        return wiseGatewayErrorResponse(new WiseServiceUnavailableError('Wise authentication store unavailable'));
      }
      return Response.json({ data: routes.map((id) => ({ id, object: 'model', owned_by: 'wise' })) });
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new WiseBadRequestError('Invalid JSON request body');
      }
      body = parsed as Record<string, unknown>;
    } catch (error) {
      return wiseGatewayErrorResponse(error instanceof WiseGatewayError
        ? error
        : new WiseBadRequestError('Invalid JSON request body'));
    }

    const routeId = body.model;
    if (typeof routeId !== 'string' || !routeId.trim()) {
      return wiseGatewayErrorResponse(new WiseBadRequestError('A Wise route ID is required in model'));
    }
    let authorized: boolean;
    try {
      authorized = await options.authorizeRoute(token, routeId);
    } catch {
      return wiseGatewayErrorResponse(new WiseServiceUnavailableError('Wise authentication store unavailable'));
    }
    if (!authorized) {
      return Response.json({ error: { message: 'This app is not authorized for the requested Wise route' } }, { status: 403 });
    }

    let route: WiseGatewayRoute | undefined;
    try {
      route = await options.resolveRoute(routeId);
    } catch (error) {
      if (error instanceof WiseGatewayError) return wiseGatewayErrorResponse(error);
      return wiseGatewayErrorResponse(new WiseServiceUnavailableError('Wise credential store unavailable'));
    }
    if (!route) {
      return Response.json({ error: { message: `Unknown Wise route: ${routeId}` } }, { status: 404 });
    }

    try {
      assertValidWiseBaseURL(route.baseURL);
      validateEgress(routeId, route.baseURL);
    } catch (error) {
      return wiseGatewayErrorResponse(error instanceof WiseGatewayError
        ? error
        : new WiseEgressDeniedError());
    }

    return await forwardWiseCompletion(request, route, body, fetcher);
  };
}
