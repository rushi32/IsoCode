![IsoCode banner](assets/isocode-banner-light.svg)

<p align="center">
  <a href="https://code.visualstudio.com/"><img src="https://img.shields.io/badge/VS%20Code-1.85%2B-blue" alt="VS Code"/></a>
  <img src="https://img.shields.io/badge/ACP-ready-7A42F4" alt="ACP ready"/>
  <img src="https://img.shields.io/badge/OpenAPI-3.0.3-85EA2D" alt="OpenAPI 3.0.3"/>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node-18%2B-green" alt="Node 18+"/></a>
  <img src="https://img.shields.io/badge/Local%20LLMs-Ollama%20%7C%20LM%20Studio-black" alt="Local LLMs"/>
</p>

<p align="center">
  <a href="#install">Install</a> •
  <a href="#usage">Usage</a> •
  <a href="#features">Features</a> •
  <a href="docs/index.html">Docs</a> •
  <a href="docs/api-spec.yaml">OpenAPI Spec</a>
</p>

---

## Screenshot & Demo

**IsoCode in VS Code — Chat, Agent, and Agent+**

![IsoCode chat interface in VS Code sidebar](assets/isocode-ui.png)

**Demo video (≈1 min): [Watch here](assets/IsoCode-demo.mp4)**

## What it does

IsoCode is a **local-first** coding agent inside VS Code. You get:

- **Chat** — Direct Q&A with your local model (streaming).
- **Agent** — Multi-step coding loop. Default engine is **Anvil** (Charge packing, Dies, Proof before done). Set `isocode.agentEngine` to `classic` for the original IsoCode ReAct + diff-approval loop.
- **Agent+** — Same Anvil Heat with write/shell/git allowed (full autonomy). Classic Agent+ still auto-applies diffs if you switch the engine.

All inference runs on your machine (Ollama, LM Studio) or your own API key (OpenAI). The server and extension are open source; no telemetry, no locked-in cloud.

---

## Why IsoCode vs other AI IDEs

Many IDEs and coding assistants rely on **cloud APIs and API keys**: your code and requests go to third-party services, usage is metered, and you depend on their pricing and policies.

| | **IsoCode** | **Other AI IDEs (cloud / API-key based)** |
|---|-------------|------------------------------------------|
| **Where it runs** | VS Code (or any editor with the extension) | Often tied to a specific IDE or SaaS |
| **AI** | Your own models (Ollama, LM Studio) or your API key | Vendor’s cloud models; optional bring-your-own in some |
| **Cost** | Free (you pay for hardware or your own API if you choose) | Typically subscription or per-use API costs |
| **Privacy** | Code stays on your machine or your API; no required cloud | Code and prompts may be sent to vendor services |
| **Lock-in** | Open source; switch editors or models anytime | Tied to vendor product and pricing |

Use **IsoCode** when you want a local-first agent inside your editor, with no required subscription and no required cloud. Agent mode can run the **Anvil** kernel so open models pack context, use Dies, and must pass Proof before finishing. Use other AI IDEs when you prefer their integrated experience and are fine with their API keys and data policies.

---

## Features

| Area | Details |
|------|---------|
| **Modes** | Chat (streaming), Agent (diff approval), Agent+ (autonomous, optional swarm delegation) |
| **Commands** | Explain Selection (command palette), slash commands: /new, /compact, /sessions, /help |
| **Tools** | `read_file`, `write_file`, `replace_in_file`, `apply_diff`, `codebase_search`, `search_files`, `list_files`, `glob_files`, `run_shell`, `run_lint`, `run_tests`, `git_status` / `git_diff` / `git_commit` / `git_log` / `git_branch`, `memory_read` / `memory_write`, browser (screenshot, click, type, extract), MCP tools |
| **Context** | Add files to context, @-mention, auto-gather from codebase; project rules from `.isocode/rules.md`, `AGENTS.md`, `.cursorrules` |
| **Stack** | Node.js server (Express) + VS Code extension (TypeScript); supports Ollama, LM Studio, OpenAI-compatible APIs |

---

## Requirements

