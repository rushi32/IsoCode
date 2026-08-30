import * as vscode from "vscode";
import axios from "axios";
import { applyPatch } from 'diff';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { applyUnifiedDiff } from './utils/applyUnifiedDiff';
import { EmbeddedServerManager } from './embeddedServer';


export class SidebarProvider implements vscode.WebviewViewProvider, vscode.Disposable {
    private static readonly ONBOARDING_SEEN_KEY = 'isocode.onboardingSeen';
    private output!: vscode.OutputChannel;
    private liveSyncDisposables: vscode.Disposable[] = [];
    private activeContextDebounce?: NodeJS.Timeout;
    private lastUsedModel?: string;
    private lastUsedAgentPlus: boolean = false;
    private readonly secretApiKeyName = 'isocode.llmApiKey';
    _view?: vscode.WebviewView;

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _extensionContext: vscode.ExtensionContext,
        private readonly _embedded: EmbeddedServerManager
    ) {
        this.output = vscode.window.createOutputChannel('IsoCode');
    }

    dispose(): void {
        if (this.activeContextDebounce) {
            clearTimeout(this.activeContextDebounce);
            this.activeContextDebounce = undefined;
        }
        for (const d of this.liveSyncDisposables) d.dispose();
        this.liveSyncDisposables = [];
        this.output?.dispose();
    }

    /** Append text to the webview prompt input (e.g. for Explain Selection command). */
    appendToPrompt(text: string): void {
        this._view?.webview.postMessage({ type: 'append-to-prompt', value: text });
    }

    getNonce() {
        let text = '';
        const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        for (let i = 0; i < 32; i++) {
            text += possible.charAt(Math.floor(Math.random() * possible.length));
        }
        return text;
    }

    /** Embedded server (default) or external URL from settings. */
    private async resolveServerUrl(): Promise<string> {
        return this._embedded.getServerBaseUrl();
    }

    /** Fetch model list from server. Supports Ollama, LM Studio, and OpenAI backends. */
    private async fetchModels(): Promise<Array<{ id: string; displayName: string }>> {
        try {
            const serverUrl = await this.resolveServerUrl();
            const response = await axios.get(`${serverUrl}/models`, { timeout: 15000 });
            const raw = response.data?.models;
            const provider = response.data?.provider || 'unknown';
            const list = Array.isArray(raw) ? raw : [];
            this.output.appendLine(`IsoCode: fetched ${list.length} models from ${provider} provider`);
            if (response.data?.error) {
                this.output.appendLine(`IsoCode: model fetch warning: ${response.data.error}`);
            }
            return list.map((m: any) => ({
                id: m.id || m.name || m.model || String(m),
                displayName: m.displayName || m.id || m.name || m.model || String(m)
            }));
        } catch (e: any) {
            this.output.appendLine(`IsoCode: fetch models failed - ${e?.message || String(e)}`);
            if (e?.code === 'ECONNREFUSED') {
                this.output.appendLine(
                    'IsoCode: Cannot reach the agent server. If you disabled the embedded server, run npm start from the repo root or fix isocode.serverUrl.'
                );
            }
            return [];
        }
    }

    /** Check if the agent server and LLM backend are healthy. */
    private async checkHealth(): Promise<{ ok: boolean; provider?: string; error?: string }> {
        try {
            const serverUrl = await this.resolveServerUrl();
            const response = await axios.get(`${serverUrl}/health`, { timeout: 8000 });
            return response.data || { ok: false };
        } catch (e: any) {
            return { ok: false, error: e?.code === 'ECONNREFUSED' ? 'Agent server not running' : e?.message };
        }
    }

    /** Ollama CLI detection, install guide, and model list for onboarding. */
    private async fetchOnboardingStatus(): Promise<Record<string, unknown>> {
        try {
            const serverUrl = await this.resolveServerUrl();
            const response = await axios.get(`${serverUrl}/onboarding/status`, { timeout: 15000 });
            return response.data || {};
        } catch (e: any) {
            return { fetchError: e?.code === 'ECONNREFUSED' ? 'Agent server not running' : e?.message || String(e) };
        }
    }

    /** Semantic index availability (better-sqlite3 / ABI / chunk stats). */
    private async fetchSemanticStatus(): Promise<Record<string, unknown>> {
        try {
            const serverUrl = await this.resolveServerUrl();
            const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '';
            const response = await axios.get(`${serverUrl}/codebase/semantic-status`, {
                params: workspaceRoot ? { root: workspaceRoot } : {},
                timeout: 10000,
            });
            return response.data || {};
        } catch (e: any) {
            return {
                enabled: false,
                fetchError: e?.code === 'ECONNREFUSED' ? 'Agent server not running' : e?.message || String(e),
            };
        }
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken
    ) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'media')],
        };

        // Same as extension_old: set full HTML once (no loading, no replace). Models come via get-models.
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview, []);

        const pushOnboardingInfo = () => {
            const cfg = vscode.workspace.getConfiguration('isocode');
            const cfgLocal = vscode.workspace.getConfiguration('isocode-local');
            const useEmbedded =
                cfg.get<boolean>('useEmbeddedServer') !== false && cfgLocal.get<boolean>('useEmbeddedServer') !== false;
            webviewView.webview.postMessage({
                type: 'onboarding-info',
                value: { useEmbeddedServer: useEmbedded },
            });
        };

        const fetchAndPushModels = async () => {
            pushOnboardingInfo();
            const list = await this.fetchModels();
            webviewView.webview.postMessage({ type: 'models', value: list });
            // Also check health and inform the UI
            const health = await this.checkHealth();
            webviewView.webview.postMessage({ type: 'health', value: health });
            const onboardingStatus = await this.fetchOnboardingStatus();
            webviewView.webview.postMessage({ type: 'onboarding-status', value: onboardingStatus });
        };

        const pushRuntimeConfigToServer = async (): Promise<void> => {
            try {
                const cfg = vscode.workspace.getConfiguration('isocode');
                const shellPerm = cfg.get<string>('shellPermissions', 'ask');
                const editPerm = cfg.get<string>('editPermissions', 'ask');
                const mcpEnabled = cfg.get<boolean>('mcpEnabled', false);
                const mcpConfigText = cfg.get<string>('mcpConfig', '');
                const sysPrompt = cfg.get<string>('systemPrompt', '');
                const historyLimit = cfg.get<number>('historyLimit', 50);
                const contextWindow = cfg.get<number>('contextWindow', 10);
                const activeApiKey = (await this._extensionContext.secrets.get(this.secretApiKeyName)) || '';

                let parsedMcp: any[] = [];
                const hasMcpConfig = !!mcpConfigText?.trim();
                if (hasMcpConfig) {
                    try {
                        let raw = mcpConfigText.trim();
                        if (raw.startsWith('{')) raw = '[' + raw + ']';
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed)) {
                            parsedMcp = parsed.filter((s: any) => s && s.name && s.command);
                        }
                    } catch (e: any) {
                        this.output.appendLine(`IsoCode: MCP config parse failed during runtime sync: ${e?.message || String(e)}`);
                    }
                }
                const effectiveMcpEnabled = mcpEnabled || parsedMcp.length > 0;

                const contextWindowValue = contextWindow ? contextWindow * 1024 : undefined;
                const agentEngine = cfg.get<string>('agentEngine', 'anvil');
                const anvilRoot = (cfg.get<string>('anvilRoot', '') || '').trim();
                const modelSimple = cfg.get<string>('modelSimple', 'qwen2.5-coder:7b');
                const modelComplex = (cfg.get<string>('modelComplex', 'qwen3.6:27b') || '').trim();
                const llmProvider = cfg.get<string>('llmProvider', 'ollama');
                const llmApiBase = cfg.get<string>('llmApiBase', 'http://localhost:11434/v1');
                const defaultModel = cfg.get<string>('defaultModel', 'qwen2.5-coder:7b');
                const serverUrl = await this.resolveServerUrl();
                await axios.post(`${serverUrl}/config`, {
                    PERMISSIONS: {
                        run_shell: shellPerm,
                        write_file: editPerm,
                        replace_in_file: editPerm
                    },
                    MCP_SERVERS: parsedMcp,
                    MAX_HISTORY_MESSAGES: historyLimit,
                    CONTEXT_WINDOW_SIZE: contextWindowValue,
                    SYSTEM_PROMPT: sysPrompt || undefined,
                    LLM_API_KEY: activeApiKey || undefined,
                    LLM_PROVIDER: llmProvider,
                    LLM_API_BASE: llmApiBase,
                    LLM_MODEL_ID: defaultModel,
                    AGENT_ENGINE: agentEngine,
                    ANVIL_ROOT: anvilRoot || undefined,
                    MODEL_SIMPLE: modelSimple || undefined,
                    MODEL_COMPLEX: modelComplex || undefined
                }, { timeout: 10000 });
                if (effectiveMcpEnabled !== mcpEnabled) {
                    await cfg.update('mcpEnabled', true, vscode.ConfigurationTarget.Global);
                }
                this.output.appendLine(`IsoCode: runtime config synced (MCP enabled=${effectiveMcpEnabled}, servers=${parsedMcp.length})`);
            } catch (e: any) {
                this.output.appendLine(`IsoCode: runtime config sync failed: ${e?.message || String(e)}`);
            }
        };

        const postDocumentAsContext = (doc: vscode.TextDocument) => {
            try {
                if (doc.isUntitled || doc.uri.scheme !== 'file') return;
                const maxChars = 12000;
                const text = doc.getText();
                const content = text.length > maxChars ? text.slice(0, maxChars) + '\n...[truncated]' : text;
                webviewView.webview.postMessage({
                    type: "add-context-blob",
                    value: { name: path.basename(doc.fileName), content, path: doc.fileName }
                });
            } catch (_) {
                // Ignore transient editor/doc errors.
            }
        };

        const postActiveEditorContext = () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            postDocumentAsContext(editor.document);
        };

        const maxContextChars = 12000;
        /** Only the active editor's file (at most one). Avoids adding every open tab as context when sidebar first opens. */
        const getOpenEditorFiles = (): { path: string; name: string; content: string }[] => {
            const files: { path: string; name: string; content: string }[] = [];
            const editor = vscode.window.activeTextEditor;
            if (!editor) return files;
            const doc = editor.document;
            if (doc.isUntitled || doc.uri.scheme !== 'file') return files;
            const text = doc.getText();
            const content = text.length > maxContextChars ? text.slice(0, maxContextChars) + '\n...[truncated]' : text;
            files.push({ path: doc.fileName, name: path.basename(doc.fileName), content });
            return files;
        };

        const postSidebarOpened = () => {
            const openEditorFiles = getOpenEditorFiles();
            webviewView.webview.postMessage({ type: 'sidebar-opened', openEditorFiles });
        };

        webviewView.onDidChangeVisibility(() => {
            if (webviewView.visible) {
                setTimeout(() => postSidebarOpened(), 150);
            }
        });

        // Re-register live-sync listeners each time this view resolves.
        for (const d of this.liveSyncDisposables) d.dispose();
        this.liveSyncDisposables = [];
        this.liveSyncDisposables.push(
            vscode.window.onDidChangeActiveTextEditor((editor) => {
                if (editor) postDocumentAsContext(editor.document);
            }),
            vscode.workspace.onDidChangeTextDocument((event) => {
                const active = vscode.window.activeTextEditor;
                if (!active) return;
                if (event.document.uri.toString() !== active.document.uri.toString()) return;
                if (this.activeContextDebounce) clearTimeout(this.activeContextDebounce);
                this.activeContextDebounce = setTimeout(() => postDocumentAsContext(event.document), 350);
            }),
            vscode.workspace.onDidSaveTextDocument((doc) => {
                const active = vscode.window.activeTextEditor;
                if (!active) return;
                if (doc.uri.toString() !== active.document.uri.toString()) return;
                postDocumentAsContext(doc);
            })
        );
        // Don't push active editor on resolve; sidebar-opened (on visibility) sets context to open editors only

        webviewView.webview.onDidReceiveMessage(async (data) => {
            this.output.appendLine(`IsoCode: received message type=${data?.type ?? 'undefined'}`);
            if (data?.type === 'ask') this.output.show();
            switch (data?.type) {
                case "stop-agent": {
                    const sid = (data as any).sessionId || 'default';
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        await axios.post(`${serverUrl}/stop-agent`, { sessionId: sid }, { timeout: 5000 });
                        this.output.appendLine(`IsoCode: stop requested for session ${sid}`);
                    } catch (e: any) {
                        this.output.appendLine(`IsoCode: stop-agent failed: ${e?.message}`);
                    }
                    break;
                }
                case "ask": {
                    if (!data.value) {
                        webviewView.webview.postMessage({ type: 'addResponse', value: '❌ No message to send.' });
                        return;
                    }
                    const serverUrl = await this.resolveServerUrl();
                    const endpoint = serverUrl + '/chat';
                    // Track the model and mode for agent resume
                    if (data.model) { this.lastUsedModel = data.model; }
                    this.lastUsedAgentPlus = !!(data as any).agentPlus;
                    const payload: any = {
                        message: data.value,
                        autoMode: !!data.autoMode,
                        agentPlus: this.lastUsedAgentPlus,
                        model: data.model || undefined,
                        sessionId: (data as any).sessionId || 'default',
                        workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd()
                    };
                    if ((data as any).contextBlobs && Array.isArray((data as any).contextBlobs)) {
                        payload.context = (data as any).contextBlobs;
                    }
                    this.output.appendLine(`IsoCode: POST ${endpoint} (agent=${payload.autoMode}, model=${payload.model || 'default'})`);
                    try {
                        if (!payload.autoMode) {
                            // --- STREAMING BASIC CHAT ---
                            try {
                                const streamRes = await axios.request({
                                    url: endpoint,
                                    method: 'post',
                                    data: payload,
                                    responseType: 'stream',
                                    timeout: 120000,
                                    headers: { 'Content-Type': 'application/json', accept: 'text/event-stream' }
                                });
                                let fullResponse = '';
                                let streamBubbleCreated = false;
                                const processChatChunk = (eventText: string) => {
                                    const lines = eventText.split(/\r?\n/).filter((l: string) => l.startsWith('data:'));
                                    for (const line of lines) {
                                        const raw = line.replace(/^data:\s*/, '').trim();
                                        if (!raw || raw === '[DONE]') continue;
                                        try {
                                            const parsed = JSON.parse(raw);
                                            if (parsed.type === 'chunk' && parsed.content) {
                                                fullResponse += parsed.content;
                                                webviewView.webview.postMessage({ type: 'stream-chunk', content: parsed.content, first: !streamBubbleCreated });
                                                streamBubbleCreated = true;
                                            } else if (parsed.type === 'done') {
                                                webviewView.webview.postMessage({ type: 'stream-end', content: fullResponse });
                                            } else if (parsed.type === 'error') {
                                                webviewView.webview.postMessage({ type: 'addResponse', value: '❌ ' + parsed.content });
                                            }
                                        } catch { }
                                    }
                                };
                                await new Promise<void>((resolve, reject) => {
                                    let pending = '';
                                    streamRes.data.on('data', (chunk: Buffer) => {
                                        pending += chunk.toString();
                                        const events = pending.split(/\r?\n\r?\n/);
                                        pending = events.pop() || '';
                                        for (const ev of events) processChatChunk(ev);
                                    });
                                    streamRes.data.on('end', () => {
                                        if (pending.trim()) processChatChunk(pending);
                                        if (!streamBubbleCreated) {
                                            // Fallback: streaming didn't work, server returned normal JSON
                                        }
                                        resolve();
                                    });
                                    streamRes.data.on('error', reject);
                                });
                            } catch (streamErr: any) {
                                // Fallback to non-streaming if SSE fails
                                this.output.appendLine('IsoCode: stream failed, falling back to non-streaming: ' + streamErr.message);
                                const response = await axios.post(endpoint, payload, {
                                    timeout: 120000,
                                    headers: { 'Content-Type': 'application/json' }
                                });
                                const resData = response.data;
                                const text = typeof resData === 'string' ? resData
                                    : resData?.response || resData?.output
                                    || (resData?.choices?.[0]?.text || resData?.choices?.[0]?.message?.content)
                                    || JSON.stringify(resData);
                                webviewView.webview.postMessage({ type: 'addResponse', value: text });
                            }
                        } else if (payload.autoMode) {
                            const agentTimeout = payload.agentPlus ? 600000 : 300000;
                            const streamRes = await axios.request({
                                url: endpoint,
                                method: 'post',
                                data: payload,
                                responseType: 'stream',
                                timeout: agentTimeout,
                                headers: { 'Content-Type': 'application/json', accept: 'text/event-stream' }
                            });
                            let pending = '';
                            let sawFinal = false;
                            let sawDiffRequest = false;
                            const processSseEvent = (eventChunk: string) => {
                                const lines = eventChunk.split(/\r?\n/).filter((l: string) => l.startsWith('data:'));
                                for (const line of lines) {
                                    const raw = line.replace(/^data:\s*/, '').trim();
                                    if (!raw || raw === '[DONE]') continue;
                                    try {
                                        const parsed = JSON.parse(raw);
                                        if (parsed.type === 'final' && parsed.content != null) {
                                            sawFinal = true;
                                            webviewView.webview.postMessage({ type: 'addResponse', value: String(parsed.content) });
                                            continue;
                                        }
                                        if (parsed.type === 'diff_request') {
                                            sawDiffRequest = true;
                                        }
                                        if (parsed.type === 'open_file' && typeof parsed.path === 'string') {
                                            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
                                            if (root) {
                                                const fullPath = path.join(root, parsed.path);
                                                vscode.window.showTextDocument(vscode.Uri.file(fullPath), { preview: false }).then(() => { }, () => { });
                                            }
                                        }
                                        webviewView.webview.postMessage(parsed);
                                    } catch {
                                        // ignore malformed SSE item
                                    }
                                }
                            };
                            await new Promise<void>((resolve, reject) => {
                                streamRes.data.on('data', (chunk: Buffer) => {
                                    pending += chunk.toString();
                                    const events = pending.split(/\r?\n\r?\n/);
                                    pending = events.pop() || '';
                                    for (const ev of events) processSseEvent(ev);
                                });
                                streamRes.data.on('end', () => {
                                    if (pending.trim()) processSseEvent(pending);
                                    // diff_request is expected to end without final (waiting for user approval)
                                    if (!sawFinal && !sawDiffRequest) {
                                        webviewView.webview.postMessage({ type: 'addResponse', value: '⚠️ Agent stream ended unexpectedly. Try again or use /compact to free context.' });
                                    }
                                    resolve();
                                });
                                streamRes.data.on('error', reject);
                            });
                        }
                    } catch (error: any) {
                        const details = error.response?.data?.details;
                        const errObj = error.response?.data?.error;
                        const hint = error.response?.data?.hint || '';
                        const msg = (typeof details === 'string' ? details : details ? JSON.stringify(details) : undefined)
                            ?? (typeof errObj === 'string' ? errObj : errObj ? JSON.stringify(errObj) : undefined)
                            ?? error.message
                            ?? String(error);
                        let userMsg = msg;
                        const isQuotaLike = /quota|rate.?limit|billing|insufficient_quota|token limit|context length/i.test(String(msg || ''));
                        if (isQuotaLike) {
                            try {
                                const sid = (data as any).sessionId || 'default';
                                await axios.post(`${serverUrl}/compact`, {
                                    sessionId: sid,
                                    model: data.model || this.lastUsedModel || undefined
                                }, { timeout: 20000 });
                                userMsg += '\n\nContext snapshot saved. Switch to your local model and run /grasp to continue with context awareness.';
                            } catch {
                                userMsg += '\n\nTip: switch to your local model and run /grasp to rebuild context from recent chat.';
                            }
                        }
                        if (error.code === 'ECONNREFUSED') {
                            userMsg = 'Cannot connect to agent server. Make sure it is running (npm start from project root).';
                        } else if (hint) {
                            userMsg = `${msg}\n\n${hint}`;
                        }
                        if (isQuotaLike && !/\/grasp/i.test(userMsg)) {
                            userMsg += '\n\nSwitch to your local model and run /grasp to continue with context awareness.';
                        }
                        this.output.appendLine(`IsoCode: chat error: ${userMsg}`);
                        webviewView.webview.postMessage({ type: 'addResponse', value: '❌ ' + userMsg });
                    }
                    break;
                }
                case "search-files": {
                    const query = (data.value as string).toLowerCase();

                    // Respect .isoexclude patterns (IsoCode)
                    const excludePatterns: string[] = [];
                    const workspaceFolders = vscode.workspace.workspaceFolders;
                    if (workspaceFolders) {
                        for (const folder of workspaceFolders) {
                            try {
                                const excludeUri = vscode.Uri.joinPath(folder.uri, '.isoexclude');
                                const doc = await vscode.workspace.openTextDocument(excludeUri);
                                const lines = doc.getText().split('\n');
                                for (const line of lines) {
                                    const trimmed = line.trim();
                                    if (trimmed && !trimmed.startsWith('#')) {
                                        excludePatterns.push(trimmed);
                                        excludePatterns.push(`**/${trimmed}`);
                                    }
                                }
                            } catch {
                                // no .isoexclude, ignore
                            }
                        }
                    }

                    const excludeGlob = excludePatterns.length > 0 ? `{${excludePatterns.join(',')}}` : undefined;
                    const files = await vscode.workspace.findFiles('**/*', excludeGlob);
                    const fileMatches = files
                        .filter(f =>
                            f.fsPath.toLowerCase().includes(query) ||
                            f.fsPath.split(/[\\/]/).pop()?.toLowerCase().includes(query)
                        )
                        .slice(0, 20)
                        .map(f => ({
                            label: f.fsPath.split(/[\\/]/).pop(),
                            path: f.fsPath,
                            kind: 'file'
                        }));

                    const folderSet = new Set<string>();
                    for (const f of files) {
                        const parts = f.fsPath.split(/[\\/]/);
                        for (let i = 1; i < parts.length - 1; i++) {
                            const dir = parts.slice(0, i + 1).join(path.sep);
                            folderSet.add(dir);
                        }
                    }
                    const folderMatches = Array.from(folderSet)
                        .filter((p) => p.toLowerCase().includes(query))
                        .slice(0, 10)
                        .map((p) => ({
                            label: `📁 ${p.split(/[\\/]/).pop() || p}`,
                            path: p,
                            kind: 'folder'
                        }));

                    const matches = [...folderMatches, ...fileMatches].slice(0, 12);

                    webviewView.webview.postMessage({
                        type: "search-results",
                        value: matches
                    });
                    break;
                }
                case "get-active-file": {
                    postActiveEditorContext();
                    break;
                }
                case "select-context-files": {
                    const files = await vscode.window.showOpenDialog({
                        canSelectMany: true,
                        openLabel: 'Add to Context',
                        canSelectFiles: true,
                        canSelectFolders: true
                    });

                    if (files && files.length > 0) {
                        const maxFiles = 50;
                        const maxCharsPerFile = 12000;
                        let added = 0;
                        for (const uri of files) {
                            if (added >= maxFiles) break;
                            try {
                                const stat = await vscode.workspace.fs.stat(uri);
                                if (stat.type === vscode.FileType.Directory) {
                                    const pattern = new vscode.RelativePattern(uri, '**/*');
                                    const folderFiles = await vscode.workspace.findFiles(pattern, '**/node_modules/**', 80);
                                    for (const f of folderFiles) {
                                        if (added >= maxFiles) break;
                                        try {
                                            const doc = await vscode.workspace.openTextDocument(f);
                                            const text = doc.getText();
                                            const content = text.length > maxCharsPerFile ? text.slice(0, maxCharsPerFile) + '\n...[truncated]' : text;
                                            webviewView.webview.postMessage({
                                                type: "add-context-blob",
                                                value: { name: f.fsPath.split(/[\\/]/).pop(), content, path: f.fsPath }
                                            });
                                            added++;
                                        } catch (_) { /* skip binary/large */ }
                                    }
                                } else {
                                    const doc = await vscode.workspace.openTextDocument(uri);
                                    const text = doc.getText();
                                    const content = text.length > maxCharsPerFile ? text.slice(0, maxCharsPerFile) + '\n...[truncated]' : text;
                                    webviewView.webview.postMessage({
                                        type: "add-context-blob",
                                        value: { name: uri.fsPath.split(/[\\/]/).pop(), content, path: uri.fsPath }
                                    });
                                    added++;
                                }
                            } catch (e) {
                                console.error("Error reading file/folder:", e);
                            }
                        }
                    }
                    break;
                }
                case "add-workspace-folder-context": {
                    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
                    if (!root) break;
                    const pattern = new vscode.RelativePattern(root, '**/*');
                    const allFiles = await vscode.workspace.findFiles(pattern, '**/node_modules/**,**/.git/**,**/dist/**,**/out/**', 100);
                    const maxChars = 8000;
                    let count = 0;
                    for (const f of allFiles) {
                        if (count >= 60) break;
                        try {
                            const doc = await vscode.workspace.openTextDocument(f);
                            const text = doc.getText();
                            const content = text.length > maxChars ? text.slice(0, maxChars) + '\n...[truncated]' : text;
                            webviewView.webview.postMessage({
                                type: "add-context-blob",
                                value: { name: f.fsPath.split(/[\\/]/).pop(), content, path: f.fsPath }
                            });
                            count++;
                        } catch (_) { }
                    }
                    vscode.window.showInformationMessage(`Added ${count} files from workspace to context.`);
                    break;
                }
                case "read-file-context": {
                    const filePath = data.value as string;
                    try {
                        const uri = vscode.Uri.file(filePath);
                        const doc = await vscode.workspace.openTextDocument(uri);
                        webviewView.webview.postMessage({
                            type: "add-context-blob",
                            value: { name: filePath.split(/[\\/]/).pop(), content: doc.getText(), path: filePath }
                        });
                    }
                    catch (e) {
                        console.error("Error reading context file:", e);
                    }
                    break;
                }
                case "read-folder-context": {
                    const folderPath = data.value as string;
                    try {
                        const folderUri = vscode.Uri.file(folderPath);
                        const pattern = new vscode.RelativePattern(folderUri, '**/*');
                        const folderFiles = await vscode.workspace.findFiles(pattern, '**/node_modules/**', 40);
                        const maxCharsPerFile = 8000;
                        let added = 0;
                        for (const f of folderFiles) {
                            if (added >= 30) break;
                            try {
                                const doc = await vscode.workspace.openTextDocument(f);
                                const text = doc.getText();
                                const content = text.length > maxCharsPerFile ? text.slice(0, maxCharsPerFile) + '\n...[truncated]' : text;
                                webviewView.webview.postMessage({
                                    type: "add-context-blob",
                                    value: { name: f.fsPath.split(/[\\/]/).pop(), content, path: f.fsPath }
                                });
                                added++;
                            } catch { }
                        }
                    } catch (e) {
                        console.error("Error reading folder context:", e);
                    }
                    break;
                }
                case "insert-at-cursor": {
                    const editor = vscode.window.activeTextEditor;
                    if (editor) {
                        const text = data.value as string;
                        editor.edit((editBuilder) => {
                            editBuilder.replace(editor.selection, text);
                        });
                    }
                    else {
                        vscode.window.showWarningMessage("No active editor found to insert code");
                    }
                    break;
                }
                case "create-new-session": {
                    // Clear old agent session on the server
                    const oldSessionId = (data as any).oldSessionId;
                    if (oldSessionId) {
                        try {
                            const serverUrl = await this.resolveServerUrl();
                            await axios.post(`${serverUrl}/clear-session`, { sessionId: oldSessionId }, { timeout: 5000 });
                        } catch { }
                    }
                    webviewView.webview.postMessage({ type: "clear-chat" });
                    break;
                }
                case "prelimit-snapshot": {
                    const sid = (data as any).sessionId || 'default';
                    const model = (data as any).model || this.lastUsedModel || undefined;
                    const snapshotText = String((data as any).snapshotText || '');
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        await axios.post(`${serverUrl}/compact`, {
                            sessionId: sid,
                            model
                        }, { timeout: 20000 });
                        this.output.appendLine(`IsoCode: pre-limit snapshot compacted for session=${sid}`);
                    } catch (e: any) {
                        this.output.appendLine(`IsoCode: pre-limit compact failed: ${e?.message || String(e)}`);
                    }
                    webviewView.webview.postMessage({
                        type: 'prelimit-snapshot-saved',
                        snapshotText
                    });
                    break;
                }
                case "close-sidebar": {
                    vscode.commands.executeCommand("workbench.action.closeSidebar");
                    break;
                }
                case "get-settings": {
                    const config = vscode.workspace.getConfiguration('isocode');
                    const shellPerm = config.get<string>('shellPermissions', 'ask');
                    const editPerm = config.get<string>('editPermissions', 'ask');
                    const mcpCfg = config.get<string>('mcpConfig', '');
                    const sysPrompt = config.get<string>('systemPrompt', '');
                    const historyLimit = config.get<number>('historyLimit', 50);
                    const contextWindow = config.get<number>('contextWindow', 10);
                    const mcpEnabled = config.get<boolean>('mcpEnabled', false);
                    const effectiveMcpEnabled = mcpEnabled || !!(mcpCfg && String(mcpCfg).trim());
                    const hasApiKey = !!(await this._extensionContext.secrets.get(this.secretApiKeyName));
                    webviewView.webview.postMessage({
                        type: "settings",
                        value: {
                            shellPerm,
                            editPerm,
                            mcpConfig: mcpCfg,
                            sysPrompt,
                            historyLimit,
                            contextWindow,
                            mcpEnabled: effectiveMcpEnabled,
                            hasApiKey
                        }
                    });
                    break;
                }
                case "save-settings": {
                    const settings = data.value as {
                        shellPerm: string;
                        editPerm: string;
                        mcpConfig: string;
                        sysPrompt: string;
                        historyLimit: number;
                        contextWindow: number;
                        mcpEnabled: boolean;
                        llmApiKey?: string;
                    };
                    const config = vscode.workspace.getConfiguration('isocode');
                        await config.update('shellPermissions', settings.shellPerm, vscode.ConfigurationTarget.Global);
                        await config.update('editPermissions', settings.editPerm, vscode.ConfigurationTarget.Global);
                        await config.update('mcpConfig', settings.mcpConfig, vscode.ConfigurationTarget.Global);
                        await config.update('systemPrompt', settings.sysPrompt, vscode.ConfigurationTarget.Global);
                        await config.update('historyLimit', settings.historyLimit, vscode.ConfigurationTarget.Global);
                        await config.update('contextWindow', settings.contextWindow, vscode.ConfigurationTarget.Global);
                        await config.update('mcpEnabled', settings.mcpEnabled, vscode.ConfigurationTarget.Global);

                        const trimmedApiKey = String(settings.llmApiKey || '').trim();
                        if (trimmedApiKey) {
                            await this._extensionContext.secrets.store(this.secretApiKeyName, trimmedApiKey);
                            this.output.appendLine('IsoCode: LLM API key stored securely in VS Code SecretStorage');
                        }
                        const activeApiKey = (await this._extensionContext.secrets.get(this.secretApiKeyName)) || '';

                        // Push runtime settings to local server (critical for MCP to actually work)
                        try {
                            const serverUrl = await this.resolveServerUrl();
                            let parsedMcp: any[] = [];
                            if (settings.mcpConfig?.trim()) {
                                try {
                                    let configText = settings.mcpConfig.trim();
                                    // Auto-wrap in array if user provided a single object
                                    if (configText.startsWith('{')) configText = '[' + configText + ']';
                                    const parsed = JSON.parse(configText);
                                    if (Array.isArray(parsed)) {
                                        parsedMcp = parsed.filter((s: any) => s && s.name && s.command);
                                    }
                                    if (parsedMcp.length > 0) {
                                        this.output.appendLine(`IsoCode: MCP config parsed successfully: ${parsedMcp.length} server(s) — ${parsedMcp.map((s: any) => s.name).join(', ')}`);
                                    }
                                } catch (e: any) {
                                    this.output.appendLine(`IsoCode: MCP config parse failed: ${e.message}. Make sure it's valid JSON.`);
                                    webviewView.webview.postMessage({ type: 'addResponse', value: `⚠️ MCP config is not valid JSON: ${e.message}` });
                                }
                            }
                            const effectiveMcpEnabled = !!settings.mcpEnabled || parsedMcp.length > 0;
                            if (effectiveMcpEnabled !== !!settings.mcpEnabled) {
                                await config.update('mcpEnabled', true, vscode.ConfigurationTarget.Global);
                            }
                            const contextWindowValue = settings.contextWindow ? settings.contextWindow * 1024 : undefined;
                            await axios.post(`${serverUrl}/config`, {
                                PERMISSIONS: {
                                    run_shell: settings.shellPerm,
                                    write_file: settings.editPerm,
                                    replace_in_file: settings.editPerm
                                },
                                MCP_SERVERS: parsedMcp,
                                MAX_HISTORY_MESSAGES: settings.historyLimit,
                                CONTEXT_WINDOW_SIZE: contextWindowValue,
                                SYSTEM_PROMPT: settings.sysPrompt || undefined,
                                LLM_API_KEY: activeApiKey || undefined
                            }, { timeout: 10000 });
                            this.output.appendLine(`IsoCode: pushed settings to server (${serverUrl}/config), MCP enabled=${effectiveMcpEnabled}, servers=${parsedMcp.length}`);
                            if (parsedMcp.length > 0) {
                                webviewView.webview.postMessage({ type: 'addResponse', value: `MCP servers configured: ${parsedMcp.map((s: any) => s.name).join(', ')}` });
                            }
                        } catch (e: any) {
                            this.output.appendLine(`IsoCode: failed to push settings to server: ${e?.message || String(e)}`);
                            webviewView.webview.postMessage({ type: 'addResponse', value: '⚠️ Failed to push settings to server. Is it running?' });
                        }

                        vscode.window.showInformationMessage('IsoCode settings saved');
                    break;
                }
                case "clear-api-key": {
                    await this._extensionContext.secrets.delete(this.secretApiKeyName);
                    this.output.appendLine('IsoCode: cleared stored LLM API key');
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        await axios.post(`${serverUrl}/config`, { LLM_API_KEY: '' }, { timeout: 8000 });
                    } catch (e: any) {
                        this.output.appendLine(`IsoCode: failed clearing runtime API key: ${e?.message || String(e)}`);
                    }
                    webviewView.webview.postMessage({ type: 'api-key-cleared' });
                    break;
                }
                case "get-models": {
                    await fetchAndPushModels();
                    break;
                }
                case "test-connection": {
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        const [h, m, ob] = await Promise.all([
                            axios.get(`${serverUrl}/health`, { timeout: 12000 }),
                            axios.get(`${serverUrl}/models`, { timeout: 20000 }),
                            axios.get(`${serverUrl}/onboarding/status`, { timeout: 15000 }).catch(() => ({ data: null })),
                        ]);
                        const modelsArr = Array.isArray(m.data?.models) ? m.data.models : [];
                        const firstId =
                            modelsArr.length > 0
                                ? String(modelsArr[0].id || modelsArr[0].name || modelsArr[0].model || "").trim()
                                : "";
                        let sample: { ok?: boolean; reply?: string; error?: string; prompt?: string } | null = null;
                        if (h.data?.ok && firstId) {
                            try {
                                const tr = await axios.post(
                                    `${serverUrl}/onboarding/test-sample`,
                                    { model: firstId },
                                    { timeout: 180000 }
                                );
                                sample = tr.data || null;
                            } catch (te: any) {
                                sample = { ok: false, error: te?.message || String(te) };
                            }
                        }
                        // Keep model dropdown in sync with successful test results.
                        const refreshedModels = modelsArr.map((x: any) => ({
                            id: x?.id || x?.name || x?.model || String(x),
                            displayName: x?.displayName || x?.id || x?.name || x?.model || String(x),
                        }));
                        webviewView.webview.postMessage({
                            type: 'models',
                            value: refreshedModels,
                        });
                        webviewView.webview.postMessage({
                            type: 'connection-test-result',
                            value: {
                                ok: true,
                                health: h.data,
                                models: m.data,
                                onboarding: ob.data,
                                sampleTest: sample,
                            },
                        });
                    } catch (e: any) {
                        webviewView.webview.postMessage({
                            type: 'connection-test-result',
                            value: {
                                ok: false,
                                error: e?.message || String(e),
                                code: e?.code,
                            },
                        });
                    }
                    break;
                }
                case "ollama-pull": {
                    const raw = data as { model?: string };
                    const model = typeof raw?.model === "string" && raw.model.trim() ? raw.model.trim() : "qwen2.5-coder:7b";
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        await vscode.window.withProgress(
                            {
                                location: vscode.ProgressLocation.Notification,
                                title: `IsoCode: pulling ${model}…`,
                                cancellable: false,
                            },
                            async () => {
                                const r = await axios.post(`${serverUrl}/onboarding/ollama/pull`, { model }, { timeout: 3_600_000 });
                                const ok = r.data?.ok === true;
                                if (ok) {
                                    vscode.window.showInformationMessage(`IsoCode: finished pulling ${model}`);
                                } else {
                                    vscode.window.showErrorMessage(`IsoCode: pull failed — ${r.data?.error || "unknown"}`);
                                }
                                webviewView.webview.postMessage({
                                    type: "ollama-pull-result",
                                    value: { ok, model, ...r.data },
                                });
                                await fetchAndPushModels();
                            }
                        );
                    } catch (e: any) {
                        vscode.window.showErrorMessage(`IsoCode: pull failed — ${e?.message || String(e)}`);
                        webviewView.webview.postMessage({
                            type: "ollama-pull-result",
                            value: { ok: false, model, error: e?.message || String(e) },
                        });
                    }
                    break;
                }
                case "open-external": {
                    const raw = String((data as { url?: string }).url || '').trim();
                    if (/^https?:\/\//i.test(raw)) {
                        await vscode.env.openExternal(vscode.Uri.parse(raw));
                    }
                    break;
                }
                case "webview-ready": {
                    this.output.appendLine('IsoCode: webview ready');
                    await pushRuntimeConfigToServer();
                    const seen = this._extensionContext.globalState.get<boolean>(SidebarProvider.ONBOARDING_SEEN_KEY, false);
                    webviewView.webview.postMessage({
                        type: 'onboarding-visibility',
                        value: { shouldShow: !seen, firstLaunch: !seen }
                    });
                    await fetchAndPushModels();
                    if (!seen) {
                        setTimeout(() => {
                            webviewView.webview.postMessage({ type: 'auto-setup-check' });
                        }, 800);
                    }
                    const semanticStatus = await this.fetchSemanticStatus();
                    if (semanticStatus.enabled === false) {
                        webviewView.webview.postMessage({
                            type: 'semantic-status-warning',
                            value: semanticStatus,
                        });
                    }
                    break;
                }
                case "onboarding-dismissed": {
                    await this._extensionContext.globalState.update(SidebarProvider.ONBOARDING_SEEN_KEY, true);
                    break;
                }
                case 'preview-diff': {
                const { filePath, diff } = data;
                await this.previewDiff(filePath, diff);
                break;
                }
                case 'agent-decision': {
                const { sessionId, decision, filePath, diff } = data;
                if (decision === 'approve' && filePath) {
                    await this.applyDiffLocally(filePath, diff || '');
                } else if (decision === 'reject' && filePath) {
                    await this.rejectDiffLocally(filePath);
                }
                const id = (typeof sessionId === 'string' && sessionId) ? sessionId : 'default';
                const modelForResume = (data as any).model || this.lastUsedModel;
                this.resumeAgentStream(id, webviewView, decision || 'reject', modelForResume, typeof diff === 'string' ? diff : undefined);
                break;
                }
                case 'chat-apply-code': {
                    // Chat mode: user wants to apply a code block to a context file
                    const targetPath = data.filePath as string;
                    const newCode = data.code as string;
                    if (!targetPath || !newCode) break;
                    try {
                        const absPath = path.isAbsolute(targetPath)
                            ? targetPath
                            : path.join(vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '', targetPath);
                        let original = '';
                        try { original = fs.readFileSync(absPath, 'utf8'); } catch { }

                        const { createTwoFilesPatch } = require('diff');
                        const patch = createTwoFilesPatch(
                            path.basename(absPath), path.basename(absPath),
                            original, newCode, '', '', { context: 3 }
                        );

                        // Show VS Code diff preview
                        await this.previewDiff(targetPath, patch);

                        // Also send as diff_request to the webview so user gets Accept/Reject
                        webviewView.webview.postMessage({
                            type: 'diff_request',
                            filePath: targetPath,
                            diff: patch,
                            sessionId: 'chat'
                        });
                    } catch (e: any) {
                        this.output.appendLine('IsoCode: chat-apply-code error: ' + e.message);
                        webviewView.webview.postMessage({
                            type: 'addResponse',
                            value: '❌ Could not generate diff: ' + e.message
                        });
                    }
                    break;
                }
                case 'compact': {
                    // Compact conversation context (like /compact command)
                    const compactSessionId = (data as any).sessionId || 'default';
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        const result = await axios.post(`${serverUrl}/compact`, {
                            sessionId: compactSessionId,
                            model: this.lastUsedModel || undefined
                        }, { timeout: 60000 });
                        const r = result.data;
                        if (r?.ok) {
                            webviewView.webview.postMessage({
                                type: 'addResponse',
                                value: `Context compacted: ${r.before} → ${r.after} messages (removed ${r.removedCount || 0} old messages)`
                            });
                        } else {
                            webviewView.webview.postMessage({
                                type: 'addResponse',
                                value: r?.message || r?.error || 'Nothing to compact'
                            });
                        }
                    } catch (e: any) {
                        webviewView.webview.postMessage({
                            type: 'addResponse',
                            value: '❌ Compact failed: ' + (e?.message || String(e))
                        });
                    }
                    break;
                }
                case 'switch-model': {
                    // User switched model mid-chat — summarize context for new model
                    const newModel = (data as any).model as string;
                    const switchSessionId = (data as any).sessionId || 'default';
                    if (!newModel) break;
                    this.lastUsedModel = newModel;
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        const result = await axios.post(`${serverUrl}/switch-model`, {
                            sessionId: switchSessionId,
                            model: newModel
                        }, { timeout: 30000 });
                        if (result.data?.ok) {
                            webviewView.webview.postMessage({
                                type: 'addResponse',
                                value: `Switched to ${newModel}. Context summarized for the new model.`
                            });
                        }
                    } catch (e: any) {
                        this.output.appendLine('IsoCode: model switch failed: ' + e.message);
                    }
                    break;
                }
                case 'get-sessions': {
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        const result = await axios.get(`${serverUrl}/sessions`, { timeout: 8000 });
                        webviewView.webview.postMessage({
                            type: 'sessions',
                            value: result.data
                        });
                    } catch (e: any) {
                        webviewView.webview.postMessage({
                            type: 'sessions',
                            value: { active: [], saved: [] }
                        });
                    }
                    break;
                }
                case 'get-capabilities': {
                    try {
                        const serverUrl = await this.resolveServerUrl();
                        const result = await axios.get(`${serverUrl}/capabilities`, { timeout: 10000 });
                        webviewView.webview.postMessage({
                            type: 'capabilities',
                            value: result.data || {}
                        });
                    } catch (e: any) {
                        webviewView.webview.postMessage({
                            type: 'capabilities',
                            value: {
                                modes: { chatTools: true, agentTools: true, agentPlusTools: true },
                                skills: ['fix', 'refactor', 'optimize', 'compact', 'grasp'],
                                tools: []
                            }
                        });
                    }
                    break;
                }
                case 'mcp-list-tools': {
                    try {
                        await pushRuntimeConfigToServer();
                        const serverUrl = await this.resolveServerUrl();
                        const [statusRes, result] = await Promise.all([
                            axios.get(`${serverUrl}/mcp-status`, { timeout: 10000 }).catch(() => ({ data: null })),
                            axios.get(`${serverUrl}/mcp/tools`, { timeout: 25000 })
                        ]);
                        const data = result.data || {};
                        const tools = Array.isArray(data.tools_flat) ? data.tools_flat : [];
                        const servers = data.servers || {};
                        const diagnostics = Array.isArray(data.diagnostics) ? data.diagnostics : [];
                        const configured = Number(statusRes?.data?.configured ?? data.configured ?? 0);
                        const connected = Number(data.connected ?? 0);
                        const configuredNames = Array.isArray(statusRes?.data?.servers)
                            ? statusRes.data.servers.map((s: any) => s?.name).filter(Boolean)
                            : [];
                        let msg = '**MCP tool connectivity**\n\n';
                        msg += `- Configured servers: ${configured}${configuredNames.length ? ' (' + configuredNames.join(', ') + ')' : ''}\n`;
                        if (configured > 0) {
                            msg += `- Connected: ${connected}/${configured}\n`;
                        }
                        const serverNames = Object.keys(servers);
                        if (serverNames.length === 0) {
                            msg += '- No MCP servers connected.\n';
                        } else {
                            for (const s of serverNames) {
                                const sv = servers[s];
                                if (sv?.error) msg += `- ${s}: error: ${sv.error}\n`;
                                else msg += `- ${s}: connected\n`;
                            }
                        }
                        if (tools.length > 0) {
                            msg += '\n**Available MCP tools**\n';
                            msg += tools.slice(0, 60).map((t: any) => `- \`${t.server}.${t.tool}\` — ${t.description || ''}`).join('\n');
                        } else {
                            msg += '\n- No tools discovered from connected MCP servers.';
                            msg += '\n- Check `isocode.mcpEnabled=true` and valid `isocode.mcpConfig` JSON.';
                            if (configured <= 0) {
                                msg += '\n- Server currently has 0 MCP servers configured.';
                            }
                        }
                        if (diagnostics.length > 0) {
                            msg += '\n\n**Diagnostics**\n';
                            msg += diagnostics.map((d: string) => `- ${d}`).join('\n');
                        }
                        webviewView.webview.postMessage({ type: 'addResponse', value: msg });
                    } catch (e: any) {
                        webviewView.webview.postMessage({
                            type: 'addResponse',
                            value: '❌ MCP list tools failed: ' + (e?.message || String(e))
                        });
                    }
                    break;
                }

            }
        });

        setTimeout(() => fetchAndPushModels(), 600);
    }


    /**
     * Pending diffs: original content saved so Reject can restore it.
     * The proposed content is written directly to the real file for live preview.
     */
    private pendingDiffBackups: Map<string, { absPath: string; original: string }> = new Map();

    /**
     * IsoCode live diff preview:
     * 1. Save original content as backup
     * 2. Write proposed content directly to the real file
     * 3. Open vscode.diff with backup (left) vs real file (right)
     * The user sees the diff inline on the actual file.
     */
    private async previewDiff(filePath: string, diff: string): Promise<void> {
        try {
            const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '';
            const absPath = path.isAbsolute(filePath)
                ? filePath
                : path.join(wsRoot, filePath);

            this.output.appendLine(`IsoCode: previewDiff file=${filePath} absPath=${absPath}`);

            // Read the current file content (the original)
            let original = '';
            if (fs.existsSync(absPath)) {
                try { original = fs.readFileSync(absPath, 'utf8'); } catch { }
            }

            // Compute proposed content by applying the patch
            let proposed = this.tryApplyPatch(original, diff, filePath);
            if (proposed === null) {
                this.output.appendLine('IsoCode: all applyPatch attempts failed');
                const doc = await vscode.workspace.openTextDocument({
                    content: diff, language: 'diff'
                });
                await vscode.window.showTextDocument(doc, { preview: true });
                return;
            }

            // Save backup of original (for Reject)
            this.pendingDiffBackups.set(filePath, { absPath, original });

            // Write proposed content directly to the real file
            const dir = path.dirname(absPath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(absPath, proposed, 'utf8');

            // Save original to a temp file for the left side of the diff
            const tmpDir = path.join(os.tmpdir(), 'isocode-diff');
            if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
            const backupFile = path.join(tmpDir, `original_${path.basename(filePath)}`);
            fs.writeFileSync(backupFile, original, 'utf8');

            // Open diff: left = original (temp), right = real file (now has proposed)
            await vscode.commands.executeCommand(
                'vscode.diff',
                vscode.Uri.file(backupFile),
                vscode.Uri.file(absPath),
                `${path.basename(filePath)} — Proposed Changes`
            );
        } catch (err: any) {
            this.output.appendLine(`IsoCode: previewDiff error: ${err?.message || String(err)}`);
            vscode.window.showErrorMessage('Diff preview failed: ' + (err?.message || String(err)));
        }
    }

    /**
     * Try multiple strategies to apply a patch (LLMs produce inconsistent diff headers).
     */
    private tryApplyPatch(original: string, diff: string, filePath: string): string | null {
        const basename = path.basename(filePath);
        const attempts = [
            diff,
            diff.replace(/^---\s+.+$/m, `--- a/${basename}`).replace(/^\+\+\+\s+.+$/m, `+++ b/${basename}`),
            diff.replace(/^(---|\+\+\+)\s+\S+/gm, (_, prefix) => `${prefix} ${basename}`),
            diff.replace(/^(---|\+\+\+)\s+[a-z]\/\S+/gm, (_, prefix) => `${prefix} ${basename}`),
        ];
        for (const attempt of attempts) {
            const result = applyPatch(original, attempt);
            if (result !== false) return result;
        }
        return null;
    }

    /**
     * Accept: file already has proposed content. Just close diff and clean up.
     */
    private async applyDiffLocally(filePath: string, _diff: string) {
        try {
            // File already has the proposed content from previewDiff.
            // Just clean up the backup and close the diff tab.
            this.pendingDiffBackups.delete(filePath);

            const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '';
            const absPath = path.isAbsolute(filePath)
                ? filePath
                : path.join(wsRoot, filePath);

            this.output.appendLine(`IsoCode: accepted changes on ${absPath}`);

            // Close diff editor and open the file normally
            await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
            const uri = vscode.Uri.file(absPath);
            const doc = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(doc, { preview: false });
        } catch (e: any) {
            this.output.appendLine(`IsoCode: accept error: ${e?.message || String(e)}`);
        }
    }

    /**
     * Reject: restore original content from backup.
     */
    private async rejectDiffLocally(filePath: string) {
        try {
            const backup = this.pendingDiffBackups.get(filePath);
            if (backup) {
                fs.writeFileSync(backup.absPath, backup.original, 'utf8');
                this.pendingDiffBackups.delete(filePath);
                this.output.appendLine(`IsoCode: rejected changes, restored ${backup.absPath}`);

                // Close diff editor and open the restored file
                await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
                const uri = vscode.Uri.file(backup.absPath);
                const doc = await vscode.workspace.openTextDocument(uri);
                await vscode.window.showTextDocument(doc, { preview: false });
            }
        } catch (e: any) {
            this.output.appendLine(`IsoCode: reject restore error: ${e?.message || String(e)}`);
        }
    }


    private async resumeAgentStream(
    sessionId: string,
    webviewView: vscode.WebviewView,
    decision: 'approve' | 'reject',
    model?: string,
    diff?: string
    ) {
    try {
        const serverUrl = await this.resolveServerUrl();
        this.output.appendLine(`IsoCode: resuming agent session=${sessionId} decision=${decision} model=${model || 'session-default'} agentPlus=${this.lastUsedAgentPlus}`);
        const res = await axios.request({
            url: `${serverUrl}/chat`,
        method: 'post',
        data: {
            sessionId,
            decision,
            diff: diff || undefined,
            autoMode: true,
            agentPlus: this.lastUsedAgentPlus,
            model: model || undefined
        },
        responseType: 'stream',
        headers: { accept: 'text/event-stream' },
        timeout: this.lastUsedAgentPlus ? 600000 : 300000
        });

        const stream = res.data;
        let buffer = '';

        stream.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() || '';

        for (const part of parts) {
            const m = part.match(/data:\s*(.*)/s);
            if (!m) continue;

            try {
            const parsed = JSON.parse(m[1]);
            webviewView.webview.postMessage(parsed);
            } catch {
            // ignore
            }
        }
        });

        stream.on('end', () => {
            if (buffer.trim()) {
                const m = buffer.match(/data:\s*(.*)/s);
                if (m) {
                    try {
                        const parsed = JSON.parse(m[1]);
                        webviewView.webview.postMessage(parsed);
                    } catch { }
                }
            }
        });

        stream.on('error', (err: any) => {
        this.output.appendLine('Resume stream error: ' + String(err));
        webviewView.webview.postMessage({ type: 'addResponse', value: '❌ Agent resume failed: ' + String(err) });
        });
    } catch (err: any) {
        const msg = err?.response?.data ? JSON.stringify(err.response.data) : String(err);
        this.output.appendLine('Failed to resume agent: ' + msg);
        webviewView.webview.postMessage({ type: 'addResponse', value: '❌ Agent resume failed: ' + msg });
    }
    }


    private _getLoadingHtml(webview: vscode.Webview): string {
        const nonce = this.getNonce();
        return `<!DOCTYPE html><html><head><meta charset="UTF-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
            <style>body{display:flex;align-items:center;justify-content:center;min-height:200px;margin:0;font-family:system-ui;color:var(--vscode-foreground,#ccc);}
            .dot{width:8px;height:8px;background:currentColor;border-radius:50%;animation:bounce 1.4s ease-in-out infinite both;}
            .dot:nth-child(1){animation-delay:-0.32s}.dot:nth-child(2){animation-delay:-0.16s}
            @keyframes bounce{0%,80%,100%{transform:scale(0)}40%{transform:scale(1)}}
            .loader{display:flex;gap:6px;align-items:center;}</style></head>
            <body><div class="loader"><span>Loading IsoCode</span><span class="dot"></span><span class="dot"></span><span class="dot"></span></div></body></html>`;
    }

    private _getHtmlForWebview(webview: vscode.Webview, initialModels: Array<{ id: string; displayName: string }> = []) {
        const nonce = this.getNonce();
        const styleResetUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "reset.css")
        );
        const styleMainUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "styles.css")
        );
        const styleComponentsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "components.css")
        );
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "main.js")
        );
        const artifactsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "artifacts.js")
        );
        const diffViewerUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "diff-viewer.js")
        );
        const toolTimelineUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "tool-timeline.js")
        );
        const conversationManagerUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "conversation-manager.js")
        );
        const workflowCommandsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "workflow-commands.js")
        );
        const codeActionsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "code-actions.js")
        );
        const iconUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, "media", "icon.png")
        );

        const modelsJson = JSON.stringify(initialModels);

        return `<!DOCTYPE html>
            <html lang="en" style="background: var(--vscode-editor-background, #1e1e1e) !important;">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy"
                content="default-src 'none';
                    style-src ${webview.cspSource} 'unsafe-inline' https://fonts.googleapis.com;
                    font-src ${webview.cspSource} https://fonts.gstatic.com;
                    img-src ${webview.cspSource} https: data:;
                    script-src ${webview.cspSource} 'nonce-${nonce}';">
                <link href="https://fonts.googleapis.com/icon?family=Material+Symbols+Outlined" rel="stylesheet">
                <link href="${styleResetUri}" rel="stylesheet">
                <link href="${styleMainUri}" rel="stylesheet">
                <link href="${styleComponentsUri}" rel="stylesheet">
                <title>IsoCode</title>
                <script nonce="${nonce}">
                    window.iconUri = "${iconUri}";
                    window.__INITIAL_MODELS__ = ${modelsJson};
                </script>
            </head>
            <body style="background: var(--vscode-editor-background, #1e1e1e) !important; background-color: var(--vscode-editor-background, #1e1e1e) !important;">
                <div class="chat-container" style="background: var(--vscode-editor-background, #1e1e1e) !important;">
                    <div class="header-controls">
                         <div class="logo-area">
                            <img src="${iconUri}" alt="IsoCode" class="app-logo">
                            <span>IsoCode</span>
                         </div>
                         <div class="session-controls">
                             <button id="new-chat-btn" class="md-icon-button" title="New Chat">
                                <span class="material-symbols-outlined">add_comment</span>
                             </button>
                             <button id="history-btn" class="md-icon-button" title="History">
                                <span class="material-symbols-outlined">history</span>
                             </button>
                             <button id="close-window-btn" class="md-icon-button" title="Close">
                                <span class="material-symbols-outlined">close</span>
                             </button>
                         </div>
                    </div>

                    <div id="chat-history" style="background: var(--vscode-editor-background, #1e1e1e) !important; background-color: var(--vscode-editor-background, #1e1e1e) !important;"></div>
                    <div id="loading-indicator" class="loading-hidden">
                        <div class="thinking-bubble">
                            <div class="typing-indicator">
                                <span></span><span></span><span></span>
                            </div>
                            <span class="thinking-label" id="thinking-label">Thinking...</span>
                        </div>
                    </div>
                    
                    <div class="input-area">
                        <div id="context-chips"></div>
                        <div id="autocomplete-overlay" class="hidden"></div>

                        <div class="controls">
                            <div class="left-controls">
                                <div class="mode-switch" id="agent-mode-switch" role="tablist" aria-label="Assistant mode">
                                    <button class="mode-pill active" data-mode="chat" type="button" title="Direct Q&A with streaming. No tools, no file edits. Fast answers.">Chat</button>
                                    <button class="mode-pill" data-mode="agent" type="button" title="Multi-step agent with tools. Reads files, proposes diffs for review. You approve each change.">Agent</button>
                                    <button class="mode-pill" data-mode="agent_plus" type="button" title="Full autonomy. More steps, proactive exploration, aggressive tool use. For complex tasks.">Agent+</button>
                                </div>
                            </div>
                            <div class="right-controls">
                                <select id="model-select" class="mini-select">
                                    <option value="local">Local Model</option>
                                </select>
                                <button id="add-context-btn" class="md-icon-button" title="Add files, folder, or workspace to context">
                                    <span class="material-symbols-outlined">add_circle_outline</span>
                                </button>
                                <button id="settings-btn" class="md-icon-button" title="Settings">
                                    <span class="material-symbols-outlined">settings</span>
                                </button>
                            </div>
                        </div>

                         <div id="settings-panel" class="md-card-elevated">
                            <div class="settings-header">
                                <h3>Configuration</h3>
                                <button id="close-settings-btn" class="md-icon-button">
                                    <span class="material-symbols-outlined">close</span>
                                </button>
                            </div>
                            <div class="setting-group">
                                <h4>Permissions</h4>
                                <div class="setting-item">
                                    <label>Shell Permissions</label>
                                    <select id="perm-shell">
                                        <option value="ask">Ask Me</option>
                                        <option value="always">Always Allow</option>
                                        <option value="never">Block</option>
                                    </select>
                                </div>
                                <div class="setting-item">
                                    <label>File Edit Permissions</label>
                                    <select id="perm-edit">
                                        <option value="ask">Ask Me</option>
                                        <option value="always">Always Allow</option>
                                    </select>
                                </div>
                            </div>
                            <div class="setting-group">
                                <h4>Memory & History</h4>
                                <div class="setting-item">
                                    <label>Chat History Limit</label>
                                    <input type="number" id="history-limit" min="10" max="500" value="50">
                                </div>
                                <div class="setting-item">
                                    <label>Context Window (messages)</label>
                                    <input type="number" id="context-window" min="1" max="50" value="10">
                                </div>
                            </div>
                            <div class="setting-group">
                                <h4>MCP (Model Context Protocol)</h4>
                                <p style="font-size: 11px; opacity: 0.7; margin: 4px 0 8px 0;">External tool servers the agent can use. Paste valid JSON array below.</p>
                                <div class="setting-item checkbox-item">
                                    <label class="checkbox-label">
                                        <input type="checkbox" id="mcp-enabled">
                                        <span>Enable MCP Servers</span>
                                    </label>
                                </div>
                                <div class="setting-item">
                                    <label>MCP Server Configuration (JSON)</label>
                                    <textarea id="mcp-config" rows="6" style="font-family: monospace; font-size: 12px;" placeholder='[
  {
    "name": "filesystem",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "D:/projects"]
  }
]'></textarea>
                                    <p style="font-size: 10px; opacity: 0.5; margin-top: 4px;">Each server needs: name, command, args (array). Save to apply.</p>
                                </div>
                            </div>
                            <div class="setting-group">
                                <h4>API Key (Secure Storage)</h4>
                                <p style="font-size: 11px; opacity: 0.7; margin: 4px 0 8px 0;">
                                    Stored in VS Code SecretStorage (not in .env or workspace files).
                                </p>
                                <div class="setting-item">
                                    <label>Paid API Key (optional)</label>
                                    <input type="password" id="llm-api-key" placeholder="Paste key to update (leave blank to keep current)">
                                    <div id="api-key-status" style="font-size: 11px; opacity: 0.75; margin-top: 6px;">No API key stored</div>
                                    <button id="clear-api-key-btn" class="md-button-outlined" style="width: 100%; margin-top: 8px;">Clear Stored API Key</button>
                                </div>
                            </div>
                            <div class="setting-group">
                                <h4>Agent Configuration</h4>
                                <div class="setting-item">
                                    <label>System Prompt</label>
                                    <textarea id="sys-prompt" rows="3" placeholder="Custom instructions for the AI agent..."></textarea>
                                </div>
                            </div>
                            <button id="save-settings-btn" class="md-button-filled" style="width: 100%; margin-top: 16px;">Save Settings</button>
                        </div>
                        
                        <div class="input-wrapper">
                            <textarea id="prompt-input" placeholder="Ask IsoCode or type @ for context..."></textarea>
                            <span id="prompt-token-count" class="prompt-token-count" title="Estimated prompt tokens">0 tokens</span>
                            <button id="stop-btn" class="md-icon-button stop-btn-hidden" title="Stop">
                                <span class="material-symbols-outlined">stop_circle</span>
                            </button>
                            <button id="send-btn" class="md-icon-button">
                                <span class="material-symbols-outlined">send</span>
                            </button>
                        </div>
                    </div>
                </div>
                <script nonce="${nonce}" src="${artifactsUri}"></script>
                <script nonce="${nonce}" src="${diffViewerUri}"></script>
                <script nonce="${nonce}" src="${toolTimelineUri}"></script>
                <script nonce="${nonce}" src="${conversationManagerUri}"></script>
                <script nonce="${nonce}" src="${workflowCommandsUri}"></script>
                <script nonce="${nonce}" src="${codeActionsUri}"></script>
                <script nonce="${nonce}" src="${scriptUri}"></script>
            </body>
            </html>`;
    }
}
