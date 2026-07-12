# LM Studio setup guide for Locopi

This guide connects [LM Studio](https://lmstudio.ai/) to Locopi using Locopi's actual settings and LM Studio's documented local API behavior.

## What Locopi supports for LM Studio

Locopi treats LM Studio as one provider with three complementary inference protocols:

| Inference protocol | LM Studio API used | Best for |
| --- | --- | --- |
| `responses` | `POST /v1/responses` | Modern OpenAI-compatible events and VS Code custom tools. |
| `chat-completions` | `POST /v1/chat/completions` | Broad model/server compatibility and VS Code custom tools. |
| `lmstudio-rest` | `POST /api/v1/chat` | Native stateful response IDs, MCP integrations, reasoning, images, progress, and detailed usage. Native chat cannot accept arbitrary VS Code custom tools. |

With `locopi.inferenceProtocol: "auto"`, Locopi tries Responses, then Chat Completions, then native v1 when no VS Code custom tools are offered. Model discovery and lifecycle management layer `GET /api/v1/models` over the OpenAI-compatible catalog.

Use the server root as `locopi.baseUrl`:

```json
{
  "locopi.baseUrl": "http://localhost:1234"
}
```

Do **not** use settings like `locopi.lmStudio.baseUrl` or `locopi.lmStudio.apiKey`; those are not Locopi settings.

## Prerequisites

- VS Code compatible with Locopi's `^1.128.0` engine requirement.
- Locopi installed from this repository's packaged VSIX or a development checkout.
- LM Studio installed from the official [LM Studio download page](https://lmstudio.ai/download).
- A downloaded local model in LM Studio.

LM Studio officially supports macOS, Windows, and Linux, and can run local models such as Llama, Qwen, Mistral, DeepSeek R1, and others.

## 1. Install and open LM Studio

1. Download LM Studio from <https://lmstudio.ai/download>.
2. Install and launch LM Studio.
3. Download a model from LM Studio's model search/catalog UI.

Official LM Studio docs also show CLI workflows. For example, after installing LM Studio and its `lms` CLI, the API quickstart uses:

```bash
lms get ibm/granite-4-micro
```

## 2. Start LM Studio's API server

LM Studio's official server docs say to start the local API server from the **Developer** tab:

1. Open LM Studio.
2. Go to **Developer**.
3. Toggle **Start server**.

Alternatively, start it from a terminal:

```bash
lms server start
```

By default, LM Studio serves the API at:

```text
http://localhost:1234
```

LM Studio Server Settings include:

| Setting | Purpose |
| --- | --- |
| **Server Port** | Port for the local API server. Default examples use `1234`. |
| **Require Authentication** | Requires API clients to send an API token in `Authorization: Bearer ...`. Off by default. |
| **Serve on Local Network** | Allows other devices on the same LAN to reach the server. |
| **Enable CORS** | Allows browser apps from other origins to access the API. |
| **Just In Time Model Loading** | Lets LM Studio load models dynamically at request time. |

## 3. Verify LM Studio outside Locopi

With authentication disabled, verify OpenAI-compatible endpoints:

```bash
curl http://localhost:1234/v1/models
```

Verify LM Studio native REST v1 model metadata:

```bash
curl http://localhost:1234/api/v1/models
```

If authentication is enabled in LM Studio, add the official bearer token header:

```bash
curl http://localhost:1234/v1/models \
  -H "Authorization: Bearer $LM_API_TOKEN"
```

The native `GET /api/v1/models` response includes a `models` array with fields such as `key`, `display_name`, `architecture`, `max_context_length`, `capabilities`, and `loaded_instances`. Locopi uses that metadata when available.

## 4. Configure Locopi for LM Studio

Open VS Code settings and search for `Locopi`, or edit `settings.json`.

### Recommended: first-class LM Studio provider

Use this for normal VS Code Chat usage:

```json
{
  "locopi.baseUrl": "http://localhost:1234",
  "locopi.provider": "lmstudio-rest",
  "locopi.inferenceProtocol": "auto"
}
```

Why use the server root instead of `http://localhost:1234/v1`?

- Locopi derives `http://localhost:1234/v1` for OpenAI-compatible calls.
- Locopi can also probe `http://localhost:1234/api/v1/models` for LM Studio-native metadata.
- Keeping the root URL avoids breaking native metadata discovery.

To require one route, set `locopi.inferenceProtocol` to `responses`, `chat-completions`, or `lmstudio-rest`. Automatic routing is recommended because it preserves VS Code custom-tool compatibility while retaining native fallback.

### Native state and MCP integrations

Native chat preserves LM Studio response IDs across `@locopi` turns by default. Disable persistence with `locopi.lmstudio.statefulChat: false`. To offer MCP integrations already installed and trusted in LM Studio:

```json
{
  "locopi.inferenceProtocol": "lmstudio-rest",
  "locopi.lmstudio.mcpPlugins": ["mcp/playwright"]
}
```

Locopi forwards these IDs as native integrations but does not install, configure, or authorize them. Native streams expose model-load and prompt-processing progress, reasoning and message deltas, MCP execution progress/failures, token statistics, and continuation response IDs. Images are sent as native data-URL input items.

## 5. Select a model in Locopi

1. In VS Code, open the Command Palette.
2. Run **Locopi: Refresh Models**.
3. Run **Locopi: Select Model**.
4. Pick the model ID exposed by LM Studio.

You can also set the fallback model manually:

```json
{
  "locopi.model": "ibm/granite-4-micro"
}
```

Use the exact model ID returned by LM Studio. For native REST v1 metadata this is the model's `key`; for OpenAI-compatible metadata it is the model `id` returned from `/v1/models`.

> Locopi checks LM Studio native metadata when available. For OpenAI-compatible inference it auto-loads an unloaded selected model by default through `POST /api/v1/models/load`; disable this with `locopi.autoLoadModels: false`. Native chat can report its own just-in-time model-load progress.

## 6. Configure authentication, if enabled in LM Studio

By default, LM Studio does not require authentication. If you enable **Require Authentication** in LM Studio:

1. In LM Studio, open **Developer** → **Server Settings** → **Manage Tokens**.
2. Create and copy an API token.
3. In VS Code, run **Locopi: Set API Key**.
4. Paste the token.

Locopi stores the token in VS Code SecretStorage and sets:

```json
{
  "locopi.authMode": "apiKey"
}
```

Locopi sends the token as:

```http
Authorization: Bearer <token>
```

Do not put the token directly in `settings.json`.

## 7. Use Locopi in VS Code Chat

Use either path:

- Select a Locopi model from the VS Code Chat model picker.
- Mention `@locopi` in VS Code Chat.

By default, `@locopi` uses the selected Locopi chat model and falls back to `locopi.model` when the selected model is not from Locopi. To always use the configured fallback model:

```json
{
  "locopi.chatParticipantModelSource": "configured"
}
```

## Useful Locopi commands

| Command | Use |
| --- | --- |
| **Locopi: Manage** | Opens the Locopi management menu. |
| **Locopi: Show Status** | Shows provider, base URL, selected model, and auth status. |
| **Locopi: Select Provider** | Switches between OpenAI-compatible, LM Studio, Unsloth Studio, and Ollama. |
| **Locopi: Select Model** | Fetches local models and stores the selected fallback model. |
| **Locopi: Manage LM Studio Models** | Loads/unloads model instances, starts model downloads, and checks download status. |
| **Locopi: Set API Key** | Stores an API token in VS Code SecretStorage and enables API-key auth mode. |
| **Locopi: Clear API Key** | Removes the stored API token. |
| **Locopi: Refresh Models** | Refreshes Locopi models in VS Code. |
| **Locopi: Show Diagnostics** | Opens Locopi diagnostics. |

## Troubleshooting

### `ECONNREFUSED` or connection failed

- Start the LM Studio API server from the **Developer** tab, or run `lms server start`.
- Confirm the port in LM Studio Server Settings.
- Verify `locopi.baseUrl` is the server root, for example `http://localhost:1234`.
- Check the API directly with `curl http://localhost:1234/v1/models`.

### Locopi lists no models

- Download at least one model in LM Studio.
- Run **Locopi: Refresh Models**.
- Keep `locopi.baseUrl` at the LM Studio server root.
- Check both official LM Studio model-list endpoints:

```bash
curl http://localhost:1234/v1/models
curl http://localhost:1234/api/v1/models
```

### Selected model is not loaded

- Load the model in LM Studio before using it from Locopi.
- Or run **Locopi: Select Model** and choose a loaded model.
- `GET /api/v1/models` shows loaded native model instances in `loaded_instances`.

### Authentication fails

- LM Studio expects `Authorization: Bearer <token>`, not an `api-key` header.
- Use **Locopi: Set API Key** instead of storing a token in settings.
- Confirm `locopi.authMode` is `apiKey`.
- If testing manually, include `-H "Authorization: Bearer $LM_API_TOKEN"`.

### Tool calls do not work as expected

- Keep `locopi.inferenceProtocol` at `auto`, or require `responses`/`chat-completions` when using VS Code custom tools.
- Use native `lmstudio-rest` only for LM Studio-managed MCP integrations rather than arbitrary VS Code custom tools.
- Use a model trained for tool/function calling.
- Keep `locopi.toolCalling` at `auto`, or set it to `on` only when you know the model/server supports tools but metadata is missing.

### Remote machine setup

If LM Studio runs on another computer:

1. Enable **Serve on Local Network** in LM Studio Server Settings.
2. Set Locopi's base URL to that machine's address:

```json
{
  "locopi.baseUrl": "http://192.168.1.50:1234"
}
```

Use authentication and firewall rules before exposing the server beyond localhost.

## Official LM Studio references

- [LM Studio downloads](https://lmstudio.ai/download)
- [LM Studio as a Local LLM API Server](https://lmstudio.ai/docs/developer/core/server)
- [LM Studio Server Settings](https://lmstudio.ai/docs/developer/core/server/settings)
- [LM Studio Authentication](https://lmstudio.ai/docs/developer/core/authentication)
- [LM Studio REST API v1 overview](https://lmstudio.ai/docs/developer/rest)
- [LM Studio REST API quickstart](https://lmstudio.ai/docs/developer/rest/quickstart)
- [LM Studio REST API: list models](https://lmstudio.ai/docs/developer/rest/list)
- [LM Studio REST API: chat](https://lmstudio.ai/docs/developer/rest/chat)
- [LM Studio OpenAI-compatible endpoints](https://lmstudio.ai/docs/developer/openai-compat)

## Locopi settings used in this guide

| Setting | Recommended LM Studio value | Notes |
| --- | --- | --- |
| `locopi.baseUrl` | `http://localhost:1234` | LM Studio server root. |
| `locopi.provider` | `openai-compatible` | Recommended default. |
| `locopi.openaiEndpoint` | `chat-completions` | May be changed to `responses`. |
| `locopi.model` | Exact LM Studio model ID | Set by **Locopi: Select Model** or manually. |
| `locopi.authMode` | `none` or `apiKey` | `apiKey` is set by **Locopi: Set API Key**. |
| `locopi.endpointDiscovery` | Default | Probes OpenAI-compatible, LM Studio REST, and Ollama metadata. |
| `locopi.streamIdleTimeoutMs` | `120000` | Increase only if local generation is slow and still active. |

*Last updated: May 2026.*
