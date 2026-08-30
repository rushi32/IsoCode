const { spawn } = require('child_process');
const { EventEmitter } = require('events');

function normalizeCommand(command) {
    const cmd = String(command || '').trim();
    if (!cmd) return cmd;
    return cmd;
}

class McpClient extends EventEmitter {
    constructor(command, args = []) {
        super();
        this.command = normalizeCommand(command);
        this.args = args;
        this.process = null;
        this.messageId = 0;
        this.pendingRequests = new Map();
        this.buffer = '';
        this.closed = false;
    }

    async connect() {
        const useShell = process.platform === 'win32';
        this.process = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], shell: useShell, windowsHide: true });
        this.closed = false;

        this.process.stdout.on('data', (data) => {
            this.handleData(data);
        });

        this.process.stderr.on('data', (data) => {
            console.error(`[MCP Stderr]: ${data}`);
        });

        this.process.on('error', (err) => {
            this.closed = true;
            this.failAllPending(err);
            if (this.listenerCount('error') > 0) {
                this.emit('error', err);
            } else {
                this.emit('client_error', err);
            }
        });

        this.process.on('close', (code, signal) => {
            this.closed = true;
            const err = new Error(`MCP process closed (code=${code}, signal=${signal || 'none'})`);
            this.failAllPending(err);
            this.emit('close', { code, signal });
        });

        if (this.process.stdin) {
            this.process.stdin.on('error', (err) => {
                this.closed = true;
                this.failAllPending(err);
            });
        }

        return new Promise((resolve) => {
            // Basic initialization handshake would go here if strict MCP
            // For now, assume process start is enough
            resolve();
        });
    }

    failAllPending(err) {
        for (const [id, handlers] of this.pendingRequests.entries()) {
            try { handlers.reject(err); } catch { }
            this.pendingRequests.delete(id);
        }
    }

    handleData(data) {
        this.buffer += data.toString();
        let newlineIndex;
        while ((newlineIndex = this.buffer.indexOf('\n')) !== -1) {
            const line = this.buffer.slice(0, newlineIndex);
            this.buffer = this.buffer.slice(newlineIndex + 1);
            if (line.trim()) {
                try {
                    const message = JSON.parse(line);
                    this.handleMessage(message);
                } catch (e) {
                    // Ignore non-JSON lines (maybe initial generic output)
                    // console.log("Non-JSON line:", line);
                }
            }
        }
    }

    handleMessage(message) {
        if (message.id !== undefined && this.pendingRequests.has(message.id)) {
            const { resolve, reject } = this.pendingRequests.get(message.id);
            this.pendingRequests.delete(message.id);
            if (message.error) {
                reject(message.error);
            } else {
                resolve(message.result);
            }
        }
    }

    async request(method, params, timeoutMs = 20000) {
        const id = this.messageId++;
        const request = { jsonrpc: "2.0", id, method, params };

        return new Promise((resolve, reject) => {
            if (!this.process || this.closed) {
                reject(new Error("MCP not connected"));
                return;
            }
            const timer = setTimeout(() => {
                this.pendingRequests.delete(id);
                reject(new Error(`MCP request timeout: ${method}`));
            }, timeoutMs);
            this.pendingRequests.set(id, {
                resolve: (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                }
            });
            const data = JSON.stringify(request) + "\n";
            try {
                this.process.stdin.write(data, (err) => {
                    if (err) {
                        const p = this.pendingRequests.get(id);
                        this.pendingRequests.delete(id);
                        if (p) p.reject(err);
                    }
                });
            } catch (e) {
                const p = this.pendingRequests.get(id);
                this.pendingRequests.delete(id);
                if (p) p.reject(e);
            }
        });
    }

    async initialize() {
        return this.request("initialize", {
            protocolVersion: "0.1.0",
            capabilities: { tools: {} },
            clientInfo: { name: "isocode-local", version: "0.1.0" }
        });
    }

    async listTools() {
        return this.request("tools/list", {});
    }

    async callTool(name, args) {
        return this.request("tools/call", { name, arguments: args });
    }
}

module.exports = { McpClient };
