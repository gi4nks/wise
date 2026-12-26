import {
  createHarnessState,
  findNodes,
  reactHooks,
  renderWithHooks,
  resetHarness,
  type HarnessState,
  type RenderedNode,
} from './test-renderer';
import type { ProviderConfig } from '../core/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listModels } from '../core/factory';
import { ProviderKeyConfig } from './ProviderKeyConfig';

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

vi.mock('../core/factory', () => ({ listModels: vi.fn() }));

function cardOf(tree: RenderedNode[], title: string): RenderedNode {
  const card = findNodes(tree, (node) => node.type === 'div'
    && String(node.props.className ?? '').includes('card bg-base-200')
    && findNodes([node], (child) => child.type === 'h3' && child.text.startsWith(title)).length > 0)[0];
  if (!card) throw new Error(`Card ${title} not found`);
  return card;
}

function inputOf(card: RenderedNode, placeholder: string): RenderedNode {
  const input = findNodes([card], (node) => node.type === 'input' && node.props.placeholder === placeholder)[0];
  if (!input) throw new Error(`Input ${placeholder} not found`);
  return input;
}

describe('ProviderKeyConfig', () => {
  beforeEach(() => {
    resetHarness(harness);
    vi.mocked(listModels).mockReset();
  });

  it('renders provider cards from initialConfig and saves edited credentials', () => {
    const onSave = vi.fn();
    const initialConfig: ProviderConfig = {
      openai: { apiKey: 'sk-openai' },
      anthropic: { apiKey: 'sk-ant' },
      gemini: { apiKey: 'AIza' },
      ollama: { baseUrl: 'http://ollama.local:11434' },
      opencode: { apiKey: 'sk-zen', baseUrl: 'https://zen.test/v1' },
    };
    const render = () => renderWithHooks(harness, (
      <ProviderKeyConfig initialConfig={initialConfig} onSave={onSave} />
    ));
    let tree = render();
    expect(findNodes(tree, (n) => n.type === 'h3').map((h) => h.text.trim().split(' ')[0])).toEqual([
      'OpenAI', 'Anthropic', 'Gemini', 'Ollama', 'OpenCode',
    ]);
    expect(inputOf(cardOf(tree, 'OpenAI'), 'sk-...').props.value).toBe('sk-openai');
    expect(inputOf(cardOf(tree, 'Ollama'), 'http://localhost:11434').props.value).toBe('http://ollama.local:11434');

    inputOf(cardOf(tree, 'OpenAI'), 'sk-...').props.onChange({ target: { value: 'sk-rotated' } });
    tree = render();
    expect(inputOf(cardOf(tree, 'OpenAI'), 'sk-...').props.value).toBe('sk-rotated');

    // Editing one OpenCode field preserves the other.
    inputOf(cardOf(tree, 'OpenCode'), 'sk-...').props.onChange({ target: { value: 'sk-zen-new' } });
    tree = render();
    expect(inputOf(cardOf(tree, 'OpenCode'), 'https://opencode.ai/zen/v1').props.value).toBe('https://zen.test/v1');

    findNodes(tree, (n) => n.type === 'button' && n.text.includes('Salva configurazione'))[0].props.onClick();
    expect(onSave).toHaveBeenCalledWith({
      ...initialConfig,
      openai: { apiKey: 'sk-rotated' },
      opencode: { apiKey: 'sk-zen-new', baseUrl: 'https://zen.test/v1' },
    });
  });

  it('shows OK or Errore from the deterministic listModels probe', async () => {
    const initialConfig: ProviderConfig = {
      openai: { apiKey: 'sk-openai' },
      anthropic: { apiKey: 'sk-ant' },
    };
    const render = () => renderWithHooks(harness, <ProviderKeyConfig initialConfig={initialConfig} />);
    let tree = render();
    vi.mocked(listModels).mockResolvedValueOnce([
      { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai' },
    ]);

    await findNodes([cardOf(tree, 'OpenAI')], (n) => n.type === 'button' && n.text === 'Test')[0].props.onClick();
    tree = render();
    expect(listModels).toHaveBeenCalledWith('openai', initialConfig);
    expect(findNodes([cardOf(tree, 'OpenAI')], (n) => n.type === 'div' && n.text === 'OK')).toHaveLength(1);

    vi.mocked(listModels).mockResolvedValueOnce([]);
    await findNodes([cardOf(tree, 'Anthropic')], (n) => n.type === 'button' && n.text === 'Test')[0].props.onClick();
    tree = render();
    expect(findNodes([cardOf(tree, 'Anthropic')], (n) => n.type === 'div' && n.text === 'Errore')).toHaveLength(1);

    vi.mocked(listModels).mockRejectedValueOnce(new Error('network error'));
    await findNodes([cardOf(tree, 'OpenAI')], (n) => n.type === 'button' && n.text === 'Test')[0].props.onClick();
    tree = render();
    expect(findNodes([cardOf(tree, 'OpenAI')], (n) => n.type === 'div' && n.text === 'Errore')).toHaveLength(1);
  });
});
