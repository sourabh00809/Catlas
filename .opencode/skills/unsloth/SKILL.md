---
name: Unsloth
description: Use when running or training local LLMs/diffusion models, or connecting OpenCode and other agents to local models — Unsloth Desktop/Studio/Core install options and the `unsloth start opencode` agent bridge. Not a frontend/UI library.
---

# Unsloth

Run and train LLMs and diffusion models locally (GGUF, MLX, Qwen, DeepSeek,
Gemma, FLUX, ...). Three forms: **Desktop** app, **Studio** web UI, and
**Core** (Python library for fine-tuning: LoRA/QLoRA/GRPO/DPO, 2x faster,
70% less VRAM).

- Repo: https://github.com/unslothai/unsloth
- Docs: https://unsloth.ai/docs

## Install

Windows (winget, preferred on managed PCs):

```powershell
winget install --id UnslothAI.Unsloth -e
```

Windows (remote script — review first): `irm https://unsloth.ai/install.ps1 | iex`
macOS/Linux/WSL: `curl -fsSL https://unsloth.ai/install.sh | sh`
Docker: `unsloth/unsloth` (GPU) or `unsloth/unsloth-rocm` (AMD)

Unsloth Core (code-based fine-tuning):

```bash
uv venv unsloth_env --python 3.13
uv pip install unsloth --torch-backend=auto   # Windows: install torchao first, then this
```

## Connect agents to local models

Unsloth Start bridges coding agents to local models in one command:

```bash
unsloth start opencode --model unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS
unsloth start claude            # also: codex, vscode, hermes, pi, openclaw
unsloth studio                  # web UI for training/chat/RAG/tools
```

Unsloth also exposes an OpenAI-compatible API and MCP support for agents
with tool calling and code execution (see https://unsloth.ai/docs/basics/mcp).

## Scope notes

- This skill is knowledge-only: the Unsloth desktop app/models are NOT
  installed in this environment (heavyweight download, unrelated to web UI
  work). Install on demand with the commands above.
- Never use Unsloth for website/frontend components; use it only for local
  model inference, fine-tuning, datasets, and export (GGUF etc.).
