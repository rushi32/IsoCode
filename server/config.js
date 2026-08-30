require('dotenv').config();
const fs = require('fs');
const path = require('path');

let userConfig = {};
const userConfigPath = path.join(process.cwd(), 'user-config.json');
try { userConfig = JSON.parse(fs.readFileSync(userConfigPath, 'utf8')); } catch (e) { }

/**
 * Auto-detect the LLM provider based on API base URL.
 *   - Port 11434 or url containing 'ollama' → 'ollama'
 *   - Port 1234 or url containing 'lmstudio'/'lm-studio' → 'lmstudio'
 *   - Otherwise → 'openai' (generic OpenAI-compatible)
 */
function detectProvider(base) {
    if (!base) return 'ollama';
    const lower = base.toLowerCase();
    if (lower.includes(':11434') || lower.includes('ollama')) return 'ollama';
    if (lower.includes(':1234') || lower.includes('lmstudio') || lower.includes('lm-studio')) return 'lmstudio';
    if (lower.includes('openai.com')) return 'openai';
    return 'openai';
}

function loadMcpServers() {
    const envServers = process.env.MCP_SERVERS ? (() => { try { return JSON.parse(process.env.MCP_SERVERS); } catch { return []; } })() : null;
    if (envServers && envServers.length) return envServers;
    const projectPath = path.join(process.cwd(), '.isocode', 'mcp-servers.json');
    try {
        const raw = fs.readFileSync(projectPath, 'utf8');
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
    } catch { }
    if (Array.isArray(userConfig.MCP_SERVERS) && userConfig.MCP_SERVERS.length) {
        return userConfig.MCP_SERVERS;
    }
    return [];
}

const LLM_API_BASE = process.env.LLM_API_BASE || userConfig.LLM_API_BASE || 'http://localhost:11434/v1';
const LLM_PROVIDER = process.env.LLM_PROVIDER || userConfig.LLM_PROVIDER || detectProvider(LLM_API_BASE);

function getDefaultModel(provider) {
    if (process.env.LLM_MODEL_ID) return process.env.LLM_MODEL_ID;
    switch (provider) {
        // Empty string means "use whatever model is selected in the UI dropdown"
        // This avoids hardcoding a model name the user may not have pulled
        case 'ollama': return '';
        case 'lmstudio': return '';
        default: return 'gpt-4o-mini';
    }
}

function getDefaultApiKey(provider) {
    if (process.env.LLM_API_KEY) return process.env.LLM_API_KEY;
    switch (provider) {
        case 'ollama': return 'ollama';
        case 'lmstudio': return 'lm-studio';
        default: return process.env.OPENAI_API_KEY || 'no-key';
    }
}

/**
 * Build the raw (non-/v1) base URL for provider-native API calls.
 * For Ollama: http://localhost:11434
 * For LM Studio: http://localhost:1234
 */
function getNativeBase(apiBase) {
    return (apiBase || '').replace(/\/v1\/?$/, '').replace(/\/$/, '');
}

