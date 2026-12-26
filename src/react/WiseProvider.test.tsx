import {
  createHarnessState,
  flushEffects,
  reactHooks,
  renderWithHooks,
  resetHarness,
  type HarnessState,
} from './test-renderer';
import type { ModelInfo, WiseConfig } from '../core/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listAllModels } from '../core/factory';
import { WiseProvider, useWise } from './WiseProvider';

const harness = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  memos: new Map<string, { deps: unknown[] | undefined; value: unknown }>(),
  effects: new Map<string, { deps: unknown[] | undefined; cleanup?: () => void }>(),
  contexts: new Map<symbol, unknown>(),
  ids: new WeakMap<object, number>(),
  nextId: 0,
  active: { prefix: '', stateIdx: 0, memoIdx: 0, effectIdx: 0 },
  pendingEffects: [] as Array<{ key: string; fn: () => void | (() => void); deps: unknown[] | undefined }>,
})) as HarnessState;

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, ...reactHooks(harness) };
});

vi.mock('../core/factory', () => ({ listAllModels: vi.fn() }));

const models: ModelInfo[] = [
  { id: 'claude-3-opus', name: 'Claude 3 Opus', provider: 'anthropic' },
  { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai' },
];

const config: WiseConfig = {
  defaultProvider: 'anthropic',
  defaultModel: 'claude-3-opus',
  anthropic: { apiKey: 'sk-ant-test' },
};

describe('WiseProvider', () => {
  let latest: ReturnType<typeof useWise> | undefined;

  function Probe() {
    latest = useWise();
    return <span>{latest.models.length}</span>;
  }

  const renderProvider = (initial: WiseConfig = config) =>
    renderWithHooks(harness, <WiseProvider config={initial}><Probe /></WiseProvider>);

  /** Lets pending async model discovery settle and refreshes the captured context value. */
  const settle = async () => {
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    renderProvider();
  };

  beforeEach(() => {
    resetHarness(harness);
    latest = undefined;
    vi.mocked(listAllModels).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads models through the effect and exposes them via useWise', async () => {
    vi.mocked(listAllModels).mockResolvedValue(models);
    renderProvider();

    expect(latest?.isLoading).toBe(true);
    expect(latest?.error).toBeNull();
    expect(latest?.models).toEqual([]);
    expect(listAllModels).not.toHaveBeenCalled();

    flushEffects(harness);
    await settle();
    expect(listAllModels).toHaveBeenCalledWith(config);
    expect(latest?.isLoading).toBe(false);
    expect(latest?.models).toEqual(models);
  });

  it('reloads models when updateConfig or refreshModels is called', async () => {
    vi.mocked(listAllModels).mockResolvedValue(models);
    renderProvider();
    flushEffects(harness);
    await settle();
    expect(listAllModels).toHaveBeenCalledTimes(1);

    const updated: WiseConfig = { ...config, defaultModel: 'gpt-4o' };
    latest!.updateConfig({ defaultModel: 'gpt-4o' });
    renderProvider();
    expect(latest?.config).toEqual(updated);
    expect(latest?.isLoading).toBe(true);
    flushEffects(harness);
    await settle();
    expect(listAllModels).toHaveBeenLastCalledWith(updated);
    expect(listAllModels).toHaveBeenCalledTimes(2);
    expect(latest?.isLoading).toBe(false);

    await latest!.refreshModels();
    await settle();
    expect(listAllModels).toHaveBeenCalledTimes(3);
    expect(latest?.isLoading).toBe(false);
  });

  it('records failures in error and clears loading', async () => {
    vi.mocked(listAllModels).mockRejectedValue(new Error('provider offline'));
    renderProvider();
    flushEffects(harness);
    await settle();
    expect(latest?.error).toBe('provider offline');
    expect(latest?.isLoading).toBe(false);
    expect(latest?.models).toEqual([]);
  });

  it('throws a clear error when useWise is used outside WiseProvider', () => {
    function Orphan() {
      useWise();
      return null;
    }
    expect(() => renderWithHooks(harness, <Orphan />)).toThrow('useWise must be used within a WiseProvider');
  });
});
