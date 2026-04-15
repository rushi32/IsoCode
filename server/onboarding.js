/**
 * Ollama onboarding helpers: CLI detection, install hints, pull runner.
 */
const { spawn } = require('child_process');

const RECOMMENDED_CHAT_MODEL = 'qwen2.5-coder:7b';

/**
 * @returns {Promise<{ installed: boolean, version?: string, error?: string }>}
 */
function detectOllamaCli() {
    return new Promise((resolve) => {
        const child = spawn('ollama', ['--version'], {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let out = '';
        child.stdout.on('data', (d) => { out += d.toString(); });
        child.stderr.on('data', (d) => { out += d.toString(); });
        child.on('error', (err) => {
            const code = err && err.code;
            resolve({
                installed: false,
                error: code === 'ENOENT' ? 'ollama_not_on_path' : String(err.message || err)
            });
        });
        child.on('close', (code) => {
            const line = out.trim().split(/\r?\n/).filter(Boolean)[0] || '';
            resolve({
                installed: code === 0,
                version: line || undefined,
                error: code === 0 ? undefined : `exit_code_${code}`
            });
        });
    });
}

/**
 * @param {string} platform process.platform
 * @returns {{ title: string, steps: string[] }}
 */
function getOllamaInstallGuide(platform) {
    const p = platform || process.platform;
    if (p === 'win32') {
        return {
            title: 'Install Ollama on Windows',
            steps: [
                'Download the installer from https://ollama.com/download',
                'Run the installer and finish the setup wizard',
                'Restart VS Code (or open a new terminal) so `ollama` is on your PATH',
                'Run `ollama serve` in a terminal, or use the Ollama app (it starts the service automatically)'
            ]
        };
    }
    if (p === 'darwin') {
        return {
            title: 'Install Ollama on macOS',
            steps: [
                'Download from https://ollama.com/download or install via Homebrew: `brew install ollama`',
                'Start the Ollama app or run `ollama serve` in a terminal',
                'Verify with `ollama --version` in a new terminal'
            ]
        };
    }
    return {
        title: 'Install Ollama on Linux',
        steps: [
            'Install using the official script: `curl -fsSL https://ollama.com/install.sh | sh`',
            'Or follow https://ollama.com/download for your distribution',
            'Start the service: `ollama serve` (or enable the systemd unit if your package provides one)',
            'Verify with `ollama --version`'
        ]
    };
}

/**
 * @param {string} model
 * @returns {Promise<{ ok: boolean, error?: string, logTail?: string }>}
 */
function pullOllamaModel(model) {
    return new Promise((resolve) => {
        const name = String(model || '').trim();
        if (!name || !/^[a-zA-Z0-9._:\-]+$/.test(name)) {
            resolve({ ok: false, error: 'Invalid model name' });
            return;
        }
        const chunks = [];
        let total = 0;
        const push = (s) => {
            chunks.push(s);
            total += s.length;
            while (total > 120000 && chunks.length > 1) {
                total -= chunks.shift().length;
            }
        };
        const child = spawn('ollama', ['pull', name], {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: process.env
        });
        child.stdout.on('data', (d) => push(d.toString()));
        child.stderr.on('data', (d) => push(d.toString()));
        child.on('error', (err) => {
            resolve({ ok: false, error: err.code === 'ENOENT' ? 'ollama CLI not found. Install Ollama first.' : String(err.message) });
        });
        child.on('close', (code) => {
            const logTail = chunks.join('').slice(-8000);
            if (code === 0) resolve({ ok: true, logTail });
            else resolve({ ok: false, error: `ollama pull exited with code ${code}`, logTail });
        });
    });
}

module.exports = {
    detectOllamaCli,
    getOllamaInstallGuide,
    pullOllamaModel,
    RECOMMENDED_CHAT_MODEL
};
