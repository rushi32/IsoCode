// server/index.js
// IsoCode Agent Server — Express HTTP server
// Supports Ollama, LM Studio, and OpenAI-compatible LLM backends.

const express = require('express');
const bodyParser = require('body-parser');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const { runAgent, compactSession, switchModel, activeAgents } = require('./agent');
const { shouldUseAnvil, runAnvilHeat, abortHeat, anvilAvailable, engineName } = require('./anvilBridge');
const { callLLM, streamChat, listModels, healthCheck } = require('./llm');
const { TOOL_DEFINITIONS } = require('./tools');
const { runTool } = require('./tools');
const {
    detectOllamaCli,
    getOllamaInstallGuide,
    pullOllamaModel,
    RECOMMENDED_CHAT_MODEL,
    isOllamaVersionSupported,
    pickBestModel,
    assessReadiness,
} = require('./onboarding');
const { PORT, LLM_API_BASE, LLM_API_KEY, LLM_PROVIDER, LLM_MODEL_ID, LLM_NATIVE_BASE, ISOCODE_AUTH_TOKEN, CORS_ALLOW_ORIGINS, MODEL_SIMPLE, MODEL_COMPLEX } = require('./config');
const { pickModelForTask } = require('./model-router');
const { listConversations, loadConversation, deleteConversation } = require('./store');
const { estimateMessagesTokens } = require('./context-manager');
const { getIndex, buildProjectMap } = require('./codebase');
const semanticIndex = require('./semantic-index');
const { ensureEmbeddingModelReady, getLastEnsureStatus } = require('./embedding-setup');
const { writeAuditEvent } = require('./audit');

const app = express();

app.use(bodyParser.json({ limit: '10mb' }));
app.use(express.static(__dirname));

const DEFAULT_ALLOWED_ORIGINS = new Set([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:8080',
    'http://127.0.0.1:8080'
]);
for (const o of (Array.isArray(CORS_ALLOW_ORIGINS) ? CORS_ALLOW_ORIGINS : [])) {
    DEFAULT_ALLOWED_ORIGINS.add(o);
}

function isOriginAllowed(origin) {
    if (!origin || typeof origin !== 'string') return true; // non-browser clients
    if (DEFAULT_ALLOWED_ORIGINS.has(origin)) return true;
    try {
        const u = new URL(origin);
        if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:')) return true;
    } catch { }
    return false;
}

function safeEqual(a, b) {
    const aa = Buffer.from(String(a || ''), 'utf8');
    const bb = Buffer.from(String(b || ''), 'utf8');
    if (aa.length !== bb.length) return false;
    return crypto.timingSafeEqual(aa, bb);
}

function requireAuth(req, res, next) {
    if (!ISOCODE_AUTH_TOKEN) return next();
    const auth = req.header('authorization') || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const provided = m ? m[1] : '';
    if (!provided || !safeEqual(provided, ISOCODE_AUTH_TOKEN)) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
}

const SERVER_WORKSPACE_ROOT = path.resolve(process.cwd());
function resolveWorkspaceRoot(inputRoot) {
    if (!inputRoot || typeof inputRoot !== 'string') return SERVER_WORKSPACE_ROOT;
    const candidate = path.resolve(inputRoot);
    const rel = path.relative(SERVER_WORKSPACE_ROOT, candidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return SERVER_WORKSPACE_ROOT;
    return candidate;
}

// CORS hardened for local/dev trusted origins
app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin && isOriginAllowed(origin)) {
        res.header('Access-Control-Allow-Origin', origin);
        res.header('Vary', 'Origin');
    }
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    if (origin && !isOriginAllowed(origin)) return res.status(403).json({ error: 'CORS origin denied' });
    next();
});

/* ------------------------------------------------------------------ */
/* ROOT — status page                                                  */
/* ------------------------------------------------------------------ */

