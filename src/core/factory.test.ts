import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createAIModel, listAllModels, listModels } from './factory';
import { modelCache } from './cache';

const clientFactories = vi.hoisted(() => ({
  createAnthropicClient: vi.fn(),
  createGeminiClient: vi.fn(),
  createOllamaClient: vi.fn(),
  createOpenAIClient: vi.fn(),
  createOpenCodeClient: vi.fn(),
  createOmlxClient: vi.fn(),
}));

vi.mock('./providers/anthropic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/anthropic')>()),
  createAnthropicClient: clientFactories.createAnthropicClient,
}));
vi.mock('./providers/gemini', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/gemini')>()),
  createGeminiClient: clientFactories.createGeminiClient,
}));
vi.mock('./providers/ollama', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/ollama')>()),
  createOllamaClient: clientFactories.createOllamaClient,
}));
vi.mock('./providers/openai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/openai')>()),
  createOpenAIClient: clientFactories.createOpenAIClient,
}));
vi.mock('./providers/opencode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/opencode')>()),
  createOpenCodeClient: clientFactories.createOpenCodeClient,
}));
vi.mock('./providers/omlx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./providers/omlx')>()),
  createOmlxClient: clientFactories.createOmlxClient,
}));

describe('listAllModels', () => {
  beforeEach(() => {
    modelCache.invalidateAll();
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('should call all providers and combine results', async () => {
    // Anthropic Mock
    (global.fetch as any).mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'claude-3-opus', display_name: 'Claude 3 Opus' }] }),
    }));

    // Gemini Mock
    (global.fetch as any).mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ models: [{ name: 'models/gemini-pro', supportedGenerationMethods: ['generateContent'] }] }),
    }));

    // Ollama Mock
    (global.fetch as any).mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ models: [{ name: 'llama3:latest' }] }),
    }));

    const config = {
      anthropic: { apiKey: 'test-key' },
      gemini: { apiKey: 'test-key' },
    };

    const models = await listAllModels(config);

    expect(models).toHaveLength(3);
    const ids = models.map(m => m.id);
    expect(ids).toContain('claude-3-opus');
    expect(ids).toContain('gemini-pro');
    expect(ids).toContain('llama3:latest');
  });

  it('should return static fallback models when API is unreachable', async () => {
    (global.fetch as any).mockRejectedValue(new Error('Network error'));
    
    const config = {
      anthropic: { apiKey: 'test-key' },
    };
    
    const models = await listAllModels(config);
    // Anthropic returns static fallback models when API is unreachable
    expect(models.length).toBeGreaterThan(0);
    expect(models.every(m => m.provider === 'anthropic')).toBe(true);
  });

  it('should list omlx models when omlx config is provided', async () => {
    // Ollama always calls fetch (no config guard), so return empty
    (global.fetch as any).mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ models: [] }),
    }));

    (global.fetch as any).mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'Qwen3.5-122B-A10B-4bit' }, { id: 'Step-3.5-Flash-8bit' }] }),
    }));

    const config = {
      omlx: { apiKey: 'test-key', baseUrl: 'http://lab-server:8010/v1' },
    };

    const models = await listAllModels(config);

    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({ id: 'Qwen3.5-122B-A10B-4bit', provider: 'omlx' });
  });

  it('should hash and normalize cache keys so API keys are never stored verbatim', async () => {
    const secret = 'sk-ant-plaintext-secret-987654321';
    const setSpy = vi.spyOn(modelCache, 'set');
    const getSpy = vi.spyOn(modelCache, 'get');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      (global.fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'claude-3-opus' }] }),
      });
      getSpy.mockImplementationOnce(() => {
        throw new Error(`request failed for key=${secret}`);
      });
      await listModels('anthropic', { anthropic: { apiKey: secret } });

      expect(errorSpy).toHaveBeenCalledOnce();
      const logged = String(errorSpy.mock.calls[0].join(' '));
      expect(logged).not.toContain(secret);
      expect(logged).toContain('[REDACTED]');

      (global.fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'claude-3-opus' }] }),
      });
      await listModels('anthropic', { anthropic: { apiKey: secret } });

      const cacheKey = setSpy.mock.calls[0][0];
      expect(cacheKey).toMatch(/^anthropic:[0-9a-f]{64}$/);
      expect(cacheKey).not.toContain(secret);
      for (const key of (modelCache as any).store.keys()) {
        expect(key).not.toContain(secret);
      }

      // Equivalent configs with different key order share the same normalized cache key.
      (global.fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'claude-3-opus' }] }),
      });
      await listModels('anthropic', { anthropic: { baseUrl: 'https://api.test', apiKey: secret } });
      expect((global.fetch as any).mock.calls.length).toBe(2);
    } finally {
      setSpy.mockRestore();
      getSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe('createAIModel', () => {
  function stub(factory: ReturnType<typeof vi.fn>, provider: string) {
    factory.mockImplementation((...args: unknown[]) =>
      (modelId: string) => ({ provider, args, modelId }),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    stub(clientFactories.createAnthropicClient, 'anthropic');
    stub(clientFactories.createGeminiClient, 'gemini');
    stub(clientFactories.createOllamaClient, 'ollama');
    stub(clientFactories.createOpenAIClient, 'openai');
    stub(clientFactories.createOpenCodeClient, 'opencode');
    stub(clientFactories.createOmlxClient, 'omlx');
  });

  it('dispatches keyed providers to their client factory with apiKey and baseUrl', () => {
    expect(createAIModel('anthropic', 'claude-3-opus', {
      anthropic: { apiKey: 'ant-key', baseUrl: 'https://ant.test' },
    })).toMatchObject({ provider: 'anthropic', args: ['ant-key', 'https://ant.test'], modelId: 'claude-3-opus' });

    expect(createAIModel('gemini', 'gemini-2.5-pro', {
      gemini: { apiKey: 'gem-key', baseUrl: 'https://gem.test' },
    })).toMatchObject({ provider: 'gemini', args: ['gem-key', 'https://gem.test'], modelId: 'gemini-2.5-pro' });

    expect(createAIModel('openai', 'gpt-4o', {
      openai: { apiKey: 'oai-key', baseUrl: 'https://oai.test' },
    })).toMatchObject({ provider: 'openai', args: ['oai-key', 'https://oai.test'], modelId: 'gpt-4o' });
  });

  it('dispatches ollama without requiring an API key and spreads extraBody without forcing think', () => {
    const modelFactory = vi.fn((modelId: string) => ({ provider: 'ollama', modelId }));
    clientFactories.createOllamaClient.mockImplementationOnce(() => modelFactory);

    expect(createAIModel('ollama', 'qwen3:latest', {
      ollama: {
        baseUrl: 'http://localhost:11434',
        apiKey: 'optional-key',
        extraBody: { think: false, num_ctx: 4096 },
      },
    })).toEqual({ provider: 'ollama', modelId: 'qwen3:latest' });
    expect(clientFactories.createOllamaClient).toHaveBeenCalledWith('http://localhost:11434', 'optional-key');
    expect(modelFactory).toHaveBeenCalledOnce();
    expect(modelFactory).toHaveBeenCalledWith('qwen3:latest', {
      think: false,
      num_ctx: 4096,
      options: { think: false, num_ctx: 4096 },
    });

    // Ollama works with no config at all (keyless local upstream).
    clientFactories.createOllamaClient.mockClear();
    createAIModel('ollama', 'llama3:latest', {});
    expect(clientFactories.createOllamaClient).toHaveBeenCalledWith(undefined, undefined);
  });

  it('dispatches opencode and omlx with their extraBody payloads', () => {
    expect(createAIModel('opencode', 'openai/gpt-4o', {
      opencode: { apiKey: 'oc-key', baseUrl: 'https://oc.test/v1', extraBody: { stream: true } },
    })).toMatchObject({
      provider: 'opencode',
      args: ['oc-key', 'https://oc.test/v1', { stream: true }],
      modelId: 'openai/gpt-4o',
    });

    expect(createAIModel('omlx', 'Qwen3.5-122B-A10B-4bit', {
      omlx: { apiKey: 'omlx-key', baseUrl: 'http://lab:8010/v1', extraBody: { temperature: 0.1 } },
    })).toMatchObject({
      provider: 'omlx',
      args: ['omlx-key', 'http://lab:8010/v1', { temperature: 0.1 }],
      modelId: 'Qwen3.5-122B-A10B-4bit',
    });
  });

  it('rejects missing API keys and unsupported providers before calling any client factory', () => {
    const cases: Array<[Parameters<typeof createAIModel>[0], RegExp]> = [
      ['anthropic', /Anthropic API key is missing/],
      ['gemini', /Gemini API key is missing/],
      ['openai', /OpenAI API key is missing/],
      ['opencode', /OpenCode API key is missing/],
      ['omlx', /oMLX API key is missing/],
      ['unknown' as any, /Unsupported provider: unknown/],
    ];
    for (const [provider, message] of cases) {
      expect(() => createAIModel(provider, 'some-model', {})).toThrow(message);
    }
    expect(Object.values(clientFactories).every((factory) => factory.mock.calls.length === 0)).toBe(true);
  });
});
