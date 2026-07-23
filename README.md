# Locopi

Bring local model servers into VS Code Chat.

Locopi is the local-provider split from Cocopi:

- **Cocopi**: Codex + Copilot.
- **Locopi**: local endpoints + Copilot.

Locopi is an unofficial VS Code extension for using local model endpoints from the editor. It adds Locopi models to the VS Code Chat model picker, provides an `@locopi` chat participant, offers optional local inline completions, and includes local status and diagnostics commands to help troubleshoot endpoint behavior.

The current implementation targets:

- LM Studio server-root discovery at `http://localhost:1234/`, including OpenAI-compatible `/v1` endpoints.
- LM Studio native REST v1 endpoints at `http://localhost:1234/api/v1`.
- Unsloth Studio authenticated OpenAI-compatible endpoints at `http://localhost:8888/v1`.
- llama.cpp server OpenAI-compatible endpoints, including capability metadata from `/models` or `/v1/models` when available.
- Ollama native endpoints at `http://localhost:11434`.

## Highlights

- **Use Locopi from VS Code Chat** — pick a Locopi model in the Chat model selector or mention `@locopi` directly.
- **Complete code locally** — enable optional Locopi inline completions backed by the same local endpoint.
- **Stay local by default** — talk to OpenAI-compatible, LM Studio, Unsloth Studio, or Ollama endpoints configured by `locopi.baseUrl`.
- **Discover local metadata** — list local models and layer provider metadata for context windows, vision, and tool-calling support when available.
- **Bridge tool calls** — normalize VS Code tool schemas for local OpenAI-compatible strict validators and repair nullable tool arguments before replay.
- **Manage local behavior in one dashboard** — inspect provider/model/auth state, endpoint capabilities, feature gates, context budgeting, utility routing, inline completion settings, and live instruction replacements.
- **Repair host text without persistence** — rewrite VS Code source instructions and tool descriptions through regex maps with in-memory capture and previews.
- **Diagnose safely** — inspect redacted local diagnostics when requests fail or streams look unexpected.
- **Keep credentials private** — store optional local endpoint tokens in VS Code SecretStorage.

## Requirements

- VS Code `^1.129.0` with the chat model provider and native Chat status proposal support used by this extension.
- A running local model server such as LM Studio, llama.cpp, or Ollama.
- Node.js `>=22` only if you build, test, or package Locopi from source.

Endpoint behavior, model capabilities, context limits, image input, and tool-calling support depend on the selected local server and loaded model.

## Quick start

1. Start a local server:
   - LM Studio: start its API server on `http://localhost:1234/`.
   - llama.cpp: start `llama-server` on `http://localhost:1234/`, or set `locopi.baseUrl` if you use another port.
   - Ollama: run Ollama on `http://localhost:11434` and select the Ollama provider.
2. Open VS Code Chat and select a Locopi model from the model picker, or mention `@locopi`.
3. If models are not visible yet, run **Locopi: Refresh Models**.

Locopi discovers models from the local endpoint. Use **Locopi: Select Model** only when you want to store a fallback model for `@locopi`.

To use local inline completions, run **Locopi: Show Inline Completion Options** and enable them. The default inline model mode is `auto`, which prefers advertised code/autocomplete models and falls back to `locopi.model`.

Run **Locopi: Show Status** to open the interactive dashboard. Changes made there are written to VS Code user settings. The replacement workbench captures only the latest source instructions and tool descriptions in extension-host memory; captured text is never written to settings, workspace storage, or SecretStorage.

Locopi also exposes a standard editor status-bar item that opens this dashboard and a native Chat status item that reports endpoint health. Core commands register before these optional status surfaces, so a host status API failure does not make commands such as **Locopi: Show Status** unavailable.

Locopi registers a fail-closed local-provider boundary before loading diagnostics or optional host features. Known Locopi model IDs remain routed through Locopi when optional activation or model discovery fails, preventing VS Code from silently substituting a non-local provider. Full-provider request errors still propagate to VS Code for its normal retry and error handling.

