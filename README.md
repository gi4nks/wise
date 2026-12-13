# @gi4nks/wise

> Unified AI provider abstraction for the gi4nks monorepo.

Wise provides a consistent API to multiple AI providers and an opt-in host-local gateway for central credential ownership. Direct provider adapters remain available during application migration. The gateway currently routes OpenAI Chat Completions compatible endpoints.

## Features

- **Unified Access**: One point of entry for multiple AI providers.
- **Live Model Discovery**: Fetches available models directly from provider APIs (not hardcoded).
- **In-memory Cache**: Built-in TTL cache for model lists to optimize performance.
- **Vercel AI SDK Integration**: Directly creates `LanguageModel` objects for use with `ai` package.
- **React Ready**: Includes a global provider, model selector, and API key configuration components.
- **Host-local Gateway**: App-scoped tokens and allow-listed routes keep provider keys inside Wise.

## Installation

```bash
npm install @gi4nks/wise
```

## Wise gateway

The `@gi4nks/wise/gateway` entry point contains an AI SDK client model and a Fetch API handler for an OpenAI-compatible gateway. An application uses a Wise route ID and an app-scoped Wise token:

```ts
import { createWiseGatewayModel } from '@gi4nks/wise/gateway';

const model = createWiseGatewayModel('writing-default', {
  baseURL: process.env.WISE_GATEWAY_URL!,
  token: process.env.WISE_APP_TOKEN!,
});
```

The CLI stores provider keys in the host OS credential store and stores only route metadata and app-token digests in `~/.config/wise/gateway.json`. Start with `wise gateway start` (loopback by default). Configure a route with `wise route set <id> <provider> <model> <baseURL> [account]`; create a per-app token scoped to one or more routes with `wise app-token create <app-id> <route> [route...]`. Keep the printed token in the app's server-side secret store. Prefix a command with `wise --target aristotele` to administer the separate Aristotele installation over SSH. For step-by-step key, route, service, and app setup, see the [Italian gateway manual](docs/gateway-manual.it.md), [architecture](docs/gateway-architecture.md), and [migration queue](docs/gateway-migration.md).

For server-side route discovery, `listWiseGatewayModels({ baseURL, token, signal? })` calls the app-scoped `/models` endpoint and returns only route IDs allowed for that token. `createWiseGatewayModel(routeId, { baseURL, token })` uses the same route ID for AI SDK text generation. Neither API accepts or exposes upstream provider credentials.

## Usage

### Core API (Node.js / Server-side)

```ts
import { listAllModels, createAIModel } from '@gi4nks/wise';

const config = {
  anthropic: { apiKey: process.env.ANTHROPIC_API_KEY },
  gemini: { apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY },
  ollama: { baseUrl: 'http://localhost:11434' },
  omlx: { apiKey: process.env.OMLX_API_KEY, baseUrl: process.env.OMLX_BASE_URL },
  opencode: { apiKey: process.env.OPENCODE_API_KEY, baseUrl: process.env.OPENCODE_BASE_URL }
};

// List all available models across providers
const models = await listAllModels(config);

// Create a Vercel AI SDK model instance
const model = createAIModel('anthropic', 'claude-3-5-sonnet-20240620', config);

// Use with Vercel AI SDK
import { generateText } from 'ai';
const { text } = await generateText({
  model,
  prompt: 'Write a haiku about TypeScript.',
});
```

Ollama deployments usually need no key. If the server is protected by a bearer
token, set `ollama.apiKey`; Wise sends it for both `/api/tags` model discovery
and chat/completion requests.

### Local OpenAI-compatible server (oMLX)

oMLX uses its OpenAI-compatible `/v1` API. Set `baseUrl` to the API root and provide a non-empty placeholder key when the server does not require authentication:

```ts
import { createAIModel, listModels } from '@gi4nks/wise';

const config = {
  omlx: { apiKey: 'local', baseUrl: 'http://localhost:8000/v1' },
};

const models = await listModels('omlx', config);
const model = createAIModel('omlx', models[0].id, config);
```

Custom `baseUrl` values on Anthropic, Gemini, and OpenAI are also used for model discovery and model requests. Their URLs should point to the respective provider-compatible API root.

### React API

```tsx
import { WiseProvider, ModelSelector, ProviderKeyConfig } from '@gi4nks/wise/react';

function App() {
  const [config, setConfig] = useState(initialConfig);
  const [selectedModel, setSelectedModel] = useState(null);

  return (
    <WiseProvider config={config}>
      <div className="p-4 space-y-4">
        <h2 className="text-xl font-bold">AI Settings</h2>
        
        <ProviderKeyConfig 
          initialConfig={config} 
          onSave={(newConfig) => setConfig(newConfig)} 
        />
        
        <ModelSelector 
          value={selectedModel} 
          onChange={(id, provider) => setSelectedModel(id)} 
        />
      </div>
    </WiseProvider>
  );
}
```

## Development

- `make install`: Install dependencies
- `make build`: Build the package
- `make test`: Run tests
- `make lint`: Run linting

## License

MIT
