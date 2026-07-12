# Unsloth Studio setup guide for Locopi

Locopi supports Unsloth Studio as a first-class authenticated local provider through its OpenAI-compatible API.

## Supported API surface

| Route | Locopi use |
| --- | --- |
| `GET /v1/models` | Model discovery. |
| `POST /v1/responses` | Preferred automatic inference route, including structured client tools and server-tool events. |
| `POST /v1/chat/completions` | Compatibility fallback when Responses is unavailable for the active backend/model. |

Automatic routing tries Responses and then Chat Completions. Responses generally depends on Unsloth's GGUF-backed `llama-server`; the fallback keeps other supported serving configurations usable.

## Start and configure Unsloth Studio

1. Start Unsloth Studio, normally on port 8888:

   ```bash
   unsloth studio -p 8888
   ```

2. Load a model in the Studio interface.
3. Open **Settings → API**, enable the API, and generate an `sk-unsloth-…` key.
4. In VS Code, run **Locopi: Select Provider** → **Unsloth Studio**.
5. Run **Locopi: Set API Key** and paste the generated key.

The provider selection sets the normal endpoint to `http://localhost:8888/v1` and enables API-key authentication. Locopi stores the key in VS Code SecretStorage, not `settings.json`.

An equivalent non-secret configuration is:

```json
{
  "locopi.provider": "unsloth-studio",
  "locopi.baseUrl": "http://localhost:8888/v1",
  "locopi.inferenceProtocol": "auto",
  "locopi.authMode": "apiKey"
}
```

## Reasoning

`locopi.reasoningMode` controls Unsloth's `enable_thinking` request option:

- `auto`: omit the field and preserve the model/server default.
- `on`: send `enable_thinking: true`.
- `off`: send `enable_thinking: false`.

Reasoning deltas are forwarded to VS Code's thinking UI when the active host API supports it.

## Client tools versus server tools

VS Code tools are client-managed: Locopi sends their schemas, VS Code executes approved calls, and Locopi replays results. This is the safe default.

Unsloth also offers Python, Bash, and web-search tools that execute on the **Unsloth server host**. Locopi does not enable them unless explicitly configured:

```json
{
  "locopi.unsloth.serverTools": ["python", "web_search"],
  "locopi.unsloth.sessionId": "trusted-project-session"
}
```

Enabling Python or Bash permits model-directed code or command execution with the Unsloth process's permissions. Only enable server tools for trusted models, prompts, and endpoints. Keep the array empty—or start Unsloth with `--disable-tools`—when VS Code-managed tools are sufficient.

When tools are enabled, Locopi forwards:

- `enable_tools: true`
- `enabled_tools`: the explicit allowlist
- `session_id`: only when configured, to reuse server-side state such as a Python kernel

## Troubleshooting

### Authentication error

- Generate the key in Unsloth Studio's API settings.
- Run **Locopi: Set API Key** rather than placing the key in settings.
- Confirm `locopi.authMode` is `apiKey`.
- Confirm the URL includes `/v1` when using a custom address.

### Responses returns an unsupported-route error

Keep `locopi.inferenceProtocol` at `auto`; Locopi falls back to Chat Completions when the endpoint fails before emitting output. To force compatibility mode, select `chat-completions`.

### No models appear

- Confirm Unsloth Studio is listening on the configured port.
- Load a model in Studio.
- Verify `GET http://localhost:8888/v1/models` with the generated bearer token.
- Run **Locopi: Refresh Models**.

### Server tools do not run

- Confirm tools are enabled in Unsloth Studio and not disabled by `--disable-tools`.
- Add only the required names to `locopi.unsloth.serverTools`.
- Remember that an empty array intentionally sends no server-tool opt-in fields.