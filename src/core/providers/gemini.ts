import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { ModelInfo, ListModelsOptions } from '../types';

export async function listGeminiModels(
  apiKey: string,
  options?: ListModelsOptions,
  baseUrl?: string
): Promise<ModelInfo[]> {
  const base = baseUrl
    ? baseUrl.replace(/\/+$/, '')
    : 'https://generativelanguage.googleapis.com/v1beta';
  try {
    // Send the key as a header so it never appears in URLs, fetch errors or logs.
    const response = await fetch(
      `${base}/models`,
      {
        headers: { 'x-goog-api-key': apiKey },
        signal: options?.signal,
      }
    );

    if (!response.ok) {
      throw new Error(`Gemini API error: ${response.statusText}`);
    }

    const data = await response.json();
    return data.models
      .filter((model: any) =>
        model.supportedGenerationMethods.includes('generateContent')
      )
      .map((model: any) => {
        const id = model.name.replace('models/', '');
        return {
          id,
          name: model.displayName || id,
          provider: 'gemini',
          description: model.description,
        };
      });
  } catch (error) {
    // Fallback to stable static list if API call fails or key is invalid.
    // Never log raw Error objects or URLs, which could embed the API key.
    const message = error instanceof Error ? error.message : String(error);
    const redacted = (apiKey ? message.split(apiKey).join('[REDACTED]') : message)
      .replace(/([?&](?:key|api_key|apikey|access_token|token)=)[^&\s]+/gi, '$1[REDACTED]')
      .replace(/(Bearer\s+)[^\s,"']+/gi, '$1[REDACTED]');
    console.error(`Gemini model discovery failed: ${redacted}`);
    return [
      { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', provider: 'gemini', description: 'Fast and efficient' },
      { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', provider: 'gemini', description: 'High intelligence' },
      { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', provider: 'gemini', description: 'Balanced speed' },
      { id: 'gemini-2.0-flash-lite-preview-02-05', name: 'Gemini 2.0 Flash Lite', provider: 'gemini' },
    ];
  }
}

export function createGeminiClient(apiKey: string, baseUrl?: string) {
  return createGoogleGenerativeAI({
    apiKey,
    ...(baseUrl ? { baseURL: baseUrl } : {}),
  });
}
