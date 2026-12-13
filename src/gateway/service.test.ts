import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CredentialStore } from './credential-store.js';
import { createAppToken, hashAppToken, type WiseGatewayConfig } from './config.js';
import { createWiseGatewayServer } from './service.js';

describe('Wise gateway service', () => {
  let server: ReturnType<typeof createWiseGatewayServer> | undefined;
  afterEach(async () => {
    if (!server?.listening) return;
    server.close();
    await once(server, 'close');
    server = undefined;
  });

  it('serves the OpenAI-compatible route with credentials fetched from the host store', async () => {
    const appToken = createAppToken();
    const config: WiseGatewayConfig = {
      version: 2,
      routes: {
        writing: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://provider.test/v1', credentialAccount: 'primary' },
      },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    };
    const credentials: CredentialStore = {
      get: vi.fn().mockResolvedValue('provider-secret'),
      set: vi.fn(),
      delete: vi.fn(),
    };
    const upstreamFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: [DONE]\n', {
      headers: { 'content-type': 'text/event-stream' },
    }));
    server = createWiseGatewayServer({ config, credentials, fetch: upstreamFetch });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not bind to a TCP port.');

    const models = await fetch(`http://127.0.0.1:${address.port}/v1/models`, {
      headers: { authorization: `Bearer ${appToken}` },
    });
    expect(await models.json()).toMatchObject({ data: [{ id: 'writing', owned_by: 'wise' }] });

    const completion = await fetch(`http://127.0.0.1:${address.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });
    expect(completion.status).toBe(200);
    expect(await completion.text()).toContain('[DONE]');
    expect(credentials.get).toHaveBeenCalledWith('openrouter', 'primary');
    const [url, init] = upstreamFetch.mock.calls[0];
    expect(url).toBe('https://provider.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret');
    expect(JSON.parse(String(init?.body)).model).toBe('vendor/model');

    const rejected = await fetch(`http://127.0.0.1:${address.port}/v1/models`, {
      headers: { authorization: 'Bearer invalid' },
    });
    expect(rejected.status).toBe(401);
  });
});
