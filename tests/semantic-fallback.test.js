const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODULES = [
    '../server/semantic-db',
    '../server/semantic-index',
    '../server/tools',
];

function clearModuleCache() {
    for (const mod of MODULES) {
        try {
            delete require.cache[require.resolve(mod)];
        } catch { /* ignore */ }
    }
}

afterEach(() => {
    delete process.env.ISOCODE_TEST_SQLITE_FAIL;
    clearModuleCache();
});

test('getSemanticStatus reports disabled with abiMismatch when better-sqlite3 fails to load', () => {
    process.env.ISOCODE_TEST_SQLITE_FAIL = 'abi';
    clearModuleCache();

    const semanticDb = require('../server/semantic-db');
    const status = semanticDb.getSemanticStatus();

    assert.equal(status.enabled, false);
    assert.equal(status.abiMismatch, true);
    assert.match(String(status.reason), /different Node\.js/i);
});

test('isSemanticEnabled returns false when better-sqlite3 is unavailable', () => {
    process.env.ISOCODE_TEST_SQLITE_FAIL = 'missing';
    clearModuleCache();

    const semanticIndex = require('../server/semantic-index');
    assert.equal(semanticIndex.isSemanticEnabled(), false);

    const status = semanticIndex.getSemanticStatus();
    assert.equal(status.enabled, false);
    assert.equal(status.abiMismatch, false);
});

test('codebase_search still works keyword-only when semantic index is disabled', async () => {
    process.env.ISOCODE_TEST_SQLITE_FAIL = 'missing';
    clearModuleCache();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'isocode-sem-fallback-'));
    fs.writeFileSync(
        path.join(tmpDir, 'unique-keyword-widget.js'),
        'export const UNIQUE_KEYWORD_WIDGET = "semantic-fallback-test";\n'
    );

    try {
        const { runTool } = require('../server/tools');
        const result = await runTool(
            'codebase_search',
            { query: 'unique keyword widget', maxResults: 8 },
            { workspaceRoot: tmpDir, autoMode: true }
        );

        assert.ok(!result.error, `unexpected error: ${result.error}`);
        assert.equal(Array.isArray(result.semanticChunks), true);
        assert.equal(result.semanticChunks.length, 0);
        assert.ok(
            (result.relevantFiles && result.relevantFiles.length > 0) ||
            (result.grepMatches && result.grepMatches.length > 0),
            'expected keyword or grep matches'
        );
        assert.ok(result.totalIndexedFiles >= 1);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('openDb throws without crashing process when sqlite unavailable', () => {
    process.env.ISOCODE_TEST_SQLITE_FAIL = 'abi';
    clearModuleCache();

    const semanticDb = require('../server/semantic-db');
    assert.throws(
        () => semanticDb.openDb(process.cwd()),
        /better-sqlite3|ABI|not available/i
    );
});
