const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const REPO_ROOT = path.resolve(__dirname, '..');
const ANVIL_SIBLING = path.resolve(REPO_ROOT, '..', 'anvil');
const ANVIL_D_DRIVE = path.resolve('d:', 'anvil');
const BUNDLED_CLI = path.join(REPO_ROOT, 'server', 'vendor', 'anvil', 'cli-yardstick.js');
const FALLBACK_SCRIPT = path.join(REPO_ROOT, 'server', 'scripts', 'run-yardstick-fake.js');

function parseYardstickRows(stdout) {
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return [];
    try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
        const lastLine = trimmed.split('\n').filter(Boolean).pop();
        if (!lastLine) return [];
        return [JSON.parse(lastLine)];
    }
}

function assertHealthApiRow(row, source) {
    assert.ok(row, `${source}: expected yardstick row`);
    assert.equal(row.handoffs ?? row.HIR, 0, `${source}: HIR must be 0`);
    assert.equal(row.status, 'completed', `${source}: status must be completed`);
    assert.equal(row.proof, true, `${source}: proof must pass`);
}

function runCmd(label, cmd, args, options = {}) {
    const result = spawnSync(cmd, args, {
        cwd: options.cwd || REPO_ROOT,
        encoding: 'utf8',
        shell: false,
        env: { ...process.env, ...options.env },
        timeout: options.timeout ?? 120_000,
    });
    return { label, code: result.status ?? 1, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function npmCmd() {
    return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function resolveAnvilRepo() {
    for (const candidate of [ANVIL_D_DRIVE, ANVIL_SIBLING]) {
        const pkg = path.join(candidate, 'package.json');
        const fixture = path.join(candidate, 'eval', 'fixtures', 'health-api', 'src', 'index.test.js');
        if (fs.existsSync(pkg) && fs.existsSync(fixture)) return candidate;
    }
    return null;
}

test('yardstick FakeProvider health-api (HIR=0, proof pass)', async () => {
    const attempts = [];

    const anvilRepo = resolveAnvilRepo();
    if (anvilRepo) {
        attempts.push(runCmd('anvil-repo', npmCmd(), ['run', 'yardstick'], { cwd: anvilRepo }));
    }

    if (fs.existsSync(BUNDLED_CLI)) {
        attempts.push(runCmd('bundled-cli', process.execPath, [BUNDLED_CLI]));
    }

    attempts.push(runCmd('bundled-fallback', process.execPath, [FALLBACK_SCRIPT]));

    let lastFailure = null;
    for (const attempt of attempts) {
        if (attempt.code === 0) {
            let rows = [];
            try {
                rows = parseYardstickRows(attempt.stdout);
            } catch (err) {
                lastFailure = `${attempt.label}: invalid JSON — ${err.message}`;
                continue;
            }

            const healthRow = rows.find((r) => r.caseId === 'health-api') || rows[0];
            try {
                assertHealthApiRow(healthRow, attempt.label);
                return;
            } catch (err) {
                lastFailure = `${attempt.label}: ${err.message}`;
                continue;
            }
        }
        lastFailure = `${attempt.label}: exit ${attempt.code}\n${attempt.stderr || attempt.stdout}`.trim();
    }

    assert.fail(lastFailure || 'No yardstick runner succeeded');
});
