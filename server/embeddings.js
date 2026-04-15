/**
 * Local embedding calls: Ollama /api/embeddings, OpenAI-compatible /v1/embeddings (LM Studio, etc.)
 */
const axios = require('axios');
const config = require('./config');

function getNativeBase() {
    return config.LLM_NATIVE_BASE || String(config.LLM_API_BASE || '').replace(/\/v1\/?$/, '').replace(/\/$/, '');
}

function getEmbeddingModel() {
    return process.env.EMBEDDING_MODEL || config.EMBEDDING_MODEL || defaultEmbeddingModel(config.LLM_PROVIDER);
}

/**
 * Default local embedding: Nomic Embed v2 MoE — stronger retrieval than v1 on BEIR/MIRACL-style tasks.
 * Override with EMBEDDING_MODEL / user-config. Re-index semantic DB after changing models (dimensions may differ).
 */
function defaultEmbeddingModel(provider) {
    switch (provider) {
        case 'ollama': return 'nomic-embed-text-v2-moe';
        case 'lmstudio': return process.env.LMSTUDIO_EMBEDDING_MODEL || 'nomic-embed-text-v2-moe';
        default: return 'text-embedding-3-small';
    }
}

/** Nomic Embed v2 expects asymmetric prefixes for best retrieval quality. */
function useNomicV2Prefixes() {
    const m = String(getEmbeddingModel() || '').toLowerCase();
    return m.includes('nomic-embed-text-v2');
}

function prefixForRetrieval(text, role) {
    const t = String(text).slice(0, 32000);
    if (!useNomicV2Prefixes()) return t;
    const p = role === 'query' ? 'search_query: ' : 'search_document: ';
    return p + t;
}

/**
 * @param {string} text
 * @param {{ signal?: import('abort-controller').AbortSignal, role?: 'query' | 'document' }} [opts]
 * @returns {Promise<number[]>}
 */
async function embedText(text, opts = {}) {
    const model = getEmbeddingModel();
    const provider = config.LLM_PROVIDER || 'ollama';
    const base = (config.LLM_API_BASE || '').replace(/\/$/, '');
    const signal = opts.signal;
    const role = opts.role === 'query' ? 'query' : 'document';
    const input = prefixForRetrieval(text, role);

    if (provider === 'ollama') {
        const native = getNativeBase();
        const url = `${native}/api/embeddings`;
        const res = await axios.post(
            url,
            { model, prompt: input },
            { timeout: 120000, signal }
        );
        const emb = res.data?.embedding;
        if (!Array.isArray(emb)) throw new Error('Ollama embeddings: missing embedding array');
        return emb.map(Number);
    }

    const url = base.includes('/embeddings')
        ? base
        : `${base}/embeddings`;
    const res = await axios.post(
        url,
        {
            model,
            input,
            encoding_format: 'float'
        },
        {
            timeout: 120000,
            signal,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${config.LLM_API_KEY || ''}`
            }
        }
    );
    const data = res.data?.data?.[0]?.embedding;
    if (Array.isArray(data)) return data.map(Number);
    if (Array.isArray(res.data?.embedding)) return res.data.embedding.map(Number);
    throw new Error('Embeddings API: unexpected response shape');
}

/**
 * @param {string[]} texts
 * @param {{ signal?: import('abort-controller').AbortSignal }} [opts]
 * @returns {Promise<number[][]>}
 */
async function embedTexts(texts, opts = {}) {
    const out = [];
    const chunkOpts = { ...opts, role: 'document' };
    for (let i = 0; i < texts.length; i++) {
        out.push(await embedText(texts[i], chunkOpts));
        if (i < texts.length - 1 && process.env.EMBED_BATCH_DELAY_MS) {
            await new Promise((r) => setTimeout(r, parseInt(process.env.EMBED_BATCH_DELAY_MS, 10) || 0));
        }
    }
    return out;
}

function cosineSimilarity(a, b) {
    if (!a?.length || !b?.length || a.length !== b.length) return 0;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    const d = Math.sqrt(na) * Math.sqrt(nb);
    return d > 1e-12 ? dot / d : 0;
}

module.exports = {
    embedText,
    embedTexts,
    getEmbeddingModel,
    cosineSimilarity,
    prefixForRetrieval,
    useNomicV2Prefixes,
};