Locopi follows Cocopi's VS Code host behavior wherever local backend capabilities permit. See the [Cocopi parity matrix](./docs/cocopi-parity.md) for aligned features, intentional backend differences, and remaining shared-host gaps.

### Use Locopi in Agent Host sessions

VS Code 1.129 can route Locopi's BYOK models into its built-in Copilot SDK harness when Agent Host and its BYOK-model bridge are enabled. VS Code owns the Agent Host process, protocol, and SDK runtime; Locopi continues to use its existing language-model provider and does not install or launch the Copilot SDK or CLI.

The current bridge forwards text, tool definitions, tool calls, and tool results to Locopi. It does not preserve Locopi thinking or usage data parts, so standard VS Code Chat remains the fullest experience for streamed reasoning and endpoint-reported usage.

Agent Host session-management tools reach Locopi through the ordinary tool-definition path, with VS Code owning execution, confirmation prompts, and safety limits. A message beginning with `!` is different: Agent Host intercepts and runs that terminal command locally before any model request, so the command is not sent to Locopi or the configured local endpoint.

## Setup: LM Studio

Locopi's defaults are already aimed at LM Studio's local server. Select **LM Studio** for native model management plus capability-aware inference routing.

1. Install [LM Studio](https://lmstudio.ai/) and download a local model.
2. Start the local API server:
   - In LM Studio, open **Developer** and toggle **Start server**.
   - Or run `lms server start` from a terminal if the LM Studio CLI is installed.
3. Open VS Code Chat and select a Locopi model from the model picker, or ask through `@locopi`.

Locopi discovers LM Studio's `/v1` and `/api/v1` metadata from the server root, advertises discovered models to VS Code Chat, and auto-loads selected LM Studio models when LM Studio supports it.

Optional LM Studio notes:

- Run **Locopi: Refresh Models** only if the model picker needs a refresh after starting LM Studio or downloading a model.
- Run **Locopi: Select Model** only to store a fallback model for `@locopi` when no Locopi model is selected in VS Code Chat.
- Automatic LM Studio inference prefers `/v1/responses`, falls back to `/v1/chat/completions`, and can use native `/api/v1/chat` when no VS Code custom tools are offered.
- Select `lmstudio-rest` as `locopi.inferenceProtocol` to require native chat. Native chat supports LM Studio MCP integrations, stateful response IDs, images, reasoning, and rich load/prompt progress, but cannot accept arbitrary VS Code custom tool definitions.
- Configure installed LM Studio MCP plugin IDs with `locopi.lmstudio.mcpPlugins`. Locopi does not provision or authorize those integrations.
- If LM Studio **Require Authentication** is enabled, run **Locopi: Set API Key** and paste the LM Studio token. Locopi stores it in VS Code SecretStorage and sends it as a bearer token.
- See [`docs/lmstudio-setup-guide.md`](./docs/lmstudio-setup-guide.md) for the detailed LM Studio guide.

## Setup: Unsloth Studio

1. Start Unsloth Studio, normally with `unsloth studio -p 8888`, and load a model.
2. In **Settings → API**, create an `sk-unsloth-…` API key.
3. Run **Locopi: Select Provider** → **Unsloth Studio**.
4. Run **Locopi: Set API Key** and store the generated key in VS Code SecretStorage.

Locopi uses Unsloth's `/v1/responses` endpoint first and falls back to `/v1/chat/completions`. Responses generally requires a GGUF-backed `llama-server`; Chat Completions remains the compatibility fallback. Client-side VS Code tools, vision, reasoning, structured tool calls, and usage are handled through Locopi's shared OpenAI-compatible pipeline.

Unsloth's Python, Bash, and web-search tools run **on the Unsloth host**. Locopi leaves them disabled by default. Enabling `locopi.unsloth.serverTools` permits model-directed server-side actions; only enable trusted tools against a trusted endpoint. For pure VS Code-managed agent tools, leave this setting empty or start Unsloth with `--disable-tools`.

See [`docs/unsloth-studio-setup-guide.md`](./docs/unsloth-studio-setup-guide.md) for detailed setup, reasoning, fallback, and server-tool security guidance.

## Setup: llama.cpp

Locopi uses llama.cpp through the same OpenAI-compatible provider. The only Locopi setting you usually need is the server root if your llama.cpp server does not run on Locopi's default `http://localhost:1234`.

1. Install or build llama.cpp with the server binary available as `llama-server`.
2. Download a GGUF model.
3. Start the server on Locopi's default port for zero Locopi configuration:

   ```powershell
   llama-server -m "C:\models\model.gguf" --host 127.0.0.1 --port 1234 --ctx-size 8192
   ```

   If you keep llama.cpp's default `8080` port instead, set `locopi.baseUrl` to `http://localhost:8080` in VS Code Settings.

4. Open VS Code Chat and select a Locopi model from the model picker, or ask through `@locopi`.

Optional llama.cpp notes:

- If you use a GPU-enabled build, add the llama.cpp GPU flags that match your install, such as `--n-gpu-layers`.
- Keep `locopi.baseUrl` at the server root, not `/v1`. Locopi probes OpenAI-compatible model endpoints and `/props?autoload=false` for model and capability metadata.
- Run **Locopi: Refresh Models** only if the model picker needs a refresh after starting or restarting llama.cpp.
- If the server is started with an API key, run **Locopi: Set API Key** and set `locopi.authMode` to `apiKey`.
- Tool calling depends on the loaded model and chat template. If llama.cpp supports tools but metadata does not advertise them, set `locopi.toolCalling` to `on`.

## Commands

| Command | Description |
| --- | --- |
| `Locopi: Manage` | Opens the compact Locopi management menu. |
| `Locopi: Show Status` | Opens the interactive dashboard for endpoint state, feature gates, utility routing, settings, and instruction/tool-description replacements. |
| `Locopi: Show Diagnostics` | Opens Locopi's redacted output channel for endpoint and activation diagnostics. |
| `Locopi: Select Provider` | Chooses between OpenAI-compatible, LM Studio, Unsloth Studio, and Ollama providers. |
| `Locopi: Select Model` | Fetches local models and stores the selected fallback model. |
| `Locopi: Manage LM Studio Models` | Loads/unloads native model instances, starts downloads, and checks download jobs. |
| `Locopi: Show Inline Completion Options` | Opens inline completion toggle/model/settings actions. |
| `Locopi: Select Inline Completion Model` | Stores the model used for Locopi inline completions, or `auto`. |
| `Locopi: Toggle Inline Completions` | Enables or disables Locopi inline completions. |
| `Locopi: Set API Key` | Stores a local endpoint API token in VS Code SecretStorage. |
| `Locopi: Clear API Key` | Removes the stored API token. |
| `Locopi: Refresh Models` | Refreshes the VS Code model picker. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `locopi.provider` | `openai-compatible` | Local endpoint provider. |
| `locopi.model` | `local-model` | Fallback model id. |
| `locopi.chatParticipantModelSource` | `selected` | Whether `@locopi` uses VS Code's selected Locopi model or the configured fallback. |
| `locopi.baseUrl` | empty | Local server override. Empty uses port 1234 for OpenAI-compatible/LM Studio and `http://localhost:8888/v1` for Unsloth Studio. |
| `locopi.inferenceProtocol` | `auto` | Selects automatic routing, Responses, Chat Completions, or LM Studio native v1. |
| `locopi.openaiEndpoint` | `chat-completions` | OpenAI-compatible inference endpoint. |
| `locopi.authMode` | `none` | Set to `apiKey` to send the SecretStorage token as a bearer token. |
| `locopi.autoLoadModels` | `true` | Automatically load requested local models before chat when supported, currently via LM Studio native REST load endpoints. |
| `locopi.reasoningMode` | `auto` | Keeps provider defaults or explicitly enables/disables supported reasoning. |
| `locopi.lmstudio.statefulChat` | `true` | Preserves native LM Studio response IDs across `@locopi` turns. |
| `locopi.lmstudio.mcpPlugins` | `[]` | Installed LM Studio MCP plugin IDs offered to native chat. |
| `locopi.unsloth.serverTools` | `[]` | Explicit opt-in to Unsloth-hosted Python, Bash, or web-search tools. |
| `locopi.maxOutputTokens` | `0` | Optional generated-token override where supported. `0` uses Locopi's safe advertised output budget instead of leaving the local server uncapped. |
| `locopi.maxInputTokens` | `0` | Optional input-token cap Locopi advertises to VS Code for compaction. Set this lower for local servers that become slow near their full context window. |
| `locopi.useModelDefaultCompactionLimit` | `true` | Use local model context-window metadata when available. Set to `false` to use Locopi's fallback context budget instead. |
| `locopi.compactionFallbackStrategy` | `ninety-percent` | Fallback compaction threshold when model-provided limits are unavailable or disabled. |
| `locopi.temperature` | unset | Optional temperature override. |
| `locopi.streamIdleTimeoutMs` | `120000` | Stream idle timeout; set `0` to disable. |
| `locopi.editProgressIntervalMs` | `30000` | Timed progress cadence while large local edit tool arguments are streaming; set `0` to disable timed updates. |
| `locopi.inlineCompletions.enabled` | `false` | Enables Locopi inline completions. |
| `locopi.inlineCompletions.model` | `auto` | Inline completion model id, or `auto` to prefer advertised code/autocomplete models and fall back to `locopi.model`. |
| `locopi.inlineCompletions.maxPrefixCharacters` | `6000` | Maximum characters before the cursor sent as inline completion context. |
| `locopi.inlineCompletions.maxSuffixCharacters` | `2000` | Maximum characters after the cursor sent as inline completion context. |
| `locopi.inlineCompletions.timeoutMs` | `10000` | Inline completion stream idle timeout; set `0` to disable the inline-specific timeout. |
| `locopi.chatInstructions` | empty | Custom instructions placed relative to rewritten source instructions. |
| `locopi.chatInstructionsPlacement` | `append` | Appends custom instructions, replaces source instructions, or disables only the custom instructions. |
| `locopi.chatRegexFlags` | `g` | Regex flags shared by instruction and tool-description replacement maps. |
| `locopi.chatInstructionsRegexReplacements` | built-in map | Regex replacements applied to VS Code source instructions before custom instruction placement. An empty value disables a built-in rule with the same key. |
| `locopi.chatToolDescriptionRegexReplacements` | built-in map | Regex replacements applied to VS Code tool descriptions before local schema conversion. An empty value disables a built-in rule with the same key. |

## Development

Install dependencies:

```powershell
npm install
```

Run validation:

```powershell
npm run check
npm run lint
npm test
npm run validate
```

Package a VSIX:

```powershell
npm run package:vsix
```

The packaged extension is written to `out/locopi-<version>.vsix`.

Run the packaged extension-host smoke test after packaging:

```powershell
npm run smoke:vsix
```

The smoke test downloads the exact `engines.vscode` release when needed, extracts the packaged VSIX, activates it in an isolated real extension host, and verifies that every contributed command is registered. Linux CI runs this step through Xvfb after full validation and packaging.

Update the VS Code engine and vendored stable/proposed declarations together with:

```powershell
npm run vscode:engine -- 1.129.0
```

The updater accepts `latest` or an exact stable version and resolves the matching `release/<major>.<minor>` branch when Microsoft has published the release before creating its Git tag.

## Support

If Locopi has helped your workflow, consider supporting the project so tools like this can keep existing.

- [Ko-fi](https://ko-fi.com/shortfuse)
- [Patreon](https://www.patreon.com/c/CLShortFuse)
