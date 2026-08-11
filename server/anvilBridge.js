/**
 * Anvil Heat engine for IsoCode agent mode.
 * IsoCode stays the chat UI + SSE; Anvil runAgent is the coding loop.
 */
const fs = require('fs');
const path = require('path');

const anvilHeats = new Map();

function anvilRootCandidates() {
    const config = safeConfig();
    return [
        process.env.ANVIL_ROOT,
        process.env.ISOCODE_ANVIL_ROOT,
        config.ANVIL_ROOT,
        path.resolve(__dirname, '..', '..', 'anvil'),
        path.resolve(__dirname, '..', '..', '..', 'anvil'),
        path.resolve(__dirname, '..', 'anvil'),
    ].filter((p) => typeof p === 'string' && p.trim());
}

function safeConfig() {
    try {
        return require('./config');
    } catch {
        return {};
    }
}

function resolveAnvilRoot(candidates = anvilRootCandidates()) {
    for (const root of candidates) {
        const kernel = path.join(root, 'out', 'kernel.js');
        if (fs.existsSync(kernel)) return path.resolve(root);
    }
    return null;
}

function loadAnvilKernel(root = resolveAnvilRoot()) {
    if (!root) return null;
    const kernelPath = path.join(root, 'out', 'kernel.js');
    if (!fs.existsSync(kernelPath)) return null;
    return require(kernelPath);
}

function anvilAvailable() {
    return Boolean(resolveAnvilRoot());
}

function engineName() {
    const config = safeConfig();
    const raw = String(process.env.AGENT_ENGINE || config.AGENT_ENGINE || 'anvil').toLowerCase();
    return raw === 'classic' ? 'classic' : 'anvil';
}

function shouldUseAnvil({ autoMode, decision }) {
    if (!autoMode) return false;
    if (decision != null) return false;
    if (engineName() === 'classic') return false;
    return anvilAvailable();
}

function isoToAnvilPerm(value) {
    const v = String(value || 'ask').toLowerCase();
    if (v === 'never' || v === 'deny') return 'deny';
    if (v === 'always' || v === 'allow') return 'allow';
    // IsoCode "ask" is per-diff Apply. Anvil Heat uses Proof as the gate, so ask → allow.
    return 'allow';
}

function mapAnvilEvent(event, send) {
    if (!event || typeof event !== 'object') return;
    const type = event.type;
    const data = event.data && typeof event.data === 'object' ? event.data : {};
    switch (type) {
        case 'work_order': {
            const steps = Array.isArray(data.steps) ? data.steps : [];
            const plan = steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
            send({ type: 'thought', content: `PLAN:\n${data.goal || ''}\n${plan}`.trim() });
            return;
        }
        case 'charge':
            send({
                type: 'thought',
                content: `Charge ${data.totalTokens ?? 0} tok · leftover ${data.leftover ?? 0}`,
            });
            return;
        case 'die':
            send({
                type: 'action',
                tool: data.tool || data.name || 'die',
                args: data.args && typeof data.args === 'object' ? data.args : {},
            });
            return;
        case 'observation':
            send({ type: 'observation', content: data });
            return;
        case 'verify':
            send({
                type: 'thought',
                content: `Proof ${data.passed ? 'passed' : 'failed'}${data.command ? ` (${data.command})` : ''}`,
            });
            send({ type: 'observation', content: data });
            return;
        case 'ask':
            send({ type: 'thought', content: String(data.question || 'Anvil needs a decision.') });
            return;
        case 'heat_end':
            send({ type: 'final', content: String(data.content || 'Heat complete.') });
            return;
        case 'metrics':
            send({
                type: 'thought',
                content: `Heat ${data.status || ''} · steps ${data.steps ?? 0} · handoffs ${data.humanInterventions ?? 0}`,
            });
            return;
        case 'error':
            send({ type: 'observation', content: { error: data.message || data.class || 'error' } });
            return;
        default:
            send({ type: 'thought', content: String(type || 'event') });
    }
}

function abortHeat(sessionId) {
    const entry = anvilHeats.get(sessionId || 'default');
    if (entry?.abort) entry.abort.abort();
}

