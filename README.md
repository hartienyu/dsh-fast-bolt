# dsh-fast-bolt

One-click server-side Fast Mode lightning toggle for DeepSeek Harness (DSH).

## Features

- Adds a clean lightning bolt button in the composer (`conversation.input.right`, no extra settings panel).
- Automatically detects the active model name and enables clicking only on supported models:
  - **OpenAI / GPT** (`gpt-*`, `chatgpt-*`, `codex*`, `o1`, `o3`, `o4`, excluding image/audio/realtime/embedding/video models): injects `service_tier: "priority"`.
  - **Anthropic / Claude** (`claude-*`): injects `speed: "fast"` + `anthropic-beta: fast-mode-2026-02-01` on `anthropic-messages`, or `service_tier: "priority"` on OpenAI-compatible routes.
- Per-conversation state.

## Install

Install via DSH **Plugins → Add plugin** using this repository URL or local directory.
