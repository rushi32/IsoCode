#!/usr/bin/env node
/**
 * Thin CLI wrapper: run a task via Anvil CLI when available,
 * or fall back to bundled yardstick FakeProvider smoke (CI-safe).
 *
 * Usage:
 *   node cli/isocode-run.js "Add getHealth that returns { ok: true }"
 *   node cli/isocode-run.js --fake
 *   npm run isocode:run -- "fix the failing test"
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const YARDSTICK_FAKE = path.join(REPO_ROOT, 'server', 'scripts', 'run-yardstick-fake.js');

function flagArgs() {
    return process.argv.slice(2).filter((a) => a.startsWith('-'));
}

function taskText() {
    const positional = process.argv.slice(2).filter((a) => !a.startsWith('-'));
    return positional.join(' ').trim();
}

function wantsFake() {
    return process.argv.includes('--fake') || String(process.env.ANVIL_FAKE || '').toLowerCase() === '1'
        || ['true', 'yes'].includes(String(process.env.ANVIL_FAKE || '').toLowerCase());
}

function resolveAnvilCli() {
    const candidates = [
        process.env.ANVIL_ROOT && path.join(process.env.ANVIL_ROOT, 'out', 'cli.js'),
        path.resolve('d:', 'anvil', 'out', 'cli.js'),
        path.join(REPO_ROOT, '..', 'anvil', 'out', 'cli.js'),
    ].filter(Boolean);
    for (const cli of candidates) {
        if (fs.existsSync(cli)) return cli;
    }
    return null;
}

function runYardstickFake() {
    if (!fs.existsSync(YARDSTICK_FAKE)) {
        process.stderr.write(`yardstick script not found: ${YARDSTICK_FAKE}\n`);
        process.exit(1);
    }
    const result = spawnSync(process.execPath, [YARDSTICK_FAKE], {
        stdio: 'inherit',
        cwd: REPO_ROOT,
        env: process.env,
    });
    process.exit(result.status ?? 1);
}

function runAnvilCli(cliPath, task) {
    const extraFlags = flagArgs().filter((f) => f !== '--fake');
    const args = ['run', task, ...extraFlags];
    const result = spawnSync(process.execPath, [cliPath, ...args], {
        stdio: 'inherit',
        cwd: process.cwd(),
        env: process.env,
    });
    process.exit(result.status ?? 1);
}

function main() {
    const fake = wantsFake();
    const task = taskText();

    if (fake && !task) {
        runYardstickFake();
        return;
    }

    if (!task) {
        process.stderr.write(`Usage: node cli/isocode-run.js "<task>" [--fake]\n`);
        process.stderr.write(`       node cli/isocode-run.js --fake   (yardstick smoke, no Ollama)\n`);
        process.exit(1);
    }

    if (fake) {
        runYardstickFake();
        return;
    }

    const anvilCli = resolveAnvilCli();
    if (anvilCli) {
        runAnvilCli(anvilCli, task);
        return;
    }

    process.stderr.write('Anvil CLI not found (set ANVIL_ROOT or clone Anvil as sibling). Running yardstick fake smoke.\n');
    runYardstickFake();
}

main();