async function runAnvilHeat(args) {
    const {
        sessionId = 'default',
        message,
        workspaceRoot,
        model,
        send,
        agentPlus = false,
        maxSteps,
    } = args;
    const config = safeConfig();
    const kernel = loadAnvilKernel();
    if (!kernel) {
        throw new Error('Anvil kernel not found. Clone Anvil next to IsoCode or set ANVIL_ROOT, then run npm run compile in Anvil.');
    }
    const {
        runAgent,
        HttpModelProvider,
        fetchOllamaStock,
        pickStock,
        HEAT_HEARTH_FLOOR,
        InsufficientContextError,
    } = kernel;

    const nativeBase = config.LLM_NATIVE_BASE || String(config.LLM_API_BASE || 'http://localhost:11434').replace(/\/v1\/?$/, '');
    const providerKind = config.LLM_PROVIDER === 'ollama' ? 'ollama' : 'openai-compat';
    const requestedModel = model || config.LLM_MODEL_ID || 'qwen2.5-coder:7b';
    const minCtx = Number(config.CONTEXT_WINDOW_SIZE) >= 16384
        ? Number(config.CONTEXT_WINDOW_SIZE)
        : HEAT_HEARTH_FLOOR;

    send({ type: 'thought', content: 'Anvil Heat: Charge + Dies + Proof (IsoCode UI).' });
    send({ type: 'agent_state', state: 'executing', reason: 'anvil_heat' });

    let availableStock = [];
    try {
        availableStock = await fetchOllamaStock(nativeBase);
    } catch {
        availableStock = [];
    }
    const current = availableStock.find((entry) => entry.name === requestedModel) || {
        name: requestedModel,
        provider: providerKind,
        contextWindow: minCtx,
        capabilities: ['coding'],
        cost: 0,
        latency: 'medium',
    };
    const picked = availableStock.length
        ? pickStock(message, availableStock, current)
        : current;

    let provider;
    try {
        provider = await HttpModelProvider.connect({
            baseUrl: nativeBase,
            model: picked.name,
            provider: providerKind,
            minContextWindow: minCtx,
        });
    } catch (err) {
        const text = err instanceof InsufficientContextError
            ? err.message
            : `Anvil could not connect to the model: ${err instanceof Error ? err.message : String(err)}`;
        send({ type: 'final', content: text });
        return { status: 'failed', summary: text };
    }

    send({
        type: 'thought',
        content: `Stock ${provider.info.name} · hearth ${provider.info.contextWindow}`,
    });

    const perms = config.PERMISSIONS || {};
    const allowAll = !!agentPlus;
    const policy = {
        read: 'allow',
        write: allowAll ? 'allow' : isoToAnvilPerm(perms.write_file || perms.replace_in_file),
        shell: allowAll ? 'allow' : isoToAnvilPerm(perms.run_shell),
        git: allowAll ? 'allow' : isoToAnvilPerm(perms.git || 'ask'),
    };

    const abort = new AbortController();
    anvilHeats.set(sessionId, { abort });

    try {
        const result = await runAgent({
            task: message,
            workspace: workspaceRoot || process.cwd(),
            provider,
            permissions: policy,
            maxSteps: Number(maxSteps) > 0 ? Number(maxSteps) : (agentPlus ? 60 : 40),
            verify: true,
            availableStock: availableStock.length ? availableStock : undefined,
            signal: abort.signal,
            minContextWindow: minCtx,
            onEvent: (event) => mapAnvilEvent(event, send),
            onAsk: async (prompt) => {
                send({ type: 'thought', content: String(prompt) });
                return allowAll ? 'allow' : 'deny';
            },
        });
        if (result.status !== 'completed') {
            send({
                type: 'final',
                content: result.summary || `Heat ${result.status} after ${result.steps} steps.`,
            });
        }
        return result;
    } finally {
        anvilHeats.delete(sessionId);
    }
}

module.exports = {
    anvilHeats,
    anvilRootCandidates,
    resolveAnvilRoot,
    loadAnvilKernel,
    anvilAvailable,
    engineName,
    shouldUseAnvil,
    isoToAnvilPerm,
    mapAnvilEvent,
    abortHeat,
    runAnvilHeat,
};