app.get('/', (_req, res) => {
    res.type('html').send(`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>IsoCode Agent Server</title></head>
<body style="font-family: system-ui; padding: 2rem; max-width: 40rem; margin: 0 auto; color: #e0e0e0; background: #1e1e1e;">
  <h1 style="color: #fff;">IsoCode Agent Server</h1>
  <p>Server is running. Use the <strong>IsoCode</strong> extension in VS Code to chat.</p>
  <table style="width: 100%; border-collapse: collapse; margin-top: 1rem;">
    <tr><td style="padding: 4px 8px; color: #888;">Provider:</td><td style="padding: 4px 8px; color: #4fc3f7;">${LLM_PROVIDER}</td></tr>
    <tr><td style="padding: 4px 8px; color: #888;">API Base:</td><td style="padding: 4px 8px;"><code>${LLM_API_BASE}</code></td></tr>
    <tr><td style="padding: 4px 8px; color: #888;">Default Model:</td><td style="padding: 4px 8px;"><code>${LLM_MODEL_ID}</code></td></tr>
  </table>
  <h3 style="margin-top: 1.5rem; color: #ccc;">Premium Features</h3>
  <ul style="color:#aaa;">
    <li>Auto-context: codebase indexing + smart file relevance</li>
    <li>Project rules: .isocode/rules.md, AGENTS.md, .cursorrules (legacy)</li>
    <li>Git tools: status, diff, log, commit, branch</li>
    <li>Lint/Test loops: auto-detect eslint/tsc/pytest/cargo + verify</li>
    <li>Streaming chat: token-by-token output (SSE)</li>
    <li>Context management: auto-compact, smart truncation</li>
    <li>Persistent memory: conversations + project facts</li>
    <li>28+ agentic tools for full coding autonomy</li>
  </ul>
  <h3 style="margin-top: 1.5rem; color: #ccc;">Endpoints</h3>
  <ul>
    <li><code>GET /health</code> — health check (LLM connectivity)</li>
    <li><code>GET /models</code> — list available models</li>
    <li><code>GET /onboarding/status</code> — Ollama CLI detection, models, install hints</li>
    <li><code>POST /onboarding/ollama/pull</code> — run <code>ollama pull</code> for a model</li>
    <li><code>POST /onboarding/test-sample</code> — verify LLM with a tiny prompt</li>
    <li><code>POST /chat</code> — chat (streaming SSE) or agent mode (Anvil Heat when AGENT_ENGINE=anvil)</li>
    <li><code>GET /anvil-status</code> — Anvil kernel path and engine flag</li>
    <li><code>GET /codebase</code> — view project index</li>
    <li><code>POST /codebase/reindex</code> — refresh file index</li>
    <li><code>POST /compact</code> — compact conversation context</li>
    <li><code>GET /sessions</code> — list active and saved sessions</li>
    <li><code>POST /config</code> — runtime configuration</li>
  </ul>
  <p style="color: #888; font-size: 0.85rem; margin-top: 2rem;">
    ${LLM_PROVIDER === 'ollama'
            ? 'Ollama: ensure <code>ollama serve</code> is running at <code>http://localhost:11434</code>'
            : LLM_PROVIDER === 'lmstudio'
                ? 'LM Studio: ensure it is running at <code>http://localhost:1234</code> with a model loaded.'
                : `OpenAI-compatible server at <code>${LLM_API_BASE}</code>`
        }
  </p>
</body>
</html>
    `);
});

/* ------------------------------------------------------------------ */
/* HEALTH CHECK                                                        */
/* ------------------------------------------------------------------ */

function getSetupHints(provider) {
    const p = String(provider || 'ollama').toLowerCase();
    if (p === 'ollama') {
        return {
            kind: 'ollama',
            installUrl: 'https://ollama.com/download',
            libraryUrl: 'https://ollama.com/library',
            pullExample: 'ollama pull qwen2.5-coder:7b',
            caption: 'Install Ollama 0.33+, click Pull recommended model, then Test connection. The extension server is already bundled — no npm start.'
        };
    }
    if (p === 'lmstudio' || p === 'lm-studio') {
        return {
            kind: 'lmstudio',
            installUrl: 'https://lmstudio.ai/',
            caption: 'Install LM Studio, load a model, and start the local server (default port 1234). Set LLM API base to http://localhost:1234/v1 in IsoCode settings.'
        };
    }
    return {
        kind: 'remote',
        caption: 'Configure LLM API base and optional API key in IsoCode settings (gear icon).'
    };
}

