import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppToken, hasAppToken, hashAppToken, readWiseConfig, validateBaseURL, validateRouteId, writeWiseConfig } from './config.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('Wise gateway config', () => {
  it('writes restrictive config containing only app-token digests and route metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'config', 'gateway.json');
    const token = createAppToken();
    const config = {
      version: 2 as const,
      routes: { writing: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'primary' } },
      appTokens: { homo: { hash: hashAppToken(token), routes: ['writing'] } },
    };

    await writeWiseConfig(config, path);

    expect(await readWiseConfig(path)).toEqual(config);
    expect(await readFile(path, 'utf8')).not.toContain(token);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(directory, 'config'))).mode & 0o777).toBe(0o700);
    expect(hasAppToken(config, token)).toBe(true);
    expect(hasAppToken(config, 'wrong-token')).toBe(false);
  });

  it('validates route identifiers and rejects embedded URL credentials', () => {
    expect(validateRouteId('writing.default')).toBe('writing.default');
    expect(() => validateRouteId('../provider')).toThrow();
    expect(validateBaseURL('https://api.example/v1')).toBe('https://api.example/v1');
    expect(() => validateBaseURL('https://user:pass@api.example/v1')).toThrow();
  });
});
