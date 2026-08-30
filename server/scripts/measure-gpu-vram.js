#!/usr/bin/env node
/**
 * Measure peak GPU VRAM while Ollama loads each model (one at a time).
 * Usage: node server/scripts/measure-gpu-vram.js [model...]
 */
const { execSync } = require('child_process');

const OLLAMA = process.env.ANVIL_API_BASE || 'http://127.0.0.1:11434';
const MODELS = process.argv.slice(2).length
    ? process.argv.slice(2)
    : ['qwen2.5-coder:7b', 'qwen3.6:27b'];

function gpuSnapshot() {
    try {
        const raw = execSync(
            'nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free --format=csv,noheader,nounits',
            { encoding: 'utf8' },
        ).trim();
        const [name, total, used, free] = raw.split(',').map((s) => s.trim());
        return { name, totalMiB: Number(total), usedMiB: Number(used), freeMiB: Number(free) };
    } catch {
        return null;
    }
}

async function warmModel(model) {
    const res = await fetch(`${OLLAMA.replace(/\/$/, '')}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model,
            prompt: 'Reply with OK only.',
            stream: false,
            keep_alive: '2m',
            options: { num_predict: 8 },
        }),
        signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok) {
        throw new Error(`${model}: generate failed ${res.status} ${await res.text()}`);
    }
    await res.json();
}

async function measureModel(model) {
    const idle = gpuSnapshot();
    await warmModel(model);
    await new Promise((r) => setTimeout(r, 1500));
    const loaded = gpuSnapshot();
    const showRes = await fetch(`${OLLAMA.replace(/\/$/, '')}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model }),
    });
    let sizeGb = null;
    if (showRes.ok) {
        const show = await showRes.json();
        const info = show.model_info || {};
        for (const [k, v] of Object.entries(info)) {
            if (/size|parameter/i.test(k) && typeof v === 'number' && v > 1e9) {
                sizeGb = Math.round(v / 1e9 * 10) / 10;
            }
        }
    }
    const ps = execSync('ollama ps', { encoding: 'utf8' }).trim();
    const delta = loaded && idle ? loaded.usedMiB - idle.usedMiB : null;
    return {
        model,
        diskSizeGb: sizeGb,
        gpu: loaded,
        idleGpuUsedMiB: idle?.usedMiB ?? null,
        peakDeltaMiB: delta,
        ollamaPs: ps.split('\n').slice(1).join(' | ') || '(none)',
    };
}

async function main() {
    const rows = [];
    for (const model of MODELS) {
        process.stderr.write(`Measuring ${model}...\n`);
        try {
            rows.push(await measureModel(model));
        } catch (err) {
            rows.push({ model, error: err instanceof Error ? err.message : String(err) });
        }
        try {
            execSync(`ollama stop ${model}`, { stdio: 'ignore' });
        } catch {
            // ignore
        }
        await new Promise((r) => setTimeout(r, 2000));
    }
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
}

main().catch((err) => {
    process.stderr.write(`${err.stack || err.message}\n`);
    process.exit(1);
});