app.get('/health', async (_req, res) => {
    const result = await healthCheck();
    const setupHints = getSetupHints(result.provider);
    res.json({ ...result, setupHints });
});

app.get('/anvil-status', (_req, res) => {
    const { resolveAnvilRoot } = require('./anvilBridge');
    res.json({
        engine: engineName(),
        available: anvilAvailable(),
        root: resolveAnvilRoot(),
    });
});

/* ------------------------------------------------------------------ */
/* CONFIG                                                              */
/* ------------------------------------------------------------------ */

app.post('/config', requireAuth, (req, res) => {
    const incoming = req.body || {};
    const userConfigPath = path.join(process.cwd(), 'user-config.json');
    const { LLM_API_KEY, ...persistableConfig } = incoming;
    fs.writeFileSync(userConfigPath, JSON.stringify(persistableConfig, null, 2));

    try {
        const runtime = require('./config.js');
        if (incoming.PERMISSIONS && typeof incoming.PERMISSIONS === 'object') {
            runtime.PERMISSIONS = runtime.PERMISSIONS || {};
            Object.assign(runtime.PERMISSIONS, incoming.PERMISSIONS);
        }
        if (Array.isArray(incoming.MCP_SERVERS)) {
            runtime.MCP_SERVERS = runtime.MCP_SERVERS || [];
            runtime.MCP_SERVERS.length = 0;
            for (const s of incoming.MCP_SERVERS) {
                if (s && s.name && s.command) {
                    runtime.MCP_SERVERS.push(s);
                    console.log(`[Config] MCP server registered: ${s.name} (${s.command} ${(s.args || []).join(' ')})`);
                }
            }
            console.log(`[Config] Total MCP servers: ${runtime.MCP_SERVERS.length}`);
        }
        if (incoming.MAX_HISTORY_MESSAGES != null) runtime.MAX_HISTORY_MESSAGES = incoming.MAX_HISTORY_MESSAGES;
        if (incoming.CONTEXT_WINDOW_SIZE != null) runtime.CONTEXT_WINDOW_SIZE = incoming.CONTEXT_WINDOW_SIZE;
        if (incoming.SYSTEM_PROMPT != null) runtime.SYSTEM_PROMPT = incoming.SYSTEM_PROMPT;
        if (incoming.LLM_API_BASE) runtime.LLM_API_BASE = incoming.LLM_API_BASE;
        if (incoming.LLM_MODEL_ID) runtime.LLM_MODEL_ID = incoming.LLM_MODEL_ID;
        if (incoming.LLM_PROVIDER) runtime.LLM_PROVIDER = incoming.LLM_PROVIDER;
        if (typeof incoming.LLM_API_KEY === 'string') runtime.LLM_API_KEY = incoming.LLM_API_KEY;
        if (incoming.AGENT_ENGINE) runtime.AGENT_ENGINE = incoming.AGENT_ENGINE;
        if (incoming.ANVIL_ROOT) runtime.ANVIL_ROOT = incoming.ANVIL_ROOT;
        if (typeof incoming.MODEL_SIMPLE === 'string') runtime.MODEL_SIMPLE = incoming.MODEL_SIMPLE;
        if (typeof incoming.MODEL_COMPLEX === 'string') runtime.MODEL_COMPLEX = incoming.MODEL_COMPLEX;
    } catch (e) {
        console.error('[Server] Failed applying runtime config:', e.message);
    }

    res.json({ success: true, mcpServers: (incoming.MCP_SERVERS || []).length });
});

app.get('/mcp-status', requireAuth, async (_req, res) => {
    const config = require('./config.js');
    const servers = config.MCP_SERVERS || [];
    res.json({
        configured: servers.length,
        servers: servers.map(s => ({ name: s.name, command: s.command, args: s.args }))
    });
});