- **Node.js** 18+
- **VS Code** 1.85+
- **LLM**: [Ollama](https://ollama.ai/) (e.g. `ollama pull qwen2.5-coder:7b`), [LM Studio](https://lmstudio.ai/), or any OpenAI-compatible endpoint

---

## Install

### 1. Clone and run the server

```bash
git clone https://github.com/rushi32/IsoCode.git
cd IsoCode
npm install
cp .env.example .env
# Edit .env if needed (LLM_API_BASE, LLM_MODEL_ID)
npm start
```

Server runs at `http://localhost:3000` by default.

### 2. Run the extension (development)

In a separate terminal:

```bash
cd IsoCode/extension
npm install
npm run compile
```

Open the `extension` folder in VS Code → press **F5** (Extension Development Host) → open the **IsoCode** sidebar from the activity bar.

### 3. Configure (optional)

- **Server:** `.env` — `LLM_API_BASE` (e.g. `http://localhost:11434/v1` for Ollama), `LLM_MODEL_ID`, `PORT`.
- **Extension:** VS Code Settings → search “IsoCode” — set **Server URL** if not `http://localhost:3000`.
- **Anvil engine (Agent mode):** put the Anvil repo next to IsoCode (`../anvil`) or set `ANVIL_ROOT` / `isocode.anvilRoot` to a checkout that has `out/kernel.js` (run `npm run compile` in Anvil). Set `isocode.agentEngine` to `classic` to use the original IsoCode agent. Chat mode is unchanged.

Check `GET http://localhost:3000/anvil-status` — `"available": true` means Agent mode will run Anvil Heats.

### Security Configuration (recommended)

Enable bearer-token protection for sensitive server endpoints:

```bash
# .env
ISOCODE_AUTH_TOKEN=change-this-to-a-long-random-token
```

When token auth is enabled:

- Include `Authorization: Bearer <token>` on protected API calls (`/chat`, `/config`, `/stop-agent`, `/sessions`, `/codebase`, etc.).
- For ACP adapter usage, provide the same token in the adapter environment:

```bash
ISOCODE_SERVER_URL=http://localhost:3000
ISOCODE_AUTH_TOKEN=change-this-to-a-long-random-token
npm run acp-adapter
```

Optional CORS hardening (extra origins, comma-separated):

```bash
CORS_ALLOW_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

---

## Usage

1. Open the IsoCode view (sidebar).
2. Choose **Chat**, **Agent**, or **Agent+**.
3. Select a model (dropdown; populated from your server).
4. Type your request. In Agent/Agent+ the assistant will plan, call tools, and (in Agent mode) propose diffs for you to approve.

Project-specific instructions: add `.isocode/rules.md` in your workspace. Optional MCP servers: configure in the extension settings or `.isocode/mcp-servers.json`.

---

## Project structure

```
IsoCode/
├── assets/              # Screenshot & demo video
├── docs/                # Documentation (docs/index.html)
├── server/              # Agent server (Node)
│   ├── index.js         # HTTP + SSE
│   ├── agent.js         # ReAct loop
│   ├── acp-adapter.js   # ACP stdio adapter (for Zed, JetBrains ACP, etc.)
│   ├── tools.js         # Tool implementations
│   ├── llm.js           # Ollama / LM Studio / OpenAI
│   ├── config.js        # Env + user-config
│   └── ...
├── extension/           # VS Code extension
│   ├── src/             # TypeScript
│   ├── media/           # Webview UI, styles
│   └── package.json
├── .env.example
├── CONTRIBUTING.md
├── OPEN_SOURCE_GUIDE.md
└── LICENSE
```

---

## Docs

- **[Documentation](docs/index.html)** — Full docs (modes, tools, configuration, security)
- **[API spec](docs/api-spec.yaml)** — OpenAPI 3 spec for building other IDE clients
- **ACP adapter** — Use IsoCode in any [ACP](https://agentclientprotocol.com/)-compatible IDE (Zed, JetBrains, Neovim, Emacs): run `npm run acp-adapter` with the server URL in `ISOCODE_SERVER_URL`; see [Integrating other IDEs](docs/index.html#integrating-other-ides)
- [Contributing](CONTRIBUTING.md)
- [Publishing (GitHub, VS Code Marketplace)](https://marketplace.visualstudio.com/items?itemName=isocode.isocode-local)

---

## License

MIT. See [LICENSE](LICENSE).
