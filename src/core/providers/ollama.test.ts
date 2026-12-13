import { beforeEach, describe, expect, it, vi } from 'vitest';

const createOllama = vi.hoisted(() => vi.fn(() => 'ollama-provider'));
vi.mock('ai-sdk-ollama', () => ({ createOllama }));

import { createOllamaClient, listOllamaModels } from './ollama';

describe('Ollama authentication', () => {
  beforeEach(() => {
    createOllama.mockClear();
    global.fetch = vi.fn();
  });

  it('passes an optional bearer key to the native chat provider', () => {
    createOllamaClient('http://ollama.local:8000', 'test-secret');
    expect(createOllama).toHaveBeenCalledWith({
      baseURL: 'http://ollama.local:8000',
      apiKey: 'test-secret',
    });
  });

  it('lists models with bearer auth when the server requires it', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ models: [{ name: 'gemma4:12b-mlx' }] }), { status: 200 }));
    await expect(listOllamaModels('http://ollama.local:8000', undefined, 'test-secret')).resolves.toMatchObject([
      { id: 'gemma4:12b-mlx', provider: 'ollama' },
    ]);
    expect(fetch).toHaveBeenCalledWith('http://ollama.local:8000/api/tags', expect.objectContaining({
      headers: { Authorization: 'Bearer test-secret' },
    }));
  });
});
