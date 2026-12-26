import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  assertWiseEgressAllowed,
  createWiseEgressValidator,
  createWiseGatewayHandler,
  createWiseGatewayModel,
  listWiseGatewayModels,
  WiseCredentialUnavailableError,
  WiseEgressDeniedError,
  WisePayloadTooLargeError,
  type WiseGatewayOptions,
} from './index';

const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

describe('Wise gateway client', () => {
  it('creates an AI SDK model reference using only the Wise app token', () => {
    expect(() => createWiseGatewayModel('writing', {
      baseURL: 'http://wise.test/v1',
      token: 'wise-app-token',
    })).not.toThrow();
  });

  it('lists only Wise route IDs with the app-scoped token', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [
      { id: 'notes-fast', object: 'model', owned_by: 'wise' },
      { id: 'notes-deep', object: 'model', owned_by: 'wise' },
      { name: 'malformed' },
    ] }));
    const models = await listWiseGatewayModels({
      baseURL: 'http://wise.test/v1/', token: 'app-token', fetch: fetcher as typeof fetch,
    });
    expect(models.map((model) => model.id)).toEqual(['notes-fast', 'notes-deep']);
    expect(fetcher).toHaveBeenCalledWith('http://wise.test/v1/models', expect.objectContaining({
      headers: { authorization: 'Bearer app-token' },
    }));
  });

  it('reports gateway discovery errors without exposing the token', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 }));
    await expect(listWiseGatewayModels({
      baseURL: 'http://wise.test/v1', token: 'secret-token', fetch: fetcher,
    })).rejects.toThrow('HTTP 401');
  });

});

