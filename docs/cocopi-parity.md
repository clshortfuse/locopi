# Cocopi parity matrix

Locopi uses Cocopi as its host-integration and robustness baseline. A Locopi feature should differ only where a local endpoint cannot provide the Codex-specific backend contract.

## Shared host behavior

| Area | Locopi status | Notes |
| --- | --- | --- |
| VS Code language model provider and `@locopi` participant | Aligned | Both surfaces use the same Locopi request configuration, tool bridge, replay repair, cancellation, thinking progress, and empty-response handling. |
| Agent tools and schema normalization | Aligned | Tool descriptions can be rewritten before conversion; unsupported schema metadata and nullable optional arguments are repaired for local validators. |
| Instruction handling | Aligned | Source instructions and tool descriptions use regex replacement maps, built-in overrides, placement controls, and in-memory previews. |
| Status dashboard | Aligned | Script-enabled dynamic webview with endpoint state, model catalog, feature gates, embedded settings, conversation context, utility routing, and replacement workbench. |
| Background utility routing | Aligned with local catalog | Supports main-agent, Copilot, disabled, external, or two explicitly selected `locopi/<model>` routes. Locopi does not assume Cocopi-specific Terra/Luna model names. |
| Inline completions | Aligned | Provider-specific model discovery remains local, while editor context controls and dashboard settings match the shared host behavior. |
| Compaction and context diagnostics | Aligned | Uses model metadata when available and exposes the same fallback-strategy controls and feature-gate diagnostics. |
| Native thinking and usage parts | Aligned when reported | Forwarded through VS Code proposal APIs when the endpoint and host expose the required data. |
| Packaging, generated declarations, package checks, and coverage | Aligned | New runtime assets and declarations are package invariants and behavior changes require offline tests. |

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

Before accepting a Locopi-only host behavior, verify whether Cocopi already handles the same VS Code contract. Keep provider differences below `lib/local-api/` or in explicit capability routing; keep dashboard, settings, replacement previews, tool repair, tests, declarations, and package checks consistent unless a documented backend constraint prevents it.
