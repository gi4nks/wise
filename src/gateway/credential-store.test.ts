import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WiseCredentialStore } from './credential-store.js';

const keyring = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  fail: { get: false, set: false, delete: false },
}));

vi.mock('@napi-rs/keyring', () => ({
  Entry: class MockEntry {
    constructor(private readonly service: string, private readonly account: string) {}

    private get key(): string {
      return `${this.service}\0${this.account}`;
    }

    getPassword(): string | null {
      if (keyring.fail.get) throw new Error('keyring locked');
      return keyring.secrets.get(this.key) ?? null;
    }

    setPassword(secret: string): void {
      if (keyring.fail.set) throw new Error('keyring write failed');
      keyring.secrets.set(this.key, secret);
    }

    deletePassword(): boolean {
      if (keyring.fail.delete) throw new Error('keyring delete failed');
      return keyring.secrets.delete(this.key);
    }
  },
}));

describe('WiseCredentialStore', () => {
  const store = new WiseCredentialStore();

  beforeEach(() => {
    keyring.secrets.clear();
    keyring.fail.get = false;
    keyring.fail.set = false;
    keyring.fail.delete = false;
  });

  it('stores, reads, and deletes secrets under the Wise service and provider:account key', async () => {
    expect(await store.get('openrouter', 'primary')).toBeNull();
    await store.set('openrouter', 'primary', 'provider-secret');
    expect([...keyring.secrets.keys()]).toEqual(['com.gi4nks.wise.provider\0openrouter:primary']);
    expect(await store.get('openrouter', 'primary')).toBe('provider-secret');

    expect(await store.delete('openrouter', 'primary')).toBe(true);
    expect(await store.get('openrouter', 'primary')).toBeNull();
    expect(await store.delete('openrouter', 'primary')).toBe(false);
  });

  it('isolates credentials by provider and account', async () => {
    await store.set('openrouter', 'primary', 'secret-a');
    await store.set('openrouter', 'secondary', 'secret-b');
    await store.set('anthropic', 'primary', 'secret-c');

    expect(await store.get('openrouter', 'primary')).toBe('secret-a');
    expect(await store.get('openrouter', 'secondary')).toBe('secret-b');
    expect(await store.get('anthropic', 'primary')).toBe('secret-c');
    expect(keyring.secrets.size).toBe(3);
  });

  it('rejects empty secrets without writing to the keyring', async () => {
    await expect(store.set('openrouter', 'primary', '')).rejects.toThrow(
      'Provider credential cannot be empty.',
    );
    expect(keyring.secrets.size).toBe(0);
  });

  it('propagates keyring errors on get, set, and delete', async () => {
    keyring.fail.set = true;
    await expect(store.set('openrouter', 'primary', 'secret')).rejects.toThrow('keyring write failed');

    keyring.fail.set = false;
    await store.set('openrouter', 'primary', 'secret');
    keyring.fail.get = true;
    await expect(store.get('openrouter', 'primary')).rejects.toThrow('keyring locked');

    keyring.fail.delete = true;
    await expect(store.delete('openrouter', 'primary')).rejects.toThrow('keyring delete failed');
    expect(keyring.secrets.size).toBe(1);
  });
});
