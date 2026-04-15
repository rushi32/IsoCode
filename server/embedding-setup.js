/**
 * Ensures the configured embedding model exists locally:
 * - Ollama: list /api/tags; if missing, run `ollama pull <model>` once (unless disabled).
 * - LM Studio / OpenAI-compat: GET /v1/models — cannot pull; verify a usable model id or warn.
 */
const axios = require('axios');
const { spawn } = require('child_process');
const config = require('./config');
const { getEmbeddingModel } = require('./embeddings');

const SUCCESS_CACHE_MS = parseInt(process.env.EMBEDDING_ENSURE_CACHE_MS || '300000', 10) || 300000;
let lastSuccessAt = 0;

function getNativeBase() {
    return config.LLM_NATIVE_BASE || String(config.LLM_API_BASE || '').replace(/\/v1\/?$/, '').replace(/\/$/, '');
}

function baseModelName(name) {
    return String(name || '').split(':')[0].trim().toLowerCase();
}

function autoPullEnabled() {
    return process.env.AUTO_PULL_EMBEDDING_MODEL !== '0' && process.env.AUTO_PULL_EMBEDDING_MODEL !== 'false';
}

/**
 * @param {Array<{name?: string}>} models
 * @param {string} want
 */
function ollamaHasModel(models, want) {
    const b = baseModelName(want);
    if (!b) return false;
    for (const m of models || []) {
        const n = m?.name || m;
        if (baseModelName(n) === b) return true;
    }
    return false;
}

function runOllamaPull(model) {
    return new Promise((resolve, reject) => {
        const child = spawn('ollama', ['pull', model], {
            stdio: 'inherit',
            env: process.env,
            shell: false
        });
        child.on('error', (err) => reject(err));
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`ollama pull exited with code ${code}`));
        });
    });
}

let inFlightEnsure = null;
/** @type {{ ok: boolean, at: number, message?: string, hint?: string }} */
let lastEnsureResult = { ok: false, at: 0, message: '' };

/**
 * @returns {Promise<{ ok: boolean, pulled?: boolean, provider?: string, message?: string, hint?: string }>}
 */
async function ensureEmbeddingModelReady() {
    if (process.env.SEMANTIC_INDEX_ENABLED === '0') {
        return { ok: true, skipped: true, message: 'semantic index disabled' };
    }

    if (Date.now() - lastSuccessAt < SUCCESS_CACHE_MS && lastEnsureResult.ok === true) {
        return { ok: true, cached: true, message: 'embedding ensure (cached)' };
    }

    if (inFlightEnsure) {
        return inFlightEnsure;
    }

    const model = getEmbeddingModel();
    const provider = config.LLM_PROVIDER || 'ollama';

    inFlightEnsure = (async () => {
        try {
            if (provider === 'ollama') {
                const native = getNativeBase();
                let tagsRes;
                try {
                    tagsRes = await axios.get(`${native}/api/tags`, { timeout: 8000 });
                } catch (e) {
                    const msg = e.code === 'ECONNREFUSED' ? 'Ollama is not running (start ollama serve)' : (e.message || String(e));
                    lastEnsureResult = { ok: false, at: Date.now(), message: msg };
                    return { ok: false, provider: 'ollama', message: msg };
                }

                const models = tagsRes.data?.models || [];
                if (ollamaHasModel(models, model)) {
                    lastSuccessAt = Date.now();
                    lastEnsureResult = { ok: true, at: Date.now() };
                    return { ok: true, provider: 'ollama', message: `Embedding model present: ${model}` };
                }

                if (!autoPullEnabled()) {
                    const hint = `Embedding model "${model}" not found. Run: ollama pull ${model}`;
                    lastEnsureResult = { ok: false, at: Date.now(), message: hint };
                    return { ok: false, provider: 'ollama', hint, message: hint };
                }

                console.log(`[embedding-setup] Pulling embedding model "${model}" (not found in Ollama)...`);
                try {
                    await runOllamaPull(model);
                } catch (e) {
                    const msg = `ollama pull ${model} failed: ${e.message || e}`;
                    console.error('[embedding-setup]', msg);
                    lastEnsureResult = { ok: false, at: Date.now(), message: msg };
                    return { ok: false, provider: 'ollama', pulled: false, message: msg };
                }

                let verify;
                try {
                    verify = await axios.get(`${native}/api/tags`, { timeout: 8000 });
                } catch (e) {
                    lastEnsureResult = { ok: false, at: Date.now(), message: e.message };
                    return { ok: false, provider: 'ollama', message: e.message };
                }
                const ok = ollamaHasModel(verify.data?.models || [], model);
                if (ok) lastSuccessAt = Date.now();
                lastEnsureResult = { ok, at: Date.now() };
                return {
                    ok,
                    provider: 'ollama',
                    pulled: true,
                    message: ok ? `Pulled and ready: ${model}` : `Pull finished but "${model}" still not listed`
                };
            }

            if (provider === 'lmstudio' || provider === 'lm-studio') {
                const base = (config.LLM_API_BASE || '').replace(/\/$/, '');
                const listUrl = base.includes('/models') ? base : `${base}/models`;
                let res;
                try {
                    res = await axios.get(listUrl, {
                        timeout: 8000,
                        headers: { Authorization: `Bearer ${config.LLM_API_KEY || ''}` }
                    });
                } catch (e) {
                    const msg = e.code === 'ECONNREFUSED'
                        ? 'LM Studio server not reachable'
                        : (e.message || String(e));
                    lastEnsureResult = { ok: false, at: Date.now(), message: msg };
                    return { ok: false, provider: 'lmstudio', message: msg };
                }
                const data = res.data?.data || res.data?.models || [];
                const ids = Array.isArray(data)
                    ? data.map((x) => x.id || x.name || x.model || '').filter(Boolean)
                    : [];

                const want = baseModelName(model);
                const has = ids.some((id) => baseModelName(id) === want || id.includes(want));
                if (has) {
                    lastSuccessAt = Date.now();
                    lastEnsureResult = { ok: true, at: Date.now() };
                    return { ok: true, provider: 'lmstudio', message: `Embedding model available: ${model}` };
                }

                const hint =
                    `No matching embedding model for "${model}" in LM Studio. Load an embedding model in LM Studio ` +
                    `(e.g. search "nomic-embed" / embedding) and ensure EMBEDDING_MODEL matches the loaded model id.`;
                lastEnsureResult = { ok: false, at: Date.now(), message: hint };
                return { ok: false, provider: 'lmstudio', hint, message: hint };
            }

            // openai / remote — assume user configured API; no pull
            lastSuccessAt = Date.now();
            lastEnsureResult = { ok: true, at: Date.now() };
            return { ok: true, provider, message: 'Remote embeddings; ensure EMBEDDING_MODEL exists on provider' };
        } finally {
            inFlightEnsure = null;
        }
    })();

    return inFlightEnsure;
}

function getLastEnsureStatus() {
    return { ...lastEnsureResult, model: getEmbeddingModel() };
}

module.exports = {
    ensureEmbeddingModelReady,
    getLastEnsureStatus,
    ollamaHasModel,
    autoPullEnabled,
};
