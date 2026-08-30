import * as vscode from 'vscode';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

/**
 * Spawns the bundled Node HTTP server (see `extension/server/` after copy-server)
 * with ELECTRON_RUN_AS_NODE so it runs under VS Code's runtime.
 */
export class EmbeddedServerManager implements vscode.Disposable {
    private child: ChildProcess | null = null;
    private baseUrl: string | null = null;
    private startPromise: Promise<string> | null = null;
    private readonly log: vscode.OutputChannel;

    constructor(private readonly context: vscode.ExtensionContext) {
        this.log = vscode.window.createOutputChannel('IsoCode Backend');
        context.subscriptions.push(this);
    }

    dispose(): void {
        this.stop();
        this.log.dispose();
    }

    private useEmbedded(): boolean {
        const a = vscode.workspace.getConfiguration('isocode').get<boolean | undefined>('useEmbeddedServer');
        const b = vscode.workspace.getConfiguration('isocode-local').get<boolean | undefined>('useEmbeddedServer');
        if (a === false || b === false) {
            return false;
        }
        return true;
    }

    private getExternalUrl(): string {
        const a = vscode.workspace.getConfiguration('isocode').get<string>('serverUrl');
        const b = vscode.workspace.getConfiguration('isocode-local').get<string>('serverUrl');
        return (a || b || 'http://localhost:3000').replace(/\/$/, '');
    }

    private getPreferredPort(): number {
        const a = vscode.workspace.getConfiguration('isocode').get<number>('embeddedServerPort');
        const b = vscode.workspace.getConfiguration('isocode-local').get<number>('embeddedServerPort');
        const n = typeof a === 'number' ? a : typeof b === 'number' ? b : 3000;
        return Number.isFinite(n) ? n : 3000;
    }

    private workspaceCwd(): string {
        const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (ws) {
            return ws;
        }
        const fallback = path.join(os.homedir(), '.isocode');
        try {
            fs.mkdirSync(fallback, { recursive: true });
        } catch {
            /* ignore */
        }
        return fallback;
    }

    private isProcessAlive(): boolean {
        return this.child !== null && this.child.exitCode === null;
    }

    /**
     * Resolves the HTTP base URL for API calls — embedded (auto-start) or external URL from settings.
     */
    async getServerBaseUrl(): Promise<string> {
        if (!this.useEmbedded()) {
            return this.getExternalUrl();
        }
        if (this.baseUrl && this.isProcessAlive()) {
            return this.baseUrl;
        }
        if (this.startPromise) {
            return this.startPromise;
        }
        this.startPromise = this.spawnEmbedded()
            .then((url) => {
                this.baseUrl = url;
                return url;
            })
            .finally(() => {
                this.startPromise = null;
            });
        return this.startPromise;
    }

    /** Stop the embedded backend process (e.g. on extension deactivate). */
    stop(): void {
        if (this.child && !this.child.killed) {
            try {
                this.child.kill();
            } catch {
                /* ignore */
            }
        }
        this.child = null;
        this.baseUrl = null;
    }

    private async spawnEmbedded(): Promise<string> {
        const serverDir = path.join(this.context.extensionPath, 'server');
        const indexJs = path.join(serverDir, 'index.js');
        if (!fs.existsSync(indexJs)) {
            const msg =
                'Bundled IsoCode server not found. From the extension folder run: npm run compile (copies ../server). Or set isocode.useEmbeddedServer to false and start the server with npm start.';
            this.log.appendLine(msg);
            vscode.window.showWarningMessage(msg);
            return this.getExternalUrl();
        }

        const preferredPort = this.getPreferredPort();
        const cwd = this.workspaceCwd();

        const cfg = vscode.workspace.getConfiguration('isocode');
        const agentEngine = cfg.get<string>('agentEngine') || 'anvil';
        const anvilRoot = (cfg.get<string>('anvilRoot') || '').trim();
        const llmProvider = cfg.get<string>('llmProvider') || 'ollama';
        const llmApiBase = cfg.get<string>('llmApiBase') || 'http://localhost:11434/v1';
        const defaultModel = cfg.get<string>('defaultModel') || 'qwen2.5-coder:7b';
        const env: NodeJS.ProcessEnv = {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            ISOCODE_EMBEDDED: '1',
            PORT: String(preferredPort),
            AGENT_ENGINE: agentEngine,
            LLM_PROVIDER: llmProvider,
            LLM_API_BASE: llmApiBase,
            LLM_MODEL_ID: defaultModel,
        };
        if (anvilRoot) {
            env.ANVIL_ROOT = anvilRoot;
        }

        this.log.appendLine(`Starting embedded server: node ${indexJs}`);
        this.log.appendLine(`Working directory: ${cwd}`);
        this.log.appendLine(`Preferred port: ${preferredPort} (next free port if busy)`);

        const child = spawn(process.execPath, [indexJs], {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.child = child;

        return new Promise((resolve, reject) => {
            let settled = false;
            let buf = '';
            const fail = (err: Error) => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                reject(err);
            };
            const ok = (url: string) => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                this.log.appendLine(`Embedded server listening at ${url}`);
                resolve(url);
            };

            const timer = setTimeout(() => {
                fail(new Error('IsoCode embedded server did not report a listening port in time'));
            }, 45000);

            child.stdout?.on('data', (d: Buffer) => {
                buf += d.toString();
                const m = buf.match(/ISOCODE_LISTENING\s+(\d+)/);
                if (m) {
                    ok(`http://127.0.0.1:${m[1]}`);
                }
            });

            child.stderr?.on('data', (d: Buffer) => {
                const t = d.toString().trimEnd();
                if (t) {
                    this.log.appendLine(t);
                }
            });

            child.on('error', (e) => fail(e instanceof Error ? e : new Error(String(e))));

            child.on('exit', (code, signal) => {
                this.log.appendLine(`Embedded server exited code=${code ?? '?'} signal=${signal ?? ''}`);
                this.child = null;
                this.baseUrl = null;
                if (!settled && code !== 0 && code !== null) {
                    fail(new Error(`IsoCode embedded server exited with code ${code}`));
                }
            });
        });
    }
}