describe('Wise gateway handler', () => {
  const appToken = 'app-token';
  const validAuth = { authorization: `Bearer ${appToken}` };
  const authenticateByTokenHash = (hash: string) => hash === tokenHash(appToken) ? 'homo' : undefined;
  const completionRequest = (overrides: RequestInit = {}, path = '/v1/chat/completions') =>
    new Request(`http://wise.test${path}`, {
      method: 'POST',
      headers: { ...validAuth, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [] }),
      ...overrides,
    });

  it('requires authorizeRoute, hash-indexed authentication, and resolveRoute', () => {
    const base = {
      authenticateByTokenHash,
      resolveRoute: vi.fn(),
      fetch: vi.fn<typeof fetch>(),
    } as unknown as WiseGatewayOptions;
    expect(() => createWiseGatewayHandler(base)).toThrow('requires authorizeRoute');
    expect(() => createWiseGatewayHandler({
      ...base,
      authorizeRoute: undefined,
    } as unknown as WiseGatewayOptions)).toThrow('requires authorizeRoute');
    expect(() => createWiseGatewayHandler({
      authorizeRoute: () => true,
      resolveRoute: vi.fn(),
    } as unknown as WiseGatewayOptions)).toThrow('requires authenticateByTokenHash');
    expect(() => createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
    } as unknown as WiseGatewayOptions)).toThrow('requires resolveRoute');
  });

  it('rejects unauthenticated calls before resolving a route', async () => {
    const lookup = vi.fn().mockResolvedValue(undefined);
    const authorizeRoute = vi.fn();
    const resolveRoute = vi.fn();
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash: lookup,
      authorizeRoute,
      resolveRoute,
    });
    const response = await handler(completionRequest({ headers: { authorization: 'Bearer unknown' } }));

    expect(response.status).toBe(401);
    expect(lookup).toHaveBeenCalledWith(tokenHash('unknown'));
    expect(authorizeRoute).not.toHaveBeenCalled();
    expect(resolveRoute).not.toHaveBeenCalled();
  });

  it('looks up only the SHA-256 digest of the Bearer token', async () => {
    const lookup = vi.fn(authenticateByTokenHash);
    const listRoutes = vi.fn(() => ['writing']);
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash: lookup,
      authorizeRoute: () => true,
      listRoutes,
      resolveRoute: vi.fn(),
    });
    const response = await handler(new Request('http://wise.test/v1/models', { headers: validAuth }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: 'writing', owned_by: 'wise' }] });
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith(tokenHash(appToken));
    expect(lookup.mock.calls[0][0]).not.toContain(appToken);
    expect(listRoutes).toHaveBeenCalledWith('homo');
  });

  it('enforces strict Bearer auth and exact paths unconditionally', async () => {
    const resolveRoute = vi.fn();
    const authorizeRoute = vi.fn(() => true);
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute,
      resolveRoute,
      fetch: vi.fn<typeof fetch>(),
    });

    expect((await handler(new Request('http://wise.test/healthz'))).status).toBe(200);
    expect((await handler(new Request('http://wise.test/v1/healthz'))).status).toBe(200);
    for (const [method, path] of [
      ['GET', '/v1/healthz/'],
      ['GET', '/v1/models/extra'],
      ['GET', '/prefix/v1/models'],
      ['POST', '/v1/chat/completions/'],
      ['POST', '/v1/chat/completions/extra'],
    ] as const) {
      const response = await handler(new Request(`http://wise.test${path}`, {
        method,
        headers: validAuth,
        body: method === 'POST' ? JSON.stringify({ model: 'writing', messages: [] }) : undefined,
      }));
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    expect(resolveRoute).not.toHaveBeenCalled();
    expect(authorizeRoute).not.toHaveBeenCalled();

    for (const authorization of [appToken, 'Basic YXBwLXRva2Vu', `Bearer ${appToken} extra`]) {
      const response = await handler(completionRequest({ headers: { authorization } }));
      expect(response.status, authorization).toBe(401);
    }
    expect(resolveRoute).not.toHaveBeenCalled();
    expect(authorizeRoute).not.toHaveBeenCalled();
  });

  it('routes the request and keeps the provider credential on the upstream hop', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: [DONE]\n', {
      headers: { 'content-type': 'text/event-stream' },
    }));
    const authorizeRoute = vi.fn((_token, id) => id === 'writing');
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute,
      resolveRoute: (id) => id === 'writing'
        ? { baseURL: 'https://provider.test/v1', model: 'vendor/model', apiKey: 'provider-secret' }
        : undefined,
      fetch: fetcher,
    });
    const response = await handler(completionRequest({
      body: JSON.stringify({ model: 'writing', messages: [], stream: true }),
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toContain('[DONE]');
    expect(authorizeRoute).toHaveBeenCalledWith(appToken, 'writing');
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://provider.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret');
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'vendor/model', stream: true });
  });

  it('enforces route permissions and filters the model catalog by app token', async () => {
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: (_token, routeId) => routeId === 'writing',
      listRoutes: () => ['writing'],
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model' }),
      fetch: vi.fn<typeof fetch>(),
    });
    const models = await handler(new Request('http://wise.test/v1/models', { headers: validAuth }));
    expect(await models.json()).toMatchObject({ data: [{ id: 'writing' }] });

    const denied = await handler(completionRequest({
      body: JSON.stringify({ model: 'private-route', messages: [] }),
    }));
    expect(denied.status).toBe(403);
  });

  it('maps typed errors to 400/413/403/503 without exposing secrets', async () => {
    expect(new WisePayloadTooLargeError().status).toBe(413);
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
      resolveRoute: () => {
        throw new WiseCredentialUnavailableError('Wise provider credential unavailable');
      },
      validateEgressURL: () => {
        throw new WiseEgressDeniedError('secret upstream');
      },
    });
    const unavailable = await handler(completionRequest());
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).toContain('Wise provider credential unavailable');

    const badBody = await handler(completionRequest({ body: '{ not json' }));
    expect(badBody.status).toBe(400);

    const noRouteId = await handler(completionRequest({ body: JSON.stringify({ messages: [] }) }));
    expect(noRouteId.status).toBe(400);

    const brokenAuth = createWiseGatewayHandler({
      authenticateByTokenHash: () => {
        throw new Error('secret database password');
      },
      authorizeRoute: () => true,
      resolveRoute: vi.fn(),
    });
    const authFailure = await brokenAuth(completionRequest());
    expect(authFailure.status).toBe(503);
    expect(await authFailure.text()).not.toContain('secret');
  });

  it('does not disclose upstream errors or credentials in gateway responses', async () => {
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model', apiKey: 'secret' }),
      fetch: vi.fn<typeof fetch>().mockRejectedValue(new Error('secret leaked by provider')),
    });
    const response = await handler(completionRequest());

    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('secret');
  });

  it('redacts upstream error bodies that could echo credentials', async () => {
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model', apiKey: 'secret' }),
      fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response('bad key: secret', { status: 401 })),
    });
    const response = await handler(completionRequest());

    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('secret');
  });

  it('propagates client aborts to the upstream request', async () => {
    let upstreamSignal: AbortSignal | undefined;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      upstreamSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        upstreamSignal?.addEventListener('abort', () => reject(new Error('upstream aborted')), { once: true });
      });
    });
    const controller = new AbortController();
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model' }),
      fetch: fetcher,
    });
    const pending = handler(completionRequest({ signal: controller.signal }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    controller.abort();
    const response = await pending;

    expect(response.status).toBe(502);
    expect(upstreamSignal?.aborted).toBe(true);
  });

  it('enforces per-route egress policies before calling upstream', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const handler = createWiseGatewayHandler({
      authenticateByTokenHash,
      authorizeRoute: () => true,
      resolveRoute: () => ({
        baseURL: 'http://169.254.169.254/v1',
        model: 'model',
        apiKey: 'secret',
      }),
      egressPolicies: { writing: { httpsOnly: false } },
      fetch: fetcher,
    });
    const response = await handler(completionRequest());

    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('secret');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('Wise gateway egress policy', () => {
  it('blocks metadata hosts and cleartext public/loopback URLs by default', () => {
    expect(() => assertWiseEgressAllowed('http://169.254.169.254/latest/meta-data', { httpsOnly: false }))
      .toThrow(WiseEgressDeniedError);
    expect(() => assertWiseEgressAllowed('http://provider.test/v1')).toThrow(WiseEgressDeniedError);
    expect(() => assertWiseEgressAllowed('http://127.0.0.1:11434/v1')).toThrow(WiseEgressDeniedError);
    expect(() => assertWiseEgressAllowed('https://provider.test/v1')).not.toThrow();
  });

  it('permits explicitly configured loopback, private and allowed hosts', () => {
    expect(() => assertWiseEgressAllowed('http://127.0.0.1:11434/v1', { allowLoopback: true })).not.toThrow();
    expect(() => assertWiseEgressAllowed('https://10.0.0.5/v1', { allowPrivateHosts: true })).not.toThrow();
    expect(() => assertWiseEgressAllowed('http://169.254.169.254/v1', {
      httpsOnly: false,
      allowedHosts: ['169.254.169.254'],
    })).not.toThrow();
    expect(() => assertWiseEgressAllowed('https://169.254.169.254/v1')).toThrow(WiseEgressDeniedError);
    expect(() => assertWiseEgressAllowed('https://metadata.google.internal/v1', { allowPrivateHosts: true }))
      .not.toThrow();
  });

  it('applies policies only to routes with an explicit entry', () => {
    const validate = createWiseEgressValidator({
      local: { allowLoopback: true },
      strict: { httpsOnly: true },
    });
    expect(() => validate('local', 'http://localhost:11434/v1')).not.toThrow();
    expect(() => validate('unconfigured', 'http://127.0.0.1:11434/v1')).not.toThrow();
    expect(() => validate('strict', 'http://127.0.0.1:11434/v1')).toThrow(WiseEgressDeniedError);
  });
});
