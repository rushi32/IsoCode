![IsoCode banner](assets/isocode-banner-light.svg)

<p align="center">
  <a href="https://code.visualstudio.com/"><img src="https://img.shields.io/badge/VS%20Code-1.85%2B-blue" alt="VS Code"/></a>
  <img src="https://img.shields.io/badge/HIR-0-brightgreen" alt="HIR 0 on Yardstick"/>
  <img src="https://img.shields.io/badge/Proof-passing-brightgreen" alt="Proof passing"/>
  <img src="https://img.shields.io/badge/Yardstick-4%2F4%20%2827B%29-brightgreen" alt="Yardstick 4/4"/>
  <img src="https://img.shields.io/badge/ACP-ready-7A42F4" alt="ACP ready"/>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node-18%2B-green" alt="Node 18+"/></a>
  <img src="https://img.shields.io/badge/Local%20LLMs-Ollama%20%0.33%2B-black" alt="Ollama 0.33+"/>
</p>

<p align="center">
  <a href="#install">Install</a> •
  <a href="#usage">Usage</a> •
  <a href="#features">Features</a> •
  <a href="docs/index.html">Docs</a> •
  <a href="docs/api-spec.yaml">OpenAPI Spec</a>
</p>

---

## Local models that actually complete tasks

IsoCode is a **local-first** coding agent for VS Code. Agent mode runs on **Anvil Heat** by default — Charge (context budget), Dies (tools), Proof (tests), and HIR (human intervention rate) — so open-weight models finish real edits instead of stopping at chat.

| VRAM | Recommended setup | Yardstick (measured) |
|------|-------------------|----------------------|
| **16 GB** | `qwen3.6:27b` (CPU offload) or `qwen2.5-coder:7b` | 27B: 4/4 · 7B: 4/4 on RTX 5060 Ti |
| **24 GB+** | `qwen3.6:27b` fully on GPU; set `isocode.modelComplex` | Best local parity |
| **8–12 GB** | `qwen2.5-coder:7b` only | 4/4 with Anvil kernel + Ollama 0.33+ |
| **CI / no GPU** | `ANVIL_FAKE=1` or `npm run yardstick:fake` | FakeProvider HIR=0, Proof ✓ |

See the **[model card](docs/model-card.md)** for Yardstick HIR, Proof pass rates, and live benchmark fill-in.

![IsoCode chat interface in VS Code sidebar](assets/isocode-ui.png)

**Demo:** [Watch IsoCode in action](assets/IsoCode-demo.mp4)

---

## One install path

Install the VSIX — **no npm start, no config files, no sibling repos**.

