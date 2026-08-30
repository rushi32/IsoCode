const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { test, before, after } = require('node:test');

const REPO_ROOT = path.resolve(__dirname, '..');

/** @type {import('node:child_process').ChildProcess | null} */
let serverProc = null;
/** @type {number | null} */
let serverPort = null;

function httpJson(method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: serverPort,
                path: urlPath,
                method,
                headers: body ? { 'Content-Type': 'application/json' } : undefined,
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    try {
                        resolve({ status: res.statusCode, body: JSON.parse(raw) });
                    } catch {
                        resolve({ status: res.statusCode, body: raw });
                    }
                });
            },
        );
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

function httpSsePost(urlPath, body) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: serverPort,
                path: urlPath,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'text/event-stream',
                },
            },
            (res) => {
                const events = [];
                let buffer = '';
                res.on('data', (chunk) => {
                    buffer += chunk.toString('utf8');
                    const parts = buffer.split('\n\n');
                    buffer = parts.pop() || '';
                    for (const part of parts) {
                        const line = part.split('\n').find((l) => l.startsWith('data: '));
                        if (!line) continue;
                        try {
                            events.push(JSON.parse(line.slice(6)));
                        } catch {
                            /* ignore malformed chunks */
                        }
                    }
                });
                res.on('end', () => resolve({ status: res.statusCode, events }));
                res.on('error', reject);
            },
        );
        req.on('error', reject);
        req.write(JSON.stringify(body));
        req.end();
    });
}

async function waitForPort(proc, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    let stdout = '';
    proc.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        const m = stdout.match(/URL:\s+http:\/\/localhost:(\d+)/);
        if (m) serverPort = Number(m[1]);
    });
    while (Date.now() < deadline) {
        if (serverPort != null) return serverPort;
        if (proc.exitCode != null) {
            throw new Error(`Server exited early (${proc.exitCode}):\n${stdout}`);
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for server port.\n${stdout}`);
}

before(async () => {
    serverProc = spawn(process.execPath, ['server/index.js'], {
        cwd: REPO_ROOT,
        env: {
            ...process.env,
            PORT: '0',
            SEMANTIC_INDEX_ENABLED: '0',
            AGENT_ENGINE: 'anvil',
            ANVIL_FAKE: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProc.stderr.on('data', (chunk) => {
        process.stderr.write(`[server] ${chunk}`);
    });

    await waitForPort(serverProc);
});

after(async () => {
    if (!serverProc || serverProc.killed) return;
    serverProc.kill('SIGTERM');
    await Promise.race([
        once(serverProc, 'exit'),
        new Promise((r) => setTimeout(r, 5000)),
    ]);
    if (!serverProc.killed && serverProc.exitCode == null) {
        serverProc.kill('SIGKILL');
    }
});

test('GET /anvil-status reports bundled kernel available', async () => {
    const { status, body } = await httpJson('GET', '/anvil-status');
    assert.equal(status, 200);
    assert.equal(body.available, true);
    assert.equal(body.engine, 'anvil');
    assert.ok(typeof body.root === 'string' && body.root.length > 0);
});

test('POST /chat agent mode routes through Anvil without crashing', async () => {
    const { status, events } = await httpSsePost('/chat', {
        message: 'Say hello in one word.',
        autoMode: true,
        sessionId: 'e2e-anvil-fake',
    });

    assert.equal(status, 200);
    assert.ok(events.length > 0, 'expected SSE events from agent route');

    const types = new Set(events.map((e) => e.type));
    assert.ok(types.has('thought') || types.has('final') || types.has('agent_state'), 'expected agent lifecycle events');

    const hasFinal = events.some((e) => e.type === 'final');
    const hasErrorObservation = events.some(
        (e) => e.type === 'observation' && e.content && e.content.error,
    );
    assert.ok(hasFinal || !hasErrorObservation, 'agent route should finish or avoid hard error observations');
});
