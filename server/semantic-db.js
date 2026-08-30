/**
 * SQLite storage for semantic code chunks and embedding vectors (Float32 BLOB).
 * Lazy-loads better-sqlite3 so ABI mismatches never crash the server at startup.
 */
const fs = require('fs');
const path = require('path');

let Database = null;
let loadError = null;
let loadAttempted = false;

function isAbiMismatchError(err) {
    const msg = String(err?.message || err).toLowerCase();
    return /abi|node_module_version|compiled against|different node\.js|was compiled|invalid ELF/i.test(msg);
}

function loadDatabase() {
    if (loadAttempted) return Database;
    loadAttempted = true;

    if (process.env.ISOCODE_TEST_SQLITE_FAIL === 'abi') {
        loadError = new Error(
            "The module 'better_sqlite3.node' was compiled against a different Node.js version"
        );
        Database = null;
        return null;
    }
    if (process.env.ISOCODE_TEST_SQLITE_FAIL === 'missing') {
        loadError = new Error('better-sqlite3 is not available (npm install better-sqlite3)');
        Database = null;
        return null;
    }

    try {
        Database = require('better-sqlite3');
    } catch (e) {
        loadError = e;
        Database = null;
        console.warn('[semantic-db] better-sqlite3 unavailable:', e.message || e);
    }
    return Database;
}

/**
 * @returns {{ enabled: boolean, reason: string|null, abiMismatch: boolean }}
 */
function getSemanticStatus() {
    loadDatabase();
    if (Database) {
        return { enabled: true, reason: null, abiMismatch: false };
    }
    const reason = loadError
        ? String(loadError.message || loadError)
        : 'better-sqlite3 is not available (npm install better-sqlite3)';
    return {
        enabled: false,
        reason,
        abiMismatch: loadError ? isAbiMismatchError(loadError) : false,
    };
}

/** @internal test hook */
function _resetForTests() {
    Database = null;
    loadError = null;
    loadAttempted = false;
}

function openDb(workspaceRoot) {
    if (!loadDatabase()) {
        const st = getSemanticStatus();
        if (st.abiMismatch) {
            throw new Error(
                'better-sqlite3 ABI mismatch — run `npm rebuild better-sqlite3` for your Node.js version'
            );
        }
        throw new Error('better-sqlite3 is not available (npm install better-sqlite3)');
    }
    const dir = path.join(workspaceRoot, '.isocode');
    try {
        fs.mkdirSync(dir, { recursive: true });
    } catch { /* ignore */ }
    const dbPath = path.join(dir, 'semantic_index.sqlite');
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.exec(`
        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            symbol TEXT,
            kind TEXT,
            start_line INTEGER,
            end_line INTEGER,
            content TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            mtime INTEGER NOT NULL,
            dim INTEGER NOT NULL,
            embedding BLOB NOT NULL,
            UNIQUE(file_path, chunk_index)
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file_path);
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
    `);
    return db;
}

function float32ToBlob(arr) {
    const f = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) f[i] = arr[i];
    return Buffer.from(f.buffer);
}

function blobToFloat32(buf) {
    if (!buf || !buf.length) return [];
    const f = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
    return Array.from(f);
}

/**
 * @param {import('better-sqlite3').Database} db
 */
function deleteChunksForFile(db, filePath) {
    db.prepare('DELETE FROM chunks WHERE file_path = ?').run(filePath);
}

/**
 * @param {import('better-sqlite3').Database} db
 */
function insertChunk(db, row) {
    const stmt = db.prepare(`
        INSERT INTO chunks (file_path, chunk_index, symbol, kind, start_line, end_line, content, content_hash, mtime, dim, embedding)
        VALUES (@file_path, @chunk_index, @symbol, @kind, @start_line, @end_line, @content, @content_hash, @mtime, @dim, @embedding)
    `);
    stmt.run({
        file_path: row.file_path,
        chunk_index: row.chunk_index,
        symbol: row.symbol || '',
        kind: row.kind || '',
        start_line: row.start_line || 0,
        end_line: row.end_line || 0,
        content: row.content,
        content_hash: row.content_hash,
        mtime: row.mtime,
        dim: row.dim,
        embedding: float32ToBlob(row.embedding)
    });
}

/**
 * @param {import('better-sqlite3').Database} db
 */
function allChunksForSearch(db) {
    const rows = db.prepare('SELECT file_path, chunk_index, symbol, kind, start_line, end_line, content, dim, embedding FROM chunks').all();
    return rows.map((r) => ({
        ...r,
        embedding: blobToFloat32(r.embedding)
    }));
}

/**
 * @param {import('better-sqlite3').Database} db
 */
function chunkCount(db) {
    const r = db.prepare('SELECT COUNT(*) AS n FROM chunks').get();
    return r?.n || 0;
}

function setMeta(db, key, value) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
}

function getMeta(db, key) {
    const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return r?.value;
}

module.exports = {
    openDb,
    deleteChunksForFile,
    insertChunk,
    allChunksForSearch,
    chunkCount,
    float32ToBlob,
    blobToFloat32,
    setMeta,
    getMeta,
    getSemanticStatus,
    _resetForTests,
};
