# Project Guidelines

## Project Context
Locopi is a VS Code extension that provides local model providers for VS Code Chat. It is split from Cocopi: Cocopi targets Codex + Copilot, while Locopi targets local endpoints + Copilot.

## Cocopi Parity Expectations
- Treat Cocopi as the robustness baseline. When adding or changing a Locopi feature, proactively check whether Cocopi has matching infrastructure for diagnostics, tests, package checks, generated declarations, and edge-case repair.
- Do not wait for the user to ask for obvious parity follow-ups such as tool schema normalization, tool replay repair, compaction/token-limit diagnostics, generated `types/`, coverage gates, or package-manifest checks.
- Prefer local-endpoint equivalents of Cocopi behavior over one-off minimal fixes, while keeping Locopi provider-neutral.

## Code Style
- Author production source in plain Node.js JavaScript (ESM modules).
- Use JSDoc + `checkJs` type guidance instead of authored TypeScript source.
- Prefer Web Platform APIs (`fetch`, `URL`, `AbortController`, streams, `TextEncoder`/`TextDecoder`) where practical.

## Architecture
- `lib/local-api/`: provider-neutral local endpoint clients and parsers.
- `lib/vscode/`: VS Code activation, commands, configuration, chat participant, and language model provider glue.
- `test/`: Node built-in test coverage for offline behavior.

## Validation
- Run `npm test` for offline tests.
- Run `npm run check` after installing dev dependencies.
- Run `npm run validate` before packaging or release; this includes type checking, linting, package checks, generated declarations, and coverage.
- Add or update tests with every behavior change, especially for provider protocol conversion, tool calls/tool results, compaction limits, and package metadata.

## Security and Privacy
- Local endpoints default to no authentication.
- Optional API tokens are stored in VS Code SecretStorage, not settings.
- Do not log API keys or raw secret values.
