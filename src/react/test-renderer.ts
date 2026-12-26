import type { Context, ReactNode } from 'react';

/** Minimal deterministic hook harness: renders function components and flushes effects synchronously. */
export interface HarnessState {
  values: Map<string, unknown>;
  memos: Map<string, { deps: unknown[] | undefined; value: unknown }>;
  effects: Map<string, { deps: unknown[] | undefined; cleanup?: () => void }>;
  contexts: Map<symbol, unknown>;
  ids: WeakMap<object, number>;
  nextId: number;
  active: { prefix: string; stateIdx: number; memoIdx: number; effectIdx: number };
  pendingEffects: Array<{ key: string; fn: () => void | (() => void); deps: unknown[] | undefined }>;
}

export interface RenderedNode {
  type: string;
  props: Record<string, any>;
  children: RenderedNode[];
  text: string;
}

export function createHarnessState(): HarnessState {
  return {
    values: new Map(),
    memos: new Map(),
    effects: new Map(),
    contexts: new Map(),
    ids: new WeakMap(),
    nextId: 0,
    active: { prefix: '', stateIdx: 0, memoIdx: 0, effectIdx: 0 },
    pendingEffects: [],
  };
}

export function resetHarness(state: HarnessState): void {
  state.values.clear();
  state.memos.clear();
  state.effects.clear();
  state.contexts.clear();
  state.ids = new WeakMap();
  state.nextId = 0;
  state.active = { prefix: '', stateIdx: 0, memoIdx: 0, effectIdx: 0 };
  state.pendingEffects = [];
}

function depsChanged(previous: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!previous || !next) return true;
  return previous.length !== next.length || previous.some((dep, index) => !Object.is(dep, next[index]));
}

function nextKey(state: HarnessState, kind: 'state' | 'memo' | 'effect'): string {
  const active = state.active;
  const index = kind === 'state' ? active.stateIdx++ : kind === 'memo' ? active.memoIdx++ : active.effectIdx++;
  return `${active.prefix}:${kind}:${index}`;
}

function componentKey(state: HarnessState, component: object): string {
  let id = state.ids.get(component);
  if (id === undefined) {
    id = state.nextId++;
    state.ids.set(component, id);
  }
  return `c${id}`;
}

/** Hook implementations to spread into `vi.mock('react', ...)` alongside the real React exports. */
export function reactHooks(state: HarnessState) {
  return {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const key = nextKey(state, 'state');
      if (!state.values.has(key)) {
        state.values.set(key, typeof initial === 'function' ? (initial as () => T)() : initial);
      }
      return [
        state.values.get(key) as T,
        (next: T | ((prev: T) => T)) => {
          const previous = state.values.get(key) as T;
          state.values.set(key, typeof next === 'function' ? (next as (prev: T) => T)(previous) : next);
        },
      ];
    },
    useMemo<T>(factory: () => T, deps: unknown[] | undefined): T {
      const key = nextKey(state, 'memo');
      const previous = state.memos.get(key);
      if (previous && !depsChanged(previous.deps, deps)) return previous.value as T;
      const value = factory();
      state.memos.set(key, { deps, value });
      return value;
    },
    useCallback<T>(callback: T, deps: unknown[] | undefined): T {
      return reactHooks(state).useMemo(() => callback, deps);
    },
    useEffect(factory: () => void | (() => void), deps: unknown[] | undefined): void {
      const key = nextKey(state, 'effect');
      if (depsChanged(state.effects.get(key)?.deps, deps)) {
        state.pendingEffects.push({ key, fn: factory, deps });
      }
    },
    createContext<T>(defaultValue: T): Context<T> {
      const id = Symbol('wise.context');
      return {
        _contextId: id,
        _defaultValue: defaultValue,
        Provider: { _contextId: id },
      } as unknown as Context<T>;
    },
    useContext<T>(context: Context<T>): T {
      const ctx = context as unknown as { _contextId: symbol; _defaultValue: T };
      return state.contexts.has(ctx._contextId)
        ? (state.contexts.get(ctx._contextId) as T)
        : ctx._defaultValue;
    },
  };
}

function renderNode(state: HarnessState, node: any): RenderedNode[] {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') {
    return [{ type: 'text', props: {}, children: [], text: String(node) }];
  }
  if (Array.isArray(node)) return node.flatMap((child) => renderNode(state, child));
  if (typeof node !== 'object' || !('type' in node)) return [];

  const { type, props = {} } = node;
  if (typeof type === 'function') {
    const previous = state.active;
    state.active = { prefix: componentKey(state, type), stateIdx: 0, memoIdx: 0, effectIdx: 0 };
    try {
      return renderNode(state, type(props));
    } finally {
      state.active = previous;
    }
  }
  if (type && typeof type === 'object' && typeof type._contextId === 'symbol') {
    const previous = state.contexts.get(type._contextId);
    const had = state.contexts.has(type._contextId);
    state.contexts.set(type._contextId, props.value);
    const rendered = renderNode(state, props.children);
    if (had) state.contexts.set(type._contextId, previous);
    else state.contexts.delete(type._contextId);
    return rendered;
  }
  if (type === undefined || type === Symbol.for('react.fragment')) {
    return renderNode(state, props.children);
  }
  const children = renderNode(state, props.children);
  return [{
    type: String(type),
    props,
    children,
    text: children.map((child) => child.text).join(''),
  }];
}

export function renderWithHooks(state: HarnessState, root: ReactNode): RenderedNode[] {
  state.pendingEffects = [];
  return renderNode(state, root);
}

export function flushEffects(state: HarnessState): void {
  const pending = state.pendingEffects.splice(0);
  for (const effect of pending) {
    state.effects.get(effect.key)?.cleanup?.();
    const cleanup = effect.fn();
    state.effects.set(effect.key, {
      deps: effect.deps,
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
    });
  }
}

export function findNodes(nodes: RenderedNode[], predicate: (node: RenderedNode) => boolean): RenderedNode[] {
  return nodes.flatMap((node) => [
    ...(predicate(node) ? [node] : []),
    ...findNodes(node.children, predicate),
  ]);
}
