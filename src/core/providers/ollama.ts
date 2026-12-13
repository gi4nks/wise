import { createOllama } from 'ai-sdk-ollama';
import { ModelInfo, ListModelsOptions } from '../types';

export async function listOllamaModels(
  baseUrl: string = 'http://localhost:11434',
  options?: ListModelsOptions,
  apiKey?: string,
): Promise<ModelInfo[]> {
  try {
    const response = await fetch(`${baseUrl}/api/tags`, {
      signal: options?.signal,
      ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
    });

    if (!response.ok) {
      return [];
    }

    const data = await response.json();
    return data.models.map((model: any) => ({
      id: model.name,
      name: model.name,
      provider: 'ollama',
      description: `Ollama model ${model.name}`,
    }));
  } catch (_error) {
    // Ollama might not be running or signal aborted
    return [];
  }
}

export function createOllamaClient(baseUrl: string = 'http://localhost:11434', apiKey?: string) {
  return createOllama({
    baseURL: baseUrl,
    ...(apiKey ? { apiKey } : {}),
  });
}
