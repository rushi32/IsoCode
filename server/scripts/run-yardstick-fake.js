#!/usr/bin/env node
/**
 * Minimal Yardstick runner using bundled Anvil kernel + FakeProvider.
 * Runs health-api fixture; exits 0 when HIR=0, status=completed, proof=true.
 * CI-safe — no Ollama required.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cpSync, mkdtempSync, rmSync } = require('fs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const KERNEL = require(path.join(REPO_ROOT, 'server', 'vendor', 'anvil', 'kernel.js'));
const { FakeProvider, runAgent, HEAT_HEARTH_FLOOR } = KERNEL;

const HEALTH_API_TASK = 'Add getHealth that returns { ok: true }';

const HEALTH_API_SCRIPT = [
    { type: 'die', tool: 'repo_tree', args: {} },
    { type: 'die', tool: 'read_file', args: { path: 'src/index.js' } },
    {
        type: 'die',
        tool: 'write_file',
        args: {
            path: 'src/index.js',
            content: 'function getHealth() { return { ok: true }; }\nmodule.exports = { getHealth };\n',
        },
    },
    { type: 'heat_end', content: 'Added getHealth and verified tests.' },
];

const PERMISSIONS = { read: 'allow', write: 'allow', shell: 'allow', git: 'allow' };

function resolveFixtureRoot() {
    const bundled = path.join(REPO_ROOT, 'server', 'vendor', 'anvil', 'fixtures', 'health-api');
    const marker = path.join(bundled, 'src', 'index.test.js');
    if (fs.existsSync(marker)) return bundled;

    const external = path.resolve('d:', 'anvil', 'eval', 'fixtures', 'health-api');
    if (fs.existsSync(path.join(external, 'src', 'index.test.js'))) return external;

    throw new Error('health-api yardstick fixture not found (bundled or d:\\anvil)');
}

async function main() {
    const fixtureRoot = resolveFixtureRoot();
    const workspace = mkdtempSync(path.join(os.tmpdir(), 'isocode-yardstick-health-api-'));
    cpSync(fixtureRoot, workspace, { recursive: true });

    const started = Date.now();
    try {
        const provider = new FakeProvider([...HEALTH_API_SCRIPT]);
        const result = await runAgent({
            task: HEALTH_API_TASK,
            workspace,
            provider,
            permissions: { ...PERMISSIONS },
            maxSteps: 40,
            verify: true,
            minContextWindow: HEAT_HEARTH_FLOOR,
        });

        const row = {
            caseId: 'health-api',
            mode: 'kernel',
            status: result.status,
            handoffs: result.humanInterventions,
            HIR: result.humanInterventions,
            proof: result.verification?.passed === true,
            steps: result.steps,
            latencyMs: Date.now() - started,
            completion: result.status === 'completed',
        };

        process.stdout.write(`${JSON.stringify(row, null, 2)}\n`);

        const ok = row.HIR === 0 && row.status === 'completed' && row.proof === true;
        process.exit(ok ? 0 : 1);
    } finally {
        rmSync(workspace, { recursive: true, force: true });
    }
}

main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
    process.exit(1);
});
