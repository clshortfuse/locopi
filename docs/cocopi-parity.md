# Cocopi parity matrix

Locopi uses Cocopi as its host-integration and robustness baseline. A Locopi feature should differ only where a local endpoint cannot provide the Codex-specific backend contract.

## Shared host behavior

| Area | Locopi status | Notes |
| --- | --- | --- |
| VS Code language model provider and `@locopi` participant | Aligned and hardened | Both surfaces use the same request configuration, strict tool bridge, terminal cancellation, explicit stream failures, terminal `task_complete`, versioned replay repair, hidden-progress filtering, and empty-response handling. |
| Agent tools and schema normalization | Aligned | Tool descriptions can be rewritten before conversion; unsupported schema metadata and nullable optional arguments are repaired for local validators. |
| Instruction handling | Aligned | Source instructions and tool descriptions use regex replacement maps, built-in overrides, placement controls, and in-memory previews. |
| Status dashboard | Aligned | Script-enabled dynamic webview with endpoint state, model catalog, feature gates, embedded settings, conversation context, utility routing, and replacement workbench. |
| Activation and command registration | Aligned and hardened | Host surfaces use the vendored VS Code API contracts. Core commands register before optional status surfaces, so a proposed status API failure cannot leave contributed commands unavailable. |
| Provider routing during activation and discovery failures | Aligned with local privacy semantics | A minimal provider boundary registers before optional modules, retains configured/discovered Locopi IDs in extension state, and never invokes a replacement provider. Full-provider request failures propagate for VS Code retry handling. |
| Background utility routing | Aligned with local catalog | Supports main-agent, Copilot, disabled, external, or two explicitly selected `locopi/<model>` routes. Locopi does not assume Cocopi-specific Terra/Luna model names. |
| Inline completions | Aligned | Provider-specific model discovery remains local, while editor context controls and dashboard settings match the shared host behavior. |
| Compaction and context diagnostics | Aligned | Uses model metadata when available and exposes the same fallback-strategy controls and feature-gate diagnostics. Without a provider-supplied auto-compaction limit, the default `ninety-percent` strategy advertises the safety threshold as `maxInputTokens`; `full` advertises the complete input budget after reserving output tokens. |
| Native thinking and usage parts | Aligned when reported | Proposed thinking constructors are accessed and used inside guarded paths. Denied APIs are disabled for the request and fall back to markdown/text, while usage is forwarded when reported. |
| Agent Host BYOK bridge | Aligned when enabled by VS Code 1.130 | Locopi advertises BYOK, tool-calling, and agent-mode metadata without a session-type restriction. Like Cocopi, it avoids the proposed-only `editTools` metadata field so forcing tool capability does not require separate command-line proposal authorization. VS Code owns the Agent Host/SDK process; its current bridge does not preserve Locopi thinking or usage data parts. |
| Packaging, generated declarations, package checks, coverage, and releases | Aligned and hardened | Validation compares generated declarations byte-for-byte, inspects the actual npm file list, excludes development-only VS Code declarations, scans release candidates and reachable history for private paths, credentials, and concrete model choices, enforces raised coverage gates on Linux and Windows, and keeps the engine updater consistent with manifest checks. VSIX packaging uses a pinned local CLI, and the nightly prerelease workflow runs the full validation gate. |

## Host parity gates

Locopi checks shared VS Code behavior at multiple levels instead of relying on manifest contributions alone:

1. `test/extension-activation.test.js` uses strict, non-extensible proposed API objects and verifies every host surface. It also proves that diagnostics, commands, inline completions, participant registration, and denied proposed status APIs cannot displace the already-registered language-model provider.
2. `npm run check` validates production, test, and release-script JavaScript against the vendored VS Code declarations.
3. `npm run validate` enforces type checking, linting, declaration freshness, manifest and actual package-content invariants, and coverage thresholds.
4. `npm run vscode:engine -- <version>` updates the engine, lockfile, and vendored stable/proposed declarations together, using the matching release branch when an exact stable tag is temporarily unavailable.

## Intentional backend differences

| Cocopi behavior | Locopi equivalent or constraint |
| --- | --- |
| Codex account login and token refresh | Optional bearer token in VS Code SecretStorage; local endpoints default to no authentication. |
| Codex Responses transport and WebSocket sessions | Provider-neutral local routing across Responses, Chat Completions, LM Studio native REST, and Ollama. |
| Codex model catalog and fixed utility recommendations | Endpoint-discovered models; utility models are selected from the active local catalog. |
| Codex reasoning effort and summary catalog | Provider-neutral `auto`/`on`/`off`; exact reasoning controls depend on each local endpoint. |
| Codex quota/rate-limit API | No universal local equivalent. Locopi forwards usage values that the endpoint reports. |
| Codex remote usage analytics | No universal local equivalent. Raw endpoint usage remains request-scoped. |
| Codex authentication diagnostics | Local endpoint health, model discovery, capability metadata, generation route, and SecretStorage token state. |
| Codex-specific multi-agent orchestration modes | VS Code tools are exposed normally; Locopi does not invent model-family-specific orchestration instructions. |
| Codex issue and token-history stores | Remaining shared-host parity gap. A future local implementation should store only privacy-safe endpoint diagnostics and reported usage, without assuming Codex quota semantics. |

## Parity rule

Before accepting a Locopi-only host behavior, verify whether Cocopi already handles the same VS Code contract. Keep provider differences below `lib/local-api/` or in explicit capability routing; keep activation ordering, dashboard, settings, replacement previews, tool repair, tests, declarations, and package checks consistent unless a documented backend constraint prevents it.