app.get('/mcp/tools', requireAuth, async (_req, res) => {
    try {
        const out = await runTool('mcp_list_tools', {}, { workspaceRoot: SERVER_WORKSPACE_ROOT, autoMode: true });
        res.json(out || {});
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

/* ------------------------------------------------------------------ */
/* CHAT                                                                */
/* ------------------------------------------------------------------ */

app.post('/chat', async (req, res) => {
    const {
        message,
        autoMode = false,
        agentPlus = false,
        model,
        sessionId = 'default',
        decision,
        diff,
        context,
        workspaceRoot
    } = req.body || {};
    if (ISOCODE_AUTH_TOKEN) {
        const auth = req.header('authorization') || '';
        const m = auth.match(/^Bearer\s+(.+)$/i);
        const provided = m ? m[1] : '';
        if (!provided || !safeEqual(provided, ISOCODE_AUTH_TOKEN)) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
    }

    console.log('[Server] POST /chat', {
        hasMessage: !!message,
        messageLen: typeof message === 'string' ? message.length : 0,
        model: model || '(default)',
        autoMode,
        hasDecision: decision != null,
        provider: LLM_PROVIDER
    });
    writeAuditEvent({
        kind: 'chat_request',
        sessionId,
        autoMode: !!autoMode,
        agentPlus: !!agentPlus,
        hasDecision: decision != null,
        messageLen: typeof message === 'string' ? message.length : 0,
        model: model || null
    });

    if (!message && decision == null) {
        return res.status(400).json({ error: 'message or decision required' });
    }

    const buildUserContent = (msg) => {
        if (!context || !Array.isArray(context) || context.length === 0) return msg;
        const preamble = context.map((c) =>
            (c.path ? `File: ${c.path}\n` : '') + (c.content ? `\n\`\`\`\n${c.content}\n\`\`\`` : '')
        ).join('\n\n');
        return `${preamble}\n\nUser request:\n${msg}`;
    };

    /* ---------- BASIC CHAT (STREAMING) ---------- */
    if (!autoMode && message) {
        const userContent = buildUserContent(message);
        console.log('[Server] Streaming chat, model:', model || LLM_MODEL_ID);

        // Check if client wants streaming
        const wantsStream = req.headers.accept?.includes('text/event-stream');

        if (wantsStream) {
            // SSE streaming — token by token
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.flushHeaders?.();

            try {
                const stream = streamChat({
                    model,
                    messages: [{ role: 'user', content: userContent }],
                    options: { max_tokens: 4096, temperature: 0.7, timeout: 120000 }
                });

                for await (const chunk of stream) {
                    res.write(`data: ${JSON.stringify({ type: 'chunk', content: chunk })}\n\n`);
                }
                res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
            } catch (err) {
                console.error('[Server] Streaming chat error:', err.message);
                res.write(`data: ${JSON.stringify({ type: 'error', content: err.message })}\n\n`);
            }
            res.end();
            return;
        }

        // Non-streaming fallback
        try {
            const out = await callLLM({
                model,
                messages: [{ role: 'user', content: userContent }],
                options: { max_tokens: 4096, temperature: 0.7, timeout: 120000 }
            });
            const responseStr = typeof out === 'string' ? out : (out?.content || JSON.stringify(out));
            console.log('[Server] Chat response length:', responseStr.length);
            return res.json({ response: responseStr });
        } catch (err) {
            console.error('[Server] Chat LLM error:', err.message);
            const details = err?.response?.data ? JSON.stringify(err.response.data) : (err?.message || String(err));
            return res.status(500).json({
                error: 'LLM failed',
                details,
                hint: LLM_PROVIDER === 'ollama'
                    ? 'Ensure Ollama is running (ollama serve) and the model is pulled (ollama pull <model>).'
                    : LLM_PROVIDER === 'lmstudio'
                        ? 'Ensure LM Studio is running and a model is loaded.'
                        : 'Check your LLM API configuration.'
            });
        }
    }

    /* ---------- AGENT MODE (SSE) ---------- */
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (obj) => {
        try {
            if (!res.writableEnded) {
                res.write(`data: ${JSON.stringify(obj)}\n\n`);
            }
        } catch { }
    };

    try {
        console.log('[Server] Starting agent (SSE), model:', model || LLM_MODEL_ID, 'provider:', LLM_PROVIDER);
        const userContent = buildUserContent(message || '');
        const resolvedModel = pickModelForTask({
            message: userContent,
            selectedModel: model,
            modelSimple: MODEL_SIMPLE,
            modelComplex: MODEL_COMPLEX,
            fallback: LLM_MODEL_ID || 'qwen2.5-coder:7b',
        });
        const agentArgs = {
            sessionId,
            message: userContent,
            decision,
            decisionDiff: typeof diff === 'string' ? diff : undefined,
            model: resolvedModel,
            agentPlus: !!agentPlus,
            workspaceRoot: resolveWorkspaceRoot(workspaceRoot),
            send,
            maxSteps: 500
        };
        if (shouldUseAnvil({ autoMode: true, decision })) {
            console.log('[Server] Agent engine: anvil');
            await runAnvilHeat(agentArgs);
        } else {
            if (engineName() === 'anvil' && !anvilAvailable() && decision == null) {
                send({ type: 'thought', content: 'Anvil kernel not found; using classic IsoCode agent. Set ANVIL_ROOT or clone Anvil as a sibling of IsoCode.' });
            }
            await runAgent(agentArgs);
        }
        console.log('[Server] Agent finished');
    } catch (err) {
        console.error('[Server] Agent error:', err.message);
        send({ type: 'final', content: String(err) });
    } finally {
        res.end();
    }
});

app.post('/stop-agent', requireAuth, (req, res) => {
    const { sessionId = 'default' } = req.body || {};
    abortHeat(sessionId);
    const state = activeAgents.get(sessionId);
    if (state) {
        state.stopRequested = true;
        // Abort any in-flight LLM HTTP request for this session so other sessions can continue.
        try {
            if (state.llmAbortController?.signal && !state.llmAbortController.signal.aborted) {
                state.llmAbortController.abort();
            }
        } catch { }
        console.log(`[Server] Stop requested for session: ${sessionId}`);
        res.json({ ok: true });
    } else {
        res.json({ ok: false, error: 'No active session' });
    }
});

/* ------------------------------------------------------------------ */
/* COMPACT — compress conversation context                             */
/* ------------------------------------------------------------------ */

app.post('/clear-session', requireAuth, (req, res) => {
    const { sessionId } = req.body || {};
    if (sessionId && activeAgents.has(sessionId)) {
        activeAgents.delete(sessionId);
        console.log(`[Server] Cleared agent session: ${sessionId}`);
    }
    res.json({ ok: true });
});

app.post('/compact', requireAuth, async (req, res) => {
    const { sessionId = 'default', model } = req.body || {};
    console.log(`[Server] POST /compact session=${sessionId}`);
    try {
        const result = await compactSession(sessionId, model);
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/* ------------------------------------------------------------------ */
/* SESSIONS — list, load, delete conversations                         */
/* ------------------------------------------------------------------ */

app.get('/sessions', requireAuth, (_req, res) => {
    const saved = listConversations();
    // Also include active in-memory sessions
    const active = [];
    for (const [id, state] of activeAgents.entries()) {
        active.push({
            sessionId: id,
            active: true,
            messageCount: state.messages?.length || 0,
            estimatedTokens: estimateMessagesTokens(state.messages || []),
            model: state.model || LLM_MODEL_ID
        });
    }
    res.json({ active, saved });
});

app.get('/sessions/:id', requireAuth, (req, res) => {
    const conv = loadConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Session not found' });
    res.json(conv);
});

app.delete('/sessions/:id', requireAuth, (req, res) => {
    deleteConversation(req.params.id);
    activeAgents.delete(req.params.id);
    res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* MODEL SWITCH                                                        */
/* ------------------------------------------------------------------ */

app.post('/switch-model', requireAuth, async (req, res) => {
    const { sessionId = 'default', model } = req.body || {};
    if (!model) return res.status(400).json({ error: 'model required' });
    console.log(`[Server] POST /switch-model session=${sessionId} model=${model}`);
    try {
        const result = await switchModel(sessionId, model, () => {});
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/* ------------------------------------------------------------------ */
/* CODEBASE INDEX                                                      */
/* ------------------------------------------------------------------ */

app.get('/codebase', requireAuth, async (req, res) => {
    const workspaceRoot = resolveWorkspaceRoot(req.query.root);
    try {
        const index = await getIndex(workspaceRoot);
        const map = buildProjectMap(index);
        res.json({
            fileCount: index.fileCount,
            dirs: index.dirs.length,
            keyFiles: Object.keys(index.keyFiles),
            map,
            timestamp: index.timestamp
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/codebase/reindex', requireAuth, async (req, res) => {
    const { invalidateIndex } = require('./codebase');
    invalidateIndex();
    const workspaceRoot = resolveWorkspaceRoot(req.body?.root);
    try {
        const index = await getIndex(workspaceRoot);
        try {
            semanticIndex.startWatcher(workspaceRoot);
            setImmediate(() => {
                semanticIndex.fullReindex(workspaceRoot).then((r) => {
                    console.log('[Server] Semantic reindex finished:', r);
                }).catch((err) => {
                    console.error('[Server] Semantic reindex failed:', err.message || err);
                });
            });
        } catch (e) {
            console.warn('[Server] Semantic index:', e.message || e);
        }
        res.json({ ok: true, fileCount: index.fileCount, semanticReindex: 'scheduled' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/codebase/semantic-status', requireAuth, (req, res) => {
    try {
        const workspaceRoot = resolveWorkspaceRoot(req.query.root);
        res.json(semanticIndex.getSemanticStatus(workspaceRoot));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/codebase/semantic-reindex', requireAuth, async (req, res) => {
    const workspaceRoot = resolveWorkspaceRoot(req.body?.root);
    try {
        semanticIndex.startWatcher(workspaceRoot);
        const result = await semanticIndex.fullReindex(workspaceRoot);
        res.json({ ok: true, ...result });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/* ------------------------------------------------------------------ */
/* MODELS                                                              */
/* ------------------------------------------------------------------ */

app.get('/models', async (_req, res) => {
    console.log(`[Server] GET /models (provider: ${LLM_PROVIDER})`);

    try {
        const models = await listModels();
        console.log(`[Server] Found ${models.length} model(s)`);
        res.status(200).json({ models, provider: LLM_PROVIDER });
    } catch (error) {
        console.error('[Server] GET /models failed:', error.code || error.message);
        const hint = LLM_PROVIDER === 'ollama'
            ? 'Ensure Ollama is running: ollama serve'
            : LLM_PROVIDER === 'lmstudio'
                ? 'Ensure LM Studio is running with a model loaded.'
                : 'Check your LLM API configuration.';
        res.status(200).json({
            models: [],
            provider: LLM_PROVIDER,
            error: error.code === 'ECONNREFUSED'
                ? `Cannot reach ${LLM_PROVIDER} server. ${hint}`
                : error.message
        });
    }
});

app.get('/capabilities', requireAuth, async (_req, res) => {
    try {
        const cfg = require('./config.js');
        const mcpServers = Array.isArray(cfg.MCP_SERVERS) ? cfg.MCP_SERVERS.map((s) => s?.name).filter(Boolean) : [];
        const skills = ['fix workflow', 'refactor workflow', 'optimize workflow', 'compact context', 'grasp handoff'];
        res.json({
            modes: {
                chatTools: true,
                agentTools: true,
                agentPlusTools: true
            },
            mcpServers,
            skills,
            tools: (Array.isArray(TOOL_DEFINITIONS) ? TOOL_DEFINITIONS : []).map((t) => ({
                name: t.name,
                description: t.description || ''
            }))
        });
    } catch (e) {
        res.json({
            modes: { chatTools: true, agentTools: true, agentPlusTools: true },
            mcpServers: [],
            skills: ['fix workflow', 'refactor workflow', 'optimize workflow'],
            tools: []
        });
    }
});

/* ------------------------------------------------------------------ */
/* ONBOARDING (Ollama setup, pull, smoke test)                         */
/* ------------------------------------------------------------------ */

app.get('/onboarding/status', async (_req, res) => {
    try {
        const [ollamaCli, health, installGuide, embedding] = await Promise.all([
            detectOllamaCli(),
            healthCheck(),
            Promise.resolve(getOllamaInstallGuide(process.platform)),
            ensureEmbeddingModelReady().catch((e) => ({ ok: false, message: e.message || String(e) }))
        ]);
        let models = [];
        try {
            models = await listModels();
        } catch (e) {
            console.warn('[Server] GET /onboarding/status listModels:', e.message || e);
        }
        res.json({
            platform: process.platform,
            provider: LLM_PROVIDER,
            ollamaCli,
            ollamaVersionOk: isOllamaVersionSupported(ollamaCli.version),
            health,
            embedding,
            embeddingLastStatus: getLastEnsureStatus(),
            models,
            recommendedModel: RECOMMENDED_CHAT_MODEL,
            suggestedModel: pickBestModel(models, RECOMMENDED_CHAT_MODEL),
            readiness: assessReadiness({ provider: LLM_PROVIDER, ollamaCli, health, models }),
            installGuide,
            setupHints: getSetupHints(LLM_PROVIDER)
        });
    } catch (e) {
        res.status(500).json({ error: e.message || String(e) });
    }
});

app.post('/onboarding/ollama/pull', async (req, res) => {
    const model = (req.body && req.body.model) ? String(req.body.model).trim() : RECOMMENDED_CHAT_MODEL;
    try {
        const result = await pullOllamaModel(model);
        res.json(result);
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message || String(e) });
    }
});

app.post('/onboarding/test-sample', async (req, res) => {
    const model = req.body && req.body.model ? String(req.body.model).trim() : '';
    const samplePrompt = 'Reply with exactly one word: pong';
    try {
        const reply = await callLLM({
            model: model || LLM_MODEL_ID,
            messages: [{ role: 'user', content: samplePrompt }],
            options: { max_tokens: 48, temperature: 0, timeout: 120000 }
        });
        const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
        res.json({ ok: true, reply: text.trim().slice(0, 500), prompt: samplePrompt });
    } catch (e) {
        res.json({ ok: false, error: e.message || String(e), prompt: samplePrompt });
    }
});

/* ------------------------------------------------------------------ */
/* START                                                               */
/* ------------------------------------------------------------------ */

/**
 * Bind HTTP server with optional port retry (EADDRINUSE).
 * When ISOCODE_EMBEDDED=1, prints `ISOCODE_LISTENING <port>` for the VS Code parent process.
 */
async function startHttpServer(options = {}) {
    const host = options.host || '127.0.0.1';
    const cfgPort = PORT;
    const fromEnv = process.env.PORT;
    const parsedEnv = fromEnv !== undefined && fromEnv !== '' ? parseInt(fromEnv, 10) : NaN;
    const preferredPort = Number.isFinite(parsedEnv) ? parsedEnv : (options.preferredPort ?? cfgPort ?? 3000);
    const maxAttempts = preferredPort === 0 ? 1 : (options.maxPortAttempts ?? 30);

    let lastErr;
    for (let i = 0; i < maxAttempts; i++) {
        const tryPort = preferredPort === 0 ? 0 : preferredPort + i;
        try {
            const server = await new Promise((resolve, reject) => {
                const srv = http.createServer(app);
                srv.once('error', reject);
                srv.listen(tryPort, host, () => {
                    srv.removeListener('error', reject);
                    resolve(srv);
                });
            });
            const addr = server.address();
            const actualPort = typeof addr === 'object' && addr ? addr.port : tryPort;

            if (process.env.ISOCODE_EMBEDDED === '1') {
                console.log(`ISOCODE_LISTENING ${actualPort}`);
            }

            const shutdown = () => {
                try {
                    server.close(() => process.exit(0));
                } catch {
                    process.exit(0);
                }
            };
            process.once('SIGTERM', shutdown);
            process.once('SIGINT', shutdown);

            return { server, port: actualPort };
        } catch (err) {
            lastErr = err;
            if (err && err.code === 'EADDRINUSE' && preferredPort !== 0) {
                continue;
            }
            throw err;
        }
    }
    throw lastErr || new Error(`Could not bind HTTP server after ${maxAttempts} attempts`);
}

function printStartupBanner(actualPort) {
    console.log('');
    console.log('  ╔══════════════════════════════════════════════╗');
    console.log('  ║       IsoCode Agent Server                   ║');
    console.log('  ╠══════════════════════════════════════════════╣');
    console.log(`  ║  URL:      http://localhost:${String(actualPort).padEnd(26)}║`);
    console.log(`  ║  Provider: ${String(LLM_PROVIDER).padEnd(33)}║`);
    console.log(`  ║  API Base: ${String(LLM_API_BASE).slice(0, 33).padEnd(33)}║`);
    console.log(`  ║  Model:    ${String(LLM_MODEL_ID).slice(0, 33).padEnd(33)}║`);
    console.log('  ╚══════════════════════════════════════════════╝');
    console.log('');
}

function startEmbeddingEnsureRetries() {
    if (process.env.SEMANTIC_INDEX_ENABLED === '0') return;
    let attempts = 0;
    const maxAttempts = 20; // ~10 minutes at 30s intervals
    const intervalMs = 30_000;
    const timer = setInterval(async () => {
        attempts++;
        try {
            const r = await ensureEmbeddingModelReady();
            if (r && r.ok) {
                console.log('[Server] Embedding model ready' + (r.message ? `: ${r.message}` : ''));
                clearInterval(timer);
                return;
            }
            if (attempts >= maxAttempts) {
                console.warn('[Server] Embedding auto-ensure retries exhausted. Last status:', r && (r.message || r.hint || 'unknown'));
                clearInterval(timer);
            }
        } catch (e) {
            if (attempts >= maxAttempts) {
                console.warn('[Server] Embedding auto-ensure retries failed:', e.message || e);
                clearInterval(timer);
            }
        }
    }, intervalMs);
}

if (require.main === module) {
    startHttpServer({})
        .then(({ port }) => {
            printStartupBanner(port);
            setImmediate(() => {
                try {
                    if (process.env.SEMANTIC_INDEX_ENABLED === '0') return;
                    const si = require('./semantic-index');
                    if (!si.isSemanticEnabled()) return;
                    ensureEmbeddingModelReady()
                        .then((r) => {
                            if (r.pulled) console.log('[Server] ' + (r.message || 'Embedding model pulled'));
                            else if (r.ok && r.message && !r.cached) console.log('[Server] ' + r.message);
                            else if (!r.ok) console.warn('[Server] Embedding ensure:', r.message || r.hint || 'not ready');
                        })
                        .catch((e) => console.warn('[Server] Embedding setup:', e.message || e));
                    startEmbeddingEnsureRetries();
                } catch (e) {
                    console.warn('[Server] Embedding setup:', e.message || e);
                }
            });
            return healthCheck().then(result => {
                if (result.ok) {
                    console.log(`  ✓ ${LLM_PROVIDER} server is reachable`);
                } else {
                    console.warn(`  ✗ ${LLM_PROVIDER} server is NOT reachable: ${result.error}`);
                    if (LLM_PROVIDER === 'ollama') {
                        console.warn('    → Run "ollama serve" and pull a model: "ollama pull qwen2.5-coder:7b"');
                    } else if (LLM_PROVIDER === 'lmstudio') {
                        console.warn('    → Start LM Studio and load a model');
                    }
                }
                console.log('');
            });
        })
        .catch((err) => {
            console.error('[Server] Failed to start:', err.message || err);
            process.exit(1);
        });
}

module.exports = { app, startHttpServer };