1. Install **[Ollama 0.33+](https://ollama.com/download)** (only external dependency).
2. Open **IsoCode** sidebar → click **Get started model** if prompted (~5 GB download).
3. Switch to **Agent** mode and ask it to edit code — Proof and HIR show when the heat completes.

The embedded server and Anvil kernel ship inside the extension. MCP and semantic search are **optional**.

**Classic fallback:** Set `isocode.agentEngine` to `classic` for the original IsoCode ReAct loop, or when the Anvil kernel is unavailable.

**MCP:** Enable `isocode.mcpEnabled` and configure `isocode.mcpConfig` for Model Context Protocol tools. Use `/mcp-tools` in chat for connectivity diagnostics.

**ACP:** Run `npm run acp-adapter` to use IsoCode from any [ACP](https://agentclientprotocol.com/)-compatible IDE (Zed, JetBrains, Neovim). The adapter routes through Anvil when available; Agent+ permission semantics apply for autonomous edits.

---

## Features

| Area | Details |
|------|---------|
| **Modes** | Chat (streaming), Agent (Anvil Heat + diff approval), Agent+ (autonomous edits) |
| **Engine** | Anvil Heat (Charge / Dies / Proof / HIR badge in UI) with classic IsoCode fallback |
| **Model routing** | Simple vs complex query routing via `isocode.modelSimple` / `isocode.modelComplex` |
| **Tools** | read/write/splice, search, shell, git, lint, test, browser, MCP |
| **Context** | @-mention files, semantic codebase search (optional SQLite fallback) |
| **CLI** | `npm run isocode:run -- "your task"` — thin wrapper over Anvil CLI or yardstick smoke |

---

## Requirements

- **Node.js** 18+ (for development / CLI / ACP adapter)
- **VS Code** 1.85+
- **LLM:** [Ollama](https://ollama.ai/) or [LM Studio](https://lmstudio.ai/)

---

## Install

### From VSIX (recommended)

```bash
cd extension
npm install
npm run compile
npx @vscode/vsce package --no-dependencies
# Extensions view → ⋯ → Install from VSIX → isocode-local-1.1.0.vsix
```

### From source (development)

```bash
git clone https://github.com/rushi32/IsoCode.git
cd IsoCode
npm install
cd extension && npm install && npm run compile
```

Open the `extension` folder in VS Code → **F5** (Extension Development Host) → open the **IsoCode** sidebar.

### Manual server (optional)

If you disable the embedded server (`isocode.useEmbeddedServer: false`):

```bash
npm install
cp .env.example .env
npm start
# Set isocode.serverUrl to http://localhost:3000
```

---

## Usage

1. Open the IsoCode sidebar.
2. Choose **Chat**, **Agent**, or **Agent+**.
3. Select a model (dropdown populated from your LLM backend).
4. Type your request. Agent mode runs Anvil Heat; diffs appear for approval in Agent mode, auto-applied in Agent+.

**CLI task runner:**

```bash
npm run isocode:run -- "Add getHealth that returns { ok: true }"
# CI smoke (no Ollama):
npm run isocode:run -- --fake
```

**ACP adapter:**

```bash
ISOCODE_SERVER_URL=http://localhost:3000 npm run acp-adapter
```

Project rules: `.isocode/rules.md`, `AGENTS.md`, or `.cursorrules` in your workspace.

---

## Configuration

| Setting | Default | Purpose |
|---------|---------|---------|
| `isocode.agentEngine` | `anvil` | `anvil` or `classic` |
| `isocode.modelSimple` | `qwen2.5-coder:7b` | Model for simple queries |
| `isocode.modelComplex` | `qwen3.6:27b` | Model for complex multi-step tasks |
| `isocode.defaultModel` | `qwen2.5-coder:7b` | UI dropdown default |
| `isocode.useEmbeddedServer` | `true` | Bundled server (recommended) |

Server env (`.env`): `LLM_API_BASE`, `LLM_MODEL_ID`, `MODEL_SIMPLE`, `MODEL_COMPLEX`, `AGENT_ENGINE`, `ANVIL_ROOT`.

---

## Publish extension (VSIX prep)

From repo root after changes:

```bash
cd extension
npm install
npm run compile          # copies server/ + vendor/anvil into extension/server/
npm audit --omit=dev
npx @vscode/vsce package --no-dependencies
```

Output: `extension/isocode-local-1.1.0.vsix`. Install locally or upload to the [VS Code Marketplace](https://marketplace.visualstudio.com/manage).

Verify bundled server: `extension/server/index.js` and `extension/server/vendor/anvil/kernel.js` exist after compile.

---

## Project structure

```
IsoCode/
├── cli/                 # isocode-run.js task wrapper
├── docs/                # index.html, api-spec.yaml, model-card.md
├── server/              # Agent server + Anvil bridge
│   ├── anvilBridge.js   # Anvil Heat routing
│   ├── acp-adapter.js   # ACP stdio adapter
│   └── vendor/anvil/    # Bundled Anvil kernel
├── extension/           # VS Code extension (embedded server)
├── tests/               # node:test suites (bridge, yardstick, e2e)
└── .github/workflows/   # CI (yardstick fake, no Ollama)
```

---

## Docs

- **[Documentation](docs/index.html)** — Modes, tools, configuration, security
- **[API spec](docs/api-spec.yaml)** — OpenAPI 3 (`GET /anvil-status`, `/chat`, `/config`)
- **[Model card](docs/model-card.md)** — Yardstick HIR benchmarks
- [Contributing](CONTRIBUTING.md)

---

## License

MIT. See [LICENSE](LICENSE).
