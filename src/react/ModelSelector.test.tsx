import {
  createHarnessState,
  findNodes,
  reactHooks,
  renderWithHooks,
  resetHarness,
  type HarnessState,
} from './test-renderer';
import type { ModelInfo } from '../core/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelSelector } from './ModelSelector';
import { useWise } from './WiseProvider';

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

vi.mock('./WiseProvider', () => ({ useWise: vi.fn() }));

const models: ModelInfo[] = [
  { id: 'claude-3-opus', name: 'Claude 3 Opus', provider: 'anthropic' },
  { id: 'claude-3-haiku', name: 'Claude 3 Haiku', provider: 'anthropic' },
  { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai' },
];

function setWiseState(state: { models?: ModelInfo[]; isLoading?: boolean; error?: string | null }) {
  vi.mocked(useWise).mockReturnValue({
    config: {},
    updateConfig: vi.fn(),
    models: state.models ?? [],
    isLoading: state.isLoading ?? false,
    error: state.error ?? null,
    refreshModels: vi.fn(),
  });
}

describe('ModelSelector', () => {
  beforeEach(() => {
    resetHarness(harness);
    vi.mocked(useWise).mockReset();
  });

  it('shows a spinner while loading with no models', () => {
    setWiseState({ isLoading: true });
    const tree = renderWithHooks(harness, <ModelSelector value={null} onChange={vi.fn()} />);
    expect(findNodes(tree, (n) => n.type === 'span' && n.text.includes('Caricamento modelli...'))).toHaveLength(1);
    expect(findNodes(tree, (n) => n.type === 'select')).toHaveLength(0);
  });

  it('shows the error when discovery fails with no models', () => {
    setWiseState({ error: 'network down' });
    const tree = renderWithHooks(harness, <ModelSelector value={null} onChange={vi.fn()} />);
    expect(findNodes(tree, (n) => n.type === 'div' && n.text.includes('Errore: network down'))).toHaveLength(1);
  });

  it('groups models by provider and filters to allowed providers', () => {
    setWiseState({ models });
    const all = renderWithHooks(harness, <ModelSelector value="gpt-4o" onChange={vi.fn()} />);
    const groups = findNodes(all, (n) => n.type === 'optgroup');
    expect(groups.map((g) => g.props.label)).toEqual(['ANTHROPIC', 'OPENAI']);
    expect(findNodes(all, (n) => n.type === 'option').map((o) => o.props.value)).toEqual([
      '', 'claude-3-opus', 'claude-3-haiku', 'gpt-4o',
    ]);
    expect(findNodes(all, (n) => n.type === 'select')[0].props.value).toBe('gpt-4o');

    const filtered = renderWithHooks(harness, (
      <ModelSelector value={null} onChange={vi.fn()} providers={['anthropic']} />
    ));
    expect(findNodes(filtered, (n) => n.type === 'optgroup').map((g) => g.props.label)).toEqual(['ANTHROPIC']);
    expect(findNodes(filtered, (n) => n.type === 'option').map((o) => o.props.value)).toEqual([
      '', 'claude-3-opus', 'claude-3-haiku',
    ]);
  });

  it('reports both model id and provider on selection', () => {
    setWiseState({ models });
    const onChange = vi.fn();
    const tree = renderWithHooks(harness, <ModelSelector value={null} onChange={onChange} />);
    const select = findNodes(tree, (n) => n.type === 'select')[0];
    select.props.onChange({ target: { value: 'gpt-4o' } });
    expect(onChange).toHaveBeenCalledWith('gpt-4o', 'openai');

    select.props.onChange({ target: { value: '' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
