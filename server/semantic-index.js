/**
 * Semantic codebase index: chunks → embeddings → SQLite; incremental FS watch; vector search.
 */
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const chokidar = require('chokidar');

const { buildIndex, invalidateIndex } = require('./codebase');
const { parseFileToChunks } = require('./chunk-parser');
const { embedText, embedTexts, cosineSimilarity } = require('./embeddings');
const { ensureEmbeddingModelReady, getLastEnsureStatus } = require('./embedding-setup');
const semanticDb = require('./semantic-db');
const config = require('./config');

const watchers = new Map();
const debounceTimers = new Map();
const DEBOUNCE_MS = 600;

function isConfigSemanticEnabled() {
    if (process.env.SEMANTIC_INDEX_ENABLED === '0') return false;
    return config.SEMANTIC_INDEX_ENABLED !== false;
}

function isSemanticEnabled() {
    if (!isConfigSemanticEnabled()) return false;
    return semanticDb.getSemanticStatus().enabled;
}

/**
 * Detailed semantic index availability (config + SQLite + optional workspace stats).
 * @returns {{ enabled: boolean, reason: string|null, abiMismatch: boolean, configEnabled?: boolean, chunkCount?: number, embeddingDim?: string, lastFull?: string, embeddingModel?: string, embeddingEnsure?: object, indexError?: string }}
 */
function getSemanticStatus(workspaceRoot) {
    const dbStatus = semanticDb.getSemanticStatus();
    const configEnabled = isConfigSemanticEnabled();

    if (!configEnabled) {
        return {
            enabled: false,
            reason: 'disabled-by-config',
            abiMismatch: false,
            configEnabled: false,
        };
    }

    if (!dbStatus.enabled) {
        return {
            enabled: false,
            reason: dbStatus.reason,
            abiMismatch: dbStatus.abiMismatch,
            configEnabled: true,
        };
    }

    if (!workspaceRoot) {
        return {
            enabled: true,
            reason: null,
            abiMismatch: false,
            configEnabled: true,
        };
    }

    try {
        const db = getDb(workspaceRoot);
        const emb = getLastEnsureStatus();
        return {
            enabled: true,
            reason: null,
            abiMismatch: false,
            configEnabled: true,
            chunkCount: semanticDb.chunkCount(db),
            embeddingDim: semanticDb.getMeta(db, 'embedding_dim'),
            lastFull: semanticDb.getMeta(db, 'full_reindex_at'),
            embeddingModel: emb.model,
            embeddingEnsure: emb.ok === false ? { ok: false, message: emb.message } : { ok: true },
        };
    } catch (e) {
        return {
            enabled: true,
            reason: null,
            abiMismatch: false,
            configEnabled: true,
            chunkCount: 0,
            indexError: e.message,
            embeddingEnsure: getLastEnsureStatus(),
        };
    }
}

function hashContent(s) {
    return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function getDb(workspaceRoot) {
    return semanticDb.openDb(workspaceRoot);
}

/**
 * Index a single file (delete old rows, insert new chunks + embeddings).
 */
async function indexFile(workspaceRoot, relPath, opts = {}) {
    if (!isSemanticEnabled()) return { ok: false, skipped: true };
    const er = await ensureEmbeddingModelReady();
    if (!er.ok && !er.skipped) {
        return { ok: false, skipped: true, reason: 'embedding-unavailable', detail: er.message || er.hint || '' };
    }
    const full = path.join(workspaceRoot, relPath);
    let st;
    try {
        st = await fsp.stat(full);
    } catch {
        return removeFile(workspaceRoot, relPath);
    }
    if (!st.isFile() || st.size > 800_000) {
        return { ok: true, skipped: true, reason: 'too-large-or-not-file' };
    }

    let content;
    try {
        content = await fsp.readFile(full, 'utf8');
    } catch {
        return { ok: false, error: 'read failed' };
    }

    const ext = path.extname(relPath);
    const chunks = parseFileToChunks(content, relPath, ext);
    if (!chunks.length) {
        return removeFile(workspaceRoot, relPath);
    }

    const db = getDb(workspaceRoot);
    semanticDb.deleteChunksForFile(db, relPath);

    const texts = chunks.map((c) => `${relPath} :: ${c.symbol} (${c.kind})\n${c.text}`);
    let vectors;
    try {
        vectors = await embedTexts(texts, { signal: opts.signal });
    } catch (e) {
        console.error('[semantic-index] embed failed for', relPath, e.message || e);
        return { ok: false, error: String(e.message || e) };
    }

    const mtime = Math.floor(st.mtimeMs);
    const dim = vectors[0]?.length || 0;
    if (!dim) return { ok: false, error: 'empty embedding' };

    for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        const emb = vectors[i];
        if (!emb || emb.length !== dim) continue;
        semanticDb.insertChunk(db, {
            file_path: relPath,
            chunk_index: i,
            symbol: c.symbol,
            kind: c.kind,
            start_line: c.startLine,
            end_line: c.endLine,
            content: c.text.slice(0, 12000),
            content_hash: hashContent(c.text),
            mtime,
            dim,
            embedding: emb
        });
    }

    semanticDb.setMeta(db, 'last_index_version', '1');
    semanticDb.setMeta(db, 'embedding_dim', String(dim));
    return { ok: true, chunks: chunks.length };
}