module.exports = {
    ...userConfig,

    LLM_API_BASE,
    LLM_PROVIDER,
    LLM_MODEL_ID: userConfig.LLM_MODEL_ID || getDefaultModel(LLM_PROVIDER),
    LLM_API_KEY: userConfig.LLM_API_KEY || getDefaultApiKey(LLM_PROVIDER),
    LLM_NATIVE_BASE: getNativeBase(LLM_API_BASE),

    PORT: (() => {
        const raw = process.env.PORT ?? userConfig.PORT ?? 3000;
        const n = parseInt(String(raw), 10);
        return Number.isFinite(n) ? n : 3000;
    })(),
    ISOCODE_AUTH_TOKEN: process.env.ISOCODE_AUTH_TOKEN || userConfig.ISOCODE_AUTH_TOKEN || '',
    CORS_ALLOW_ORIGINS: (() => {
        const raw = process.env.CORS_ALLOW_ORIGINS || userConfig.CORS_ALLOW_ORIGINS || '';
        if (!raw || typeof raw !== 'string') return [];
        return raw.split(',').map((s) => s.trim()).filter(Boolean);
    })(),

    PERMISSIONS: {
        run_shell: process.env.PERMISSIONS_SHELL || 'ask',
        write_file: process.env.PERMISSIONS_WRITE || 'ask',
        replace_in_file: process.env.PERMISSIONS_EDIT || 'ask',
        ...(userConfig.PERMISSIONS || {})
    },

    /** anvil = IsoCode UI + Anvil Heat loop; classic = original IsoCode agent.js */
    AGENT_ENGINE: process.env.AGENT_ENGINE || userConfig.AGENT_ENGINE || 'anvil',
    ANVIL_ROOT: process.env.ANVIL_ROOT || process.env.ISOCODE_ANVIL_ROOT || userConfig.ANVIL_ROOT || '',
    /** Model routing: simple vs complex queries (Task 5 will wire routing). */
    MODEL_SIMPLE: process.env.MODEL_SIMPLE || userConfig.MODEL_SIMPLE || '',
    MODEL_COMPLEX: process.env.MODEL_COMPLEX || userConfig.MODEL_COMPLEX || '',

    MCP_SERVERS: loadMcpServers(),

    CONTEXT_WINDOW_SIZE: process.env.CONTEXT_WINDOW_SIZE || userConfig.CONTEXT_WINDOW_SIZE || 16384,
    MAX_HISTORY_MESSAGES: process.env.MAX_HISTORY_MESSAGES || userConfig.MAX_HISTORY_MESSAGES || 30,
    /** Max tokens per agent reply for simple queries; complex queries use 4096. Override with MAX_AGENT_RESPONSE_TOKENS. */
    MAX_AGENT_RESPONSE_TOKENS: Math.max(512, parseInt(process.env.MAX_AGENT_RESPONSE_TOKENS || userConfig.MAX_AGENT_RESPONSE_TOKENS || '1536', 10) || 1536),
    AGENT_STEP_TIMEOUT_MS: Math.max(5000, parseInt(process.env.AGENT_STEP_TIMEOUT_MS || userConfig.AGENT_STEP_TIMEOUT_MS || '90000', 10) || 90000),
    SWARM_MAX_WORKERS: parseInt(process.env.SWARM_MAX_WORKERS || userConfig.SWARM_MAX_WORKERS || '2', 10) || 2,
    SWARM_VISION_MODEL: process.env.SWARM_VISION_MODEL || userConfig.SWARM_VISION_MODEL || null,
    TEMPERATURE: process.env.TEMPERATURE || userConfig.TEMPERATURE || 0.7,
    SYSTEM_PROMPT_PATH: process.env.SYSTEM_PROMPT_PATH || userConfig.SYSTEM_PROMPT_PATH || null,

    /** When false, skip SQLite embeddings index (keyword-only codebase context). */
    SEMANTIC_INDEX_ENABLED: process.env.SEMANTIC_INDEX_ENABLED === '0'
        ? false
        : (userConfig.SEMANTIC_INDEX_ENABLED !== false),
    /** Embedding model id (Ollama default: nomic-embed-text-v2-moe; OpenAI-compat: model name for /v1/embeddings). */
    EMBEDDING_MODEL: process.env.EMBEDDING_MODEL || userConfig.EMBEDDING_MODEL || null,
    POLICY_ALLOWED_TOOLS: (() => {
        const raw = process.env.POLICY_ALLOWED_TOOLS || userConfig.POLICY_ALLOWED_TOOLS || '';
        if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
        if (typeof raw !== 'string' || !raw.trim()) return [];
        return raw.split(',').map((s) => s.trim()).filter(Boolean);
    })(),
    POLICY_DENIED_TOOLS: (() => {
        const raw = process.env.POLICY_DENIED_TOOLS || userConfig.POLICY_DENIED_TOOLS || '';
        if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
        if (typeof raw !== 'string' || !raw.trim()) return [];
        return raw.split(',').map((s) => s.trim()).filter(Boolean);
    })(),
    POLICY_DENIED_PATH_PATTERNS: (() => {
        const raw = process.env.POLICY_DENIED_PATH_PATTERNS || userConfig.POLICY_DENIED_PATH_PATTERNS || ['.env', '.pem', 'id_rsa', 'credentials'];
        if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
        if (typeof raw !== 'string' || !raw.trim()) return [];
        return raw.split(',').map((s) => s.trim()).filter(Boolean);
    })(),
    AUDIT_LOG_FILE: process.env.AUDIT_LOG_FILE || userConfig.AUDIT_LOG_FILE || path.join(process.cwd(), '.isocode', 'audit.log'),

    detectProvider,
    getNativeBase
};
