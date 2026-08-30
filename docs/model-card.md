# IsoCode Model Card

Benchmark rows for local coding models used with Anvil Heat in IsoCode. Numbers below were measured on the maintainer machine — re-run Yardstick on your hardware to compare.

## Hardware reference (measured 2026-08-30)

| | |
|---|---|
| **GPU** | NVIDIA GeForce RTX 5060 Ti |
| **VRAM** | 16 GB (16311 MiB) |
| **Ollama** | 0.33.2 |
| **OS** | Windows 11 |

Run GPU measurement: `node server/scripts/measure-gpu-vram.js`

## What is HIR?

**HIR** (Human Intervention Rate) is the count of human handoffs during a Yardstick heat — permission prompts the agent could not resolve autonomously. Yardstick targets **HIR = 0**: the agent completes the fixture task, passes Proof (`node --test`), and never asks for human approval mid-heat.

In Yardstick output, HIR appears as `handoffs` / `humanInterventions`. A model card row with HIR `0` means zero handoffs on that benchmark case.

## How to measure

```bash
# FakeProvider CI baseline (no GPU / no Ollama)
npm run yardstick:fake

# Live model fill-in (requires Ollama + pulled model)
# From sibling Anvil repo:
ANVIL_MODEL=qwen2.5-coder:7b npm run yardstick -- --live
ANVIL_MODEL=qwen3.6:27b npm run yardstick -- --live

# Kernel vs raw-chat baseline (optional)
ANVIL_MODEL=qwen2.5-coder:7b npm run yardstick -- --live --baseline raw
```

## Model comparison

Measured **2026-08-30** with Ollama **0.33.2**, Anvil kernel **content-tool fallback** for Qwen, and `ANVIL_API_BASE=http://localhost:11434`. HIR / Proof / Steps columns are for the **health-api** case unless noted.

| Model | VRAM (peak Δ) | HIR | Proof pass | Steps | Yardstick |
|-------|---------------|-----|------------|-------|-----------|
| FakeProvider (CI) | — | 0 | yes | 4 | 1/1 health-api |
| qwen2.5-coder:7b | **4.7 GB** (100% GPU) | 0 | yes | 4 | **4/4** |
| qwen3.6:27b | **13.7 GB** (28% GPU / 72% CPU) | 0 | yes | 5 | **4/4** |

### Live run detail

| Model | health-api | bugfix-off-by-one | proof-repair | multi-file-health |
|-------|------------|-------------------|--------------|-------------------|
| qwen2.5-coder:7b | pass / 4 / ~8 s | pass / 2 / ~21 s | pass / 3 / ~14 s | pass / 3 / ~68 s |
| qwen3.6:27b | pass / 5 / ~109 s | pass / 6 / ~91 s | pass / 6 / ~69 s | pass / 11 / ~185 s |

### Kernel vs raw baseline (qwen2.5-coder:7b, all 4 cases)

| Case | Kernel HIR | Kernel Proof | Raw HIR | Raw Proof | Verdict |
|------|------------|--------------|---------|-----------|---------|
| health-api | 0 | yes | 1 | no | **kernel win** |
| bugfix-off-by-one | 0 | yes | 1 | no | **kernel win** |
| proof-repair | 0 | yes | 1 | no | **kernel win** |
| multi-file-health | 0 | yes | 1 | no | **kernel win** |

Raw chat emits fenced code in one shot with no tool loop; local Qwen often fails Proof. Anvil kernel completes all four fixtures with HIR=0.

## Positioning summary

| Claim | Evidence |
|-------|----------|
| **Local models complete tasks** | 4/4 Yardstick cases pass on qwen3.6:27b; 4/4 on qwen2.5-coder:7b with kernel fixes |
| **HIR = 0** | Zero permission handoffs on all measured live runs |
| **Proof before finish** | Anvil runs `node --test` before `heat_end`; UI shows **Proof ✓ · HIR 0** badge |
| **Not a tool-count play** | Wedge is completion + verification, not “40 tools” |

## Requirements

- **Ollama ≥ 0.33** — older builds lack reliable tool calling for Qwen
- **num_ctx ≥ 16384** — Anvil agent mode floor (qwen2.5-coder defaults to 32768 on 0.33.2)
- **Bundled kernel** — `server/vendor/anvil/kernel.js` includes Qwen content-tool fallback

## Zero-config VSIX install

| Included in VSIX | User must install |
|------------------|-------------------|
| Agent server (embedded) | **Ollama 0.33+** only |
| Anvil kernel + health-api fixture | One coding model (~5 GB via onboarding button) |
| Default settings (Ollama, qwen2.5-coder:7b) | — |
| Onboarding wizard (pull + test + auto-dismiss) | — |

No `npm start`, no `user-config.json`, no sibling Anvil repo. MCP and semantic index are optional.

## Yardstick cases

| Case | Task |
|------|------|
| health-api | Add `getHealth()` returning `{ ok: true }` |
| bugfix-off-by-one | Fix `add()` off-by-one (`a - b` → `a + b`) |
| proof-repair | Repair code so tests pass after intentional break |
| multi-file-health | Add health endpoint across multiple files |

IsoCode bundles the **health-api** fixture for CI (`npm run yardstick:fake`). Full four-case Yardstick runs from the [Anvil](https://github.com/) repo or sibling `d:\anvil`.