function removeFile(workspaceRoot, relPath) {
    try {
        const db = getDb(workspaceRoot);
        semanticDb.deleteChunksForFile(db, relPath);
    } catch (e) {
        console.error('[semantic-index] removeFile', relPath, e.message);
    }
    return { ok: true, removed: true };
}

/**
 * Full reindex: all text files from file index.
 */
async function fullReindex(workspaceRoot, opts = {}) {
    if (!isSemanticEnabled()) return { ok: false, skipped: true };
    const er = await ensureEmbeddingModelReady();
    if (!er.ok && !er.skipped) {
        return { ok: false, error: er.message || er.hint || 'Embedding model not available', embedding: er };
    }
    const index = await buildIndex(workspaceRoot);
    const db = getDb(workspaceRoot);
    db.exec('DELETE FROM chunks');
    let files = 0;
    let chunks = 0;
    const textLike = /\.(js|jsx|mjs|cjs|ts|tsx|py|rs|go|java|kt|cs|rb|php|vue|svelte)$/i;

    for (const f of index.files) {
        if (opts.signal?.aborted) break;
        if (!textLike.test(f.path)) continue;
        const r = await indexFile(workspaceRoot, f.path, opts);
        if (r.ok && !r.skipped) {
            files++;
            chunks += r.chunks || 0;
        }
    }

    semanticDb.setMeta(db, 'full_reindex_at', String(Date.now()));
    invalidateIndex();
    return { ok: true, filesIndexed: files, chunkRows: semanticDb.chunkCount(db) };
}

/**
 * @returns {Promise<{ path: string, score: number, symbol: string, kind: string, preview: string, startLine: number }[]>}
 */
async function semanticSearch(workspaceRoot, query, topK = 12) {
    if (!isSemanticEnabled()) return [];
    const er = await ensureEmbeddingModelReady();
    if (!er.ok && !er.skipped) return [];
    let db;
    try {
        db = getDb(workspaceRoot);
    } catch {
        return [];
    }
    const n = semanticDb.chunkCount(db);
    if (n === 0) return [];

    let qVec;
    try {
        qVec = await embedText(query, { role: 'query' });
    } catch (e) {
        console.error('[semantic-index] query embed failed', e.message || e);
        return [];
    }

    const rows = semanticDb.allChunksForSearch(db);
    const scored = [];
    for (const r of rows) {
        if (!r.embedding?.length || r.embedding.length !== qVec.length) continue;
        const score = cosineSimilarity(qVec, r.embedding);
        scored.push({
            path: r.file_path,
            score,
            symbol: r.symbol,
            kind: r.kind,
            preview: (r.content || '').slice(0, 500),
            startLine: r.start_line
        });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
}

function scheduleIndex(workspaceRoot, relPath) {
    const key = `${workspaceRoot}::${relPath}`;
    const prev = debounceTimers.get(key);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
        debounceTimers.delete(key);
        indexFile(workspaceRoot, relPath).catch((e) => console.error('[semantic-index]', e));
    }, DEBOUNCE_MS);
    debounceTimers.set(key, t);
}

/**
 * Start watching workspace for text file changes (one watcher per root).
 */
function startWatcher(workspaceRoot) {
    if (!isSemanticEnabled()) return;
    if (watchers.has(workspaceRoot)) return;

    const w = chokidar.watch(workspaceRoot, {
        ignored: [
            '**/node_modules/**',
            '**/.git/**',
            '**/dist/**',
            '**/out/**',
            '**/.next/**',
            '**/build/**',
            '**/.isocode/semantic_index.sqlite',
            '**/.isocode/*.sqlite'
        ],
        ignoreInitial: true,
        persistent: true,
        awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 }
    });

    w.on('change', (fullPath) => {
        const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..')) return;
        scheduleIndex(workspaceRoot, rel);
    });

    w.on('add', (fullPath) => {
        const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..')) return;
        scheduleIndex(workspaceRoot, rel);
    });

    w.on('unlink', (fullPath) => {
        const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
        removeFile(workspaceRoot, rel);
    });

    watchers.set(workspaceRoot, w);
    console.log('[semantic-index] File watcher started for', workspaceRoot);
}

function stopWatcher(workspaceRoot) {
    const w = watchers.get(workspaceRoot);
    if (w) {
        w.close().catch(() => {});
        watchers.delete(workspaceRoot);
    }
}

function getStatus(workspaceRoot) {
    const status = getSemanticStatus(workspaceRoot);
    if (status.indexError) {
        return { ...status, error: status.indexError };
    }
    return status;
}

module.exports = {
    isSemanticEnabled,
    getSemanticStatus,
    indexFile,
    fullReindex,
    semanticSearch,
    startWatcher,
    stopWatcher,
    getStatus,
    removeFile,
};
