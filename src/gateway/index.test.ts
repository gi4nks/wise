import { describe, expect, it, vi } from 'vitest';
import { createWiseGatewayHandler, createWiseGatewayModel, listWiseGatewayModels } from './index';

describe('Wise gateway', () => {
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

  it('rejects unauthenticated calls before resolving a route', async () => {
    const resolveRoute = vi.fn();
    const handler = createWiseGatewayHandler({
      authenticate: () => false,
      resolveRoute,
    });
    const response = await handler(new Request('http://wise.test/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'writing', messages: [] }),
    }));

    expect(response.status).toBe(401);
    expect(resolveRoute).not.toHaveBeenCalled();
  });

  it('routes the request and keeps the provider credential on the upstream hop', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: [DONE]\n', {
      headers: { 'content-type': 'text/event-stream' },
    }));
    const handler = createWiseGatewayHandler({
      authenticate: (token) => token === 'app-token',
      resolveRoute: (id) => id === 'writing'
        ? { baseURL: 'https://provider.test/v1', model: 'vendor/model', apiKey: 'provider-secret' }
        : undefined,
      fetch: fetcher,
    });
    const response = await handler(new Request('http://wise.test/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer app-token', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [], stream: true }),
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toContain('[DONE]');
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://provider.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret');
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'vendor/model', stream: true });
  });

  it('enforces route permissions and filters the model catalog by app token', async () => {
    const handler = createWiseGatewayHandler({
      authenticate: (token) => token === 'app-token',
      authorizeRoute: (_token, routeId) => routeId === 'writing',
      listRoutes: () => ['writing'],
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model' }),
      fetch: vi.fn<typeof fetch>(),
    });
    const models = await handler(new Request('http://wise.test/v1/models', {
      headers: { authorization: 'Bearer app-token' },
    }));
    expect(await models.json()).toMatchObject({ data: [{ id: 'writing' }] });

    const denied = await handler(new Request('http://wise.test/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer app-token' },
      body: JSON.stringify({ model: 'private-route', messages: [] }),
    }));
    expect(denied.status).toBe(403);
  });

  it('does not disclose upstream errors or credentials in gateway responses', async () => {
    const handler = createWiseGatewayHandler({
      authenticate: () => true,
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model', apiKey: 'secret' }),
      fetch: vi.fn<typeof fetch>().mockRejectedValue(new Error('secret leaked by provider')),
    });
    const response = await handler(new Request('http://wise.test/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer app-token' },
      body: JSON.stringify({ model: 'route', messages: [] }),
    }));

    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('secret');
  });

  it('redacts upstream error bodies that could echo credentials', async () => {
    const handler = createWiseGatewayHandler({
      authenticate: () => true,
      resolveRoute: () => ({ baseURL: 'https://provider.test/v1', model: 'model', apiKey: 'secret' }),
      fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response('bad key: secret', { status: 401 })),
    });
    const response = await handler(new Request('http://wise.test/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer app-token' },
      body: JSON.stringify({ model: 'route', messages: [] }),
    }));

    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('secret');
  });
});
