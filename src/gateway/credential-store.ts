import { Entry } from '@napi-rs/keyring';

export interface CredentialStore {
  get(provider: string, account: string): Promise<string | null>;
  set(provider: string, account: string, secret: string): Promise<void>;
  delete(provider: string, account: string): Promise<boolean>;
}

/** OS-owned credential store: macOS Keychain; Linux Secret Service/kernel keyring. */
export class WiseCredentialStore implements CredentialStore {
  private entry(provider: string, account: string): Entry {
    return new Entry('com.gi4nks.wise.provider', `${provider}:${account}`);
  }

  async get(provider: string, account: string): Promise<string | null> {
    return this.entry(provider, account).getPassword();
  }

  async set(provider: string, account: string, secret: string): Promise<void> {
    if (!secret) throw new Error('Provider credential cannot be empty.');
    this.entry(provider, account).setPassword(secret);
  }

  async delete(provider: string, account: string): Promise<boolean> {
    return this.entry(provider, account).deletePassword();
  }
}
