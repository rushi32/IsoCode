// IsoCode main webview script
// Provides an IsoCode-style agent pane with:
// - Agent mode toggle (Chat / Agent / Agent+)
// - Dynamic model list from Ollama, LM Studio, or OpenAI
// - @-based context picker and chips
// - Settings panel integration
// - Health check and provider status
let pendingDiffs = [];

console.log('IsoCode webview JS loaded');

/** Normalize addResponse value: if it's JSON with type+content, return content only. */
function normalizeResponseValue(value) {
  if (value == null) return '';
  const s = typeof value === 'string' ? value : String(value);
  let t = s.trim();

  // Recover wrapped assistant payloads like:
  // <|channel|>final <|constrain|>json<|message|>{"type":"final","content":"..."}
  // and malformed fragments like:
  // <|channel|>final <|constrain|>type":"observation","content":"..."}
  const msgMatch = t.match(/<\|message\|>\s*([\s\S]+)$/);
  if (msgMatch) t = msgMatch[1].trim();
  // strip token wrappers first
  t = t.replace(/<\|[^|>]+?\|>/g, ' ').trim();
  if (!t.startsWith('{')) {
    const typeIdx = t.indexOf('"type"');
    if (typeIdx >= 0) {
      t = t.slice(typeIdx);
      t = `{${t}`;
      if (!t.endsWith('}')) t += '}';
    }
  }

  if (t.startsWith('{') && t.endsWith('}')) {
    try {
      const o = JSON.parse(t);
      if (o && (o.type === 'thought' || o.type === 'action' || o.type === 'observation')) {
        return '';
      }
      if (o && o.content != null) return String(o.content).trim();
    } catch (_) {}
  }
  return t;
}

/** Escape for HTML to prevent XSS. */
function escapeHtml(text) {
  if (text == null) return '';
  const s = String(text);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Render markdown-like text to safe HTML (IsoCode-style: code blocks, bold, inline code). */
function renderMarkdownToHtml(text) {
  if (text == null || text === '') return '';
  const parts = String(text).split('```');
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      let seg = escapeHtml(parts[i]);
      seg = seg.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      seg = seg.replace(/\*(.+?)\*/g, '<em>$1</em>');
      seg = seg.replace(/`([^`]+)`/g, '<code class="agent-inline-code">$1</code>');
      seg = seg.replace(/\n/g, '<br>');
      out += seg;
    } else {
      const block = parts[i];
      const firstNewline = block.indexOf('\n');
      const lang = firstNewline >= 0 ? block.slice(0, firstNewline).trim() : '';
      const code = firstNewline >= 0 ? block.slice(firstNewline + 1) : block;
      if (!String(code || '').trim()) continue;
      out += '<pre class="agent-code-block"><code class="agent-code language-' + escapeHtml(lang) + '">' + escapeHtml(code) + '</code></pre>';
    }
  }
  return out;
}

function renderUnifiedDiff(diff) {
  const pre = document.createElement('pre');
  pre.className = 'diff-preview';

  diff.split('\n').forEach(line => {
    const div = document.createElement('div');
    div.textContent = line;

    if (line.startsWith('+')) div.className = 'diff-add';
    else if (line.startsWith('-')) div.className = 'diff-remove';
    else if (line.startsWith('@@')) div.className = 'diff-hunk';
    else if (line.startsWith('diff') || line.startsWith('index')) div.className = 'diff-meta';

    pre.appendChild(div);
  });

  return pre;
}


(() => {
  const vscode = acquireVsCodeApi();

  /** @type {HTMLTextAreaElement | null} */
  const promptInput = document.getElementById('prompt-input');
  /** @type {HTMLButtonElement | null} */
  const sendBtn = document.getElementById('send-btn');
  /** @type {HTMLSpanElement | null} */
  const promptTokenCount = document.getElementById('prompt-token-count');
  const promptDiagnostics = document.createElement('div');
  promptDiagnostics.className = 'prompt-diagnostics';
  if (promptInput && promptInput.parentElement) {
    const inputWrapper = promptInput.parentElement;
    if (inputWrapper.parentElement) {
      inputWrapper.parentElement.insertBefore(promptDiagnostics, inputWrapper.nextSibling);
    } else {
      inputWrapper.appendChild(promptDiagnostics);
    }
  }
  let agentStateBadge = null;
  let heatSummaryBadge = null;
  /** @type {Record<string, unknown> | null} */
  let lastHeatSummary = null;
  /** @type {HTMLButtonElement | null} */
  const stopBtn = document.getElementById('stop-btn');
  /** @type {HTMLDivElement | null} */
  const chatHistory = document.getElementById('chat-history');
  /** @type {HTMLDivElement | null} */
  const loadingIndicator = document.getElementById('loading-indicator');
  agentStateBadge = document.createElement('div');
  agentStateBadge.className = 'agent-state-badge';
  agentStateBadge.textContent = 'State: idle';
  heatSummaryBadge = document.createElement('div');
  heatSummaryBadge.className = 'heat-summary-badge';
  heatSummaryBadge.hidden = true;
  if (loadingIndicator && loadingIndicator.parentElement) {
    loadingIndicator.parentElement.appendChild(agentStateBadge);
    loadingIndicator.parentElement.appendChild(heatSummaryBadge);
  }

  function renderHeatSummary(summary) {
    if (!heatSummaryBadge || !summary || typeof summary !== 'object') return;
    const proof = summary.proof === true;
    const hir = Number(summary.HIR ?? summary.hir ?? 0);
    const steps = Number(summary.steps ?? 0);
    const status = String(summary.status || '');
    const proofLabel = proof ? 'Proof ✓' : (status === 'completed' ? 'Proof pending' : 'Proof ✗');
    const hirLabel = hir === 0 ? 'HIR 0' : `HIR ${hir}`;
    heatSummaryBadge.hidden = false;
    heatSummaryBadge.className = `heat-summary-badge ${proof ? 'heat-summary-ok' : 'heat-summary-fail'}`;
    heatSummaryBadge.textContent = `${proofLabel} · ${hirLabel} · ${steps} steps · ${status || 'done'}`;
  }
  /** @type {HTMLDivElement | null} */
  const modeSwitch = document.getElementById('agent-mode-switch');
  /** @type {NodeListOf<HTMLButtonElement>} */
  const modePills = modeSwitch ? modeSwitch.querySelectorAll('.mode-pill') : [];
  /** @type {HTMLSelectElement | null} */
  const modelSelect = document.getElementById('model-select');
  /** @type {HTMLDivElement | null} */
  const autocompleteOverlay = document.getElementById('autocomplete-overlay');
  /** @type {HTMLDivElement | null} */
  const contextChipsEl = document.getElementById('context-chips');
  /** @type {HTMLDivElement | null} */
  const settingsBackdrop = document.createElement('div');
  settingsBackdrop.id = 'settings-backdrop';
  settingsBackdrop.className = 'settings-backdrop hidden';
  document.body.appendChild(settingsBackdrop);

  /** @type {HTMLButtonElement | null} */
  const addContextBtn = document.getElementById('add-context-btn');
  /** @type {HTMLButtonElement | null} */
  const settingsBtn = document.getElementById('settings-btn');
  /** @type {HTMLButtonElement | null} */
  const closeSettingsBtn = document.getElementById('close-settings-btn');
  /** @type {HTMLButtonElement | null} */
  const closeWindowBtn = document.getElementById('close-window-btn');
  /** @type {HTMLButtonElement | null} */
  const newChatBtn = document.getElementById('new-chat-btn');
  /** @type {HTMLButtonElement | null} */
  const historyBtn = document.getElementById('history-btn');

  // Populate model dropdown from LM Studio list injected by extension (no postMessage race)
  const initialModels = typeof window.__INITIAL_MODELS__ !== 'undefined' && Array.isArray(window.__INITIAL_MODELS__) ? window.__INITIAL_MODELS__ : [];
  if (modelSelect) {
    modelSelect.innerHTML = '';
    if (initialModels.length > 0) {
      initialModels.forEach((m) => {
        const opt = document.createElement('option');
        opt.value = m.id || m.name || m.model || String(m);
        opt.textContent = m.displayName || m.id || m.name || m.model || String(m);
        modelSelect.appendChild(opt);
      });
      modelSelect.value = initialModels[0].id || initialModels[0].name || String(initialModels[0]);
    } else {
      const def = document.createElement('option');
      def.value = 'local';
      def.textContent = 'Local Model';
      modelSelect.appendChild(def);
    }
  }

  // Settings controls
  /** @type {HTMLSelectElement | null} */
  const permShell = document.getElementById('perm-shell');
  /** @type {HTMLSelectElement | null} */
  const permEdit = document.getElementById('perm-edit');
  /** @type {HTMLTextAreaElement | null} */
  const mcpConfig = document.getElementById('mcp-config');
  /** @type {HTMLTextAreaElement | null} */
  const sysPrompt = document.getElementById('sys-prompt');
  /** @type {HTMLInputElement | null} */
  const historyLimit = document.getElementById('history-limit');
  /** @type {HTMLInputElement | null} */
  const contextWindow = document.getElementById('context-window');
  /** @type {HTMLInputElement | null} */
  const mcpEnabled = document.getElementById('mcp-enabled');
  /** @type {HTMLInputElement | null} */
  const llmApiKey = document.getElementById('llm-api-key');
  /** @type {HTMLButtonElement | null} */
  const clearApiKeyBtn = document.getElementById('clear-api-key-btn');
  /** @type {HTMLDivElement | null} */
  const apiKeyStatus = document.getElementById('api-key-status');
  /** @type {HTMLButtonElement | null} */
  const saveSettingsBtn = document.getElementById('save-settings-btn');
  /** @type {HTMLDivElement | null} */
  const settingsPanel = document.getElementById('settings-panel');

  const state = vscode.getState() || {};

  /** @type {{name:string; content:string; path:string}[]} */
  let contextBlobs = state.contextBlobs || [];

  // Last sent prompt state (must be declared before any function uses it)
  let lastUserMessage = '';
  let lastFullPrompt = '';
  let currentMode = 'chat'; // 'chat' | 'agent' | 'agent_plus'
  let lastAskOptions = { autoMode: false, agentPlus: false, model: undefined };
  let currentProvider = (state.currentProvider || '').toLowerCase();
  let prelimitSnapshot = state.prelimitSnapshot || '';

  /** First-run panel: dismissed permanently via "Don't show again". */
  let onboardingDismissed = state.onboardingDismissed === true;
  let onboardingAutoTestPending = false;
  let onboardingReadyDismissTimer = null;
  let recommendedPullModel = 'qwen2.5-coder:7b';
  /** From extension: embedded server vs external URL. */
  let useEmbeddedServerInfo = state.useEmbeddedServerInfo !== false;

  let lastAtQuery = '';
  let atSearchTimeout = null;
  let pendingPermissionEl = null;
  let autocompleteIndex = -1;
  let autocompleteItems = [];
  let stopRequestedLocal = false;

  // Optional helpers from other files
  const ArtifactManager = window.ArtifactManager;
  const ConversationManager = window.ConversationManager;
  const WorkflowCommands = window.WorkflowCommands;
  const CodeActions = window.CodeActions;

  function safeCreate(name, factory) {
    try {
      return factory();
    } catch (e) {
      console.error('[IsoCode] Failed to init ' + name + ':', e);
      return null;
    }
  }

  const artifactManager = ArtifactManager
    ? safeCreate('ArtifactManager', () => new ArtifactManager())
    : null;
  const conversationManager = ConversationManager
    ? safeCreate('ConversationManager', () => new ConversationManager(vscode))
    : null;
  const workflowCommands = WorkflowCommands
    ? safeCreate('WorkflowCommands', () => new WorkflowCommands())
    : null;
  const codeActions = CodeActions
    ? safeCreate('CodeActions', () => new CodeActions(vscode))
    : null;

  const thinkingLabel = document.getElementById('thinking-label');

  function setLoading(isLoading, label) {
    if (!loadingIndicator) return;
    loadingIndicator.classList.toggle('loading-hidden', !isLoading);
    if (thinkingLabel && label) {
      thinkingLabel.textContent = label;
    } else if (thinkingLabel && isLoading) {
      thinkingLabel.textContent = 'Thinking...';
    }
    if (stopBtn) stopBtn.classList.toggle('stop-btn-hidden', !isLoading);
    if (sendBtn) sendBtn.classList.toggle('send-btn-hidden', isLoading);
    // Auto-scroll so the indicator is visible
    if (isLoading) scrollChatToBottom();
  }

  function estimatePromptTokens(text, modelId) {
    const s = String(text || '');
    if (!s.trim()) return { tokens: 0, mode: 'fallback' };
    const model = String(modelId || '').toLowerCase();
    let charsPerToken = 3.5;
    if (/gpt|o1|o3|o4|claude/.test(model)) charsPerToken = 3.8;
    else if (/qwen|llama|mistral|deepseek|gemma|phi|glm/.test(model)) charsPerToken = 3.2;
    const fallback = Math.max(1, Math.ceil(s.length / charsPerToken));
    const exactLike = s.split(/\s+|(?=[{}()[\],.:;])/).filter(Boolean).length;
    if (s.length <= 220) {
      return { tokens: Math.max(1, exactLike), mode: 'exact' };
    }
    return { tokens: fallback, mode: 'fallback' };
  }

  function getPromptDiagnostics(text) {
    const t = String(text || '').trim();
    if (!t) return '';
    if (t.length < 12) return 'Prompt is very short; add goal/context for better results.';
    if (/(fix|update|change|refactor|optimize)/i.test(t) && !(/[\\/].+\.\w+|`[^`]+`|\.js|\.ts|\.py|\.css|\.html/i.test(t))) {
      return 'Include file path(s) or code context to reduce retries.';
    }
    if (/test|verify/i.test(t) && !/npm test|pytest|jest|vitest|cargo test/i.test(t)) {
      return 'Consider adding an explicit test command for verification.';
    }
    return '';
  }

  function updatePromptTokenCount() {
    if (!promptTokenCount || !promptInput) return;
    const currentModel = modelSelect ? modelSelect.value : '';
    const est = estimatePromptTokens(promptInput.value || '', currentModel);
    const n = est.tokens || 0;
    const responseBudget = Math.max(64, Math.min(2048, Math.floor(n * 1.4)));
    promptTokenCount.textContent = `${n} tokens (${est.mode === 'exact' ? 'exact' : 'fallback'}) • resp~${responseBudget}`;
    promptTokenCount.style.opacity = n > 0 ? '0.85' : '0.55';
    if (promptDiagnostics) {
      const diag = getPromptDiagnostics(promptInput.value || '');
      promptDiagnostics.textContent = diag || '';
      promptDiagnostics.style.display = diag ? 'block' : 'none';
    }
  }

  function persistState() {
    vscode.setState({
      contextBlobs,
      selectedModel: modelSelect ? modelSelect.value : undefined,
      assistantMode: currentMode,
      currentProvider,
      prelimitSnapshot,
      onboardingDismissed,
      useEmbeddedServerInfo,
    });
  }

  /** @type {HTMLDivElement | null} */
  let onboardingWelcomeEl = null;

  function openExternalUrl(url) {
    const u = String(url || '').trim();
    if (/^https?:\/\//i.test(u)) {
      vscode.postMessage({ type: 'open-external', url: u });
    }
  }

  function removeOnboardingWelcome() {
    if (onboardingWelcomeEl && onboardingWelcomeEl.parentNode) {
      onboardingWelcomeEl.parentNode.removeChild(onboardingWelcomeEl);
    }
    onboardingWelcomeEl = null;
  }

  function showSemanticStatusWarning(status) {
    if (!status || status.enabled !== false) return;
    const reason = String(status.reason || status.fetchError || 'Semantic search unavailable');
    const abi = status.abiMismatch === true;
    const hint = abi
      ? 'Run <code>npm rebuild better-sqlite3</code> in the IsoCode server directory for your Node.js version.'
      : 'Keyword search still works; install or rebuild <code>better-sqlite3</code> to enable semantic codebase search.';
    const html =
      '<strong>Semantic search disabled.</strong> ' +
      escapeHtml(reason) +
      '<br><span class="onboarding-sub">' +
      hint +
      '</span>';

    if (onboardingWelcomeEl && !onboardingDismissed) {
      let banner = onboardingWelcomeEl.querySelector('#onboarding-semantic-warn');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'onboarding-semantic-warn';
        banner.className = 'onboarding-status onboarding-status-warn';
        banner.setAttribute('role', 'status');
        const card = onboardingWelcomeEl.querySelector('.onboarding-card');
        const statusEl = onboardingWelcomeEl.querySelector('#onboarding-status');
        if (card && statusEl) {
          statusEl.insertAdjacentElement('afterend', banner);
        } else if (card) {
          card.insertBefore(banner, card.firstChild);
        }
      }
      banner.innerHTML = html;
      return;
    }

    if (!chatHistory) return;
    if (document.getElementById('iso-semantic-warn-banner')) return;
    const div = document.createElement('div');
    div.id = 'iso-semantic-warn-banner';
    div.className = 'message system-message semantic-warn-banner';
    div.innerHTML =
      '<div class="message-content onboarding-status-warn" style="font-size: 0.85rem;">' +
      html +
      '</div>';
    chatHistory.insertBefore(div, chatHistory.firstChild);
  }

  function ensureOnboardingVisible() {
    if (!chatHistory) return;
    if (onboardingDismissed) {
      onboardingDismissed = false;
      persistState();
    }
    if (!onboardingWelcomeEl) {
      renderOnboardingWelcome();
    }
  }

  function renderOnboardingWelcome() {
    if (!chatHistory || onboardingDismissed) return;
    removeOnboardingWelcome();
    const wrap = document.createElement('div');
    wrap.id = 'iso-onboarding-welcome';
    wrap.className = 'onboarding-welcome';
    wrap.innerHTML =
      '<div class="onboarding-card">' +
      '<h2 class="onboarding-title">Welcome to IsoCode</h2>' +
      '<p class="onboarding-lead" id="onboarding-lead"></p>' +
      '<div id="onboarding-status" class="onboarding-status onboarding-status-pending" role="status">Checking connection…</div>' +
      '<div id="onboarding-readiness" class="onboarding-readiness"></div>' +
      '<div id="onboarding-ollama-cli" class="onboarding-meta" role="status"></div>' +
      '<div id="onboarding-install-guide" class="onboarding-install-guide hidden"></div>' +
      '<div id="onboarding-models-hint" class="onboarding-models-hint"></div>' +
      '<ol class="onboarding-steps">' +
      '<li id="onboarding-step-1"><strong>Install Ollama 0.33+</strong> — <span class="onboarding-link-wrap"></span>' +
      '<span class="onboarding-sub">Download and run the installer. Restart VS Code if PATH was updated.</span></li>' +
      '<li id="onboarding-step-2"><strong>Pull a coding model</strong> — click <em>Get started model</em> below (<code>qwen2.5-coder:7b</code>, ~5 GB).</li>' +
      '<li id="onboarding-step-3"><strong>Test &amp; chat</strong> — Agent mode runs automatically with Anvil Heat (Proof + HIR badge). No npm start, no config file.</li>' +
      '</ol>' +
      '<details class="onboarding-advanced"><summary>Advanced: LM Studio or remote API</summary>' +
      '<p class="onboarding-sub">Set provider and API base in settings (gear). MCP and semantic search are optional.</p></details>' +
      '<p class="onboarding-caption" id="onboarding-caption"></p>' +
      '<div class="onboarding-actions">' +
      '<button type="button" id="onboarding-pull-btn" class="md-button-filled">Get started model</button>' +
      '<button type="button" id="onboarding-test-btn" class="md-button-outlined">Test connection</button>' +
      '<button type="button" id="onboarding-settings-btn" class="md-button-outlined">Open settings</button>' +
      '<button type="button" id="onboarding-dismiss-btn" class="md-button-outlined">Don’t show again</button>' +
      '</div>' +
      '</div>';

    const lead = wrap.querySelector('#onboarding-lead');
    if (lead) {
      lead.textContent = useEmbeddedServerInfo
        ? 'Server and Anvil kernel are bundled — no npm start or config files. Install Ollama, pull one model, and chat in Agent mode.'
        : 'Using an external server (isocode.serverUrl). Configure LLM provider in settings.';
    }

    const w1 = wrap.querySelector('.onboarding-link-wrap');
    if (w1) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'onboarding-link-btn';
      b.textContent = 'Download Ollama';
      b.onclick = () => openExternalUrl('https://ollama.com/download');
      w1.appendChild(b);
    }
    const w2 = wrap.querySelector('.onboarding-link-wrap2');
    if (w2) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'onboarding-link-btn';
      b.textContent = 'ollama.com/library';
      b.onclick = () => openExternalUrl('https://ollama.com/library');
      w2.appendChild(b);
    }
    const w3 = wrap.querySelector('.onboarding-link-wrap3');
    if (w3) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'onboarding-link-btn';
      b.textContent = 'lmstudio.ai';
      b.onclick = () => openExternalUrl('https://lmstudio.ai/');
      w3.appendChild(b);
    }

    const pullBtn = wrap.querySelector('#onboarding-pull-btn');
    if (pullBtn) {
      pullBtn.onclick = () => {
        pullBtn.disabled = true;
        vscode.postMessage({ type: 'ollama-pull', model: recommendedPullModel });
        setTimeout(function () {
          pullBtn.disabled = false;
        }, 2000);
      };
    }
    const testBtn = wrap.querySelector('#onboarding-test-btn');
    if (testBtn) {
      testBtn.onclick = () => {
        const st = wrap.querySelector('#onboarding-status');
        if (st) {
          st.className = 'onboarding-status onboarding-status-pending';
          st.textContent = 'Testing connection…';
        }
        testBtn.disabled = true;
        vscode.postMessage({ type: 'test-connection' });
        setTimeout(() => {
          testBtn.disabled = false;
        }, 3000);
      };
    }
    const settingsBtn = wrap.querySelector('#onboarding-settings-btn');
    if (settingsBtn) {
      settingsBtn.onclick = () => openSettings();
    }
    const dismissBtn = wrap.querySelector('#onboarding-dismiss-btn');
    if (dismissBtn) {
      dismissBtn.onclick = () => {
        onboardingDismissed = true;
        persistState();
        vscode.postMessage({ type: 'onboarding-dismissed' });
        removeOnboardingWelcome();
      };
    }

    chatHistory.insertBefore(wrap, chatHistory.firstChild);
    onboardingWelcomeEl = wrap;
  }

  function dismissOnboardingWhenReady(reason) {
    if (onboardingDismissed || !onboardingWelcomeEl) return;
    if (onboardingReadyDismissTimer) clearTimeout(onboardingReadyDismissTimer);
    const st = onboardingWelcomeEl.querySelector('#onboarding-status');
    if (st) {
      st.className = 'onboarding-status onboarding-status-ok';
      st.textContent = reason || 'Ready to chat in Agent mode.';
    }
    onboardingReadyDismissTimer = setTimeout(function () {
      onboardingDismissed = true;
      persistState();
      vscode.postMessage({ type: 'onboarding-dismissed' });
      removeOnboardingWelcome();
      onboardingReadyDismissTimer = null;
    }, 3500);
  }

  function scheduleOnboardingAutoTest() {
    if (onboardingDismissed || onboardingAutoTestPending) return;
    onboardingAutoTestPending = true;
    setTimeout(function () {
      vscode.postMessage({ type: 'test-connection' });
      onboardingAutoTestPending = false;
    }, 400);
  }

  function renderOnboardingReadiness(data) {
    if (!onboardingWelcomeEl || onboardingDismissed) return;
    const el = onboardingWelcomeEl.querySelector('#onboarding-readiness');
    if (!el) return;
    const r = data.readiness || {};
    const step = Number(r.step || 1);
    for (let i = 1; i <= 3; i++) {
      const li = onboardingWelcomeEl.querySelector('#onboarding-step-' + i);
      if (!li) continue;
      li.classList.remove('onboarding-step-done', 'onboarding-step-active');
      if (i < step) li.classList.add('onboarding-step-done');
      else if (i === step) li.classList.add('onboarding-step-active');
    }
    const ver = data.ollamaVersionOk;
    let extra = '';
    if (ver && ver.ok === false && ver.reason === 'too_old') {
      extra =
        ' <span class="onboarding-warn">Ollama ' +
        escapeHtml(String(data.ollamaCli?.version || '')) +
        ' is too old — upgrade to ' +
        escapeHtml(ver.minVersion || '0.33.0') +
        '+ for Agent mode.</span>';
    }
    el.innerHTML =
      '<span class="onboarding-readiness-label">Setup step ' +
      step +
      '/3</span> — ' +
      escapeHtml(r.message || '') +
      extra;
    if (r.ready === true) {
      scheduleOnboardingAutoTest();
    }
  }

  function applyOnboardingStatusPayload(data) {
    if (!onboardingWelcomeEl || onboardingDismissed || !data) return;
    if (data.fetchError) {
      const cliEl = onboardingWelcomeEl.querySelector('#onboarding-ollama-cli');
      if (cliEl) {
        cliEl.textContent = 'Could not load onboarding status: ' + String(data.fetchError);
      }
      return;
    }
    const prov = String(data.provider || '').toLowerCase();
    const isOllamaProvider = prov === 'ollama';
    const cli = data.ollamaCli || {};
    const cliEl = onboardingWelcomeEl.querySelector('#onboarding-ollama-cli');
    if (cliEl) {
      if (!isOllamaProvider) {
        cliEl.textContent =
          'Provider: ' +
          (data.provider || 'unknown') +
          '. Ollama CLI detection applies when the server is set to the Ollama provider.';
      } else if (cli.installed === true) {
        cliEl.textContent = 'Ollama CLI: ' + (cli.version || 'detected');
      } else {
        cliEl.textContent =
          'Ollama CLI: not found on PATH. Install Ollama below, then restart VS Code if the installer added PATH changes.';
      }
    }
    const guideEl = onboardingWelcomeEl.querySelector('#onboarding-install-guide');
    if (guideEl && data.installGuide && data.installGuide.steps) {
      if (!isOllamaProvider || cli.installed === true) {
        guideEl.classList.add('hidden');
        guideEl.innerHTML = '';
      } else {
        guideEl.classList.remove('hidden');
        const title = escapeHtml(data.installGuide.title || 'Install Ollama');
        const steps = (data.installGuide.steps || [])
          .map(function (s) {
            return '<li>' + escapeHtml(String(s)) + '</li>';
          })
          .join('');
        guideEl.innerHTML =
          '<p class="onboarding-install-title"><strong>' + title + '</strong></p><ol class="onboarding-install-steps">' + steps + '</ol>';
      }
    }
    const modelsHint = onboardingWelcomeEl.querySelector('#onboarding-models-hint');
    const pullBtn = onboardingWelcomeEl.querySelector('#onboarding-pull-btn');
    const rec = data.recommendedModel || data.suggestedModel || 'qwen2.5-coder:7b';
    recommendedPullModel = rec;
    renderOnboardingReadiness(data);
    if (pullBtn) {
      if (!isOllamaProvider) {
        pullBtn.style.display = 'none';
      } else {
        pullBtn.style.display = '';
        pullBtn.onclick = function () {
          pullBtn.disabled = true;
          vscode.postMessage({ type: 'ollama-pull', model: rec });
          setTimeout(function () {
            pullBtn.disabled = false;
          }, 2000);
        };
      }
    }
    if (modelsHint) {
      const models = Array.isArray(data.models) ? data.models : [];
      if (!isOllamaProvider) {
        modelsHint.innerHTML =
          '<span class="onboarding-models-ok">Using <strong>' +
          escapeHtml(data.provider || 'LLM') +
          '</strong>. Ensure the configured API base is reachable (see Test connection).</span>';
      } else if (models.length === 0) {
        modelsHint.innerHTML =
          '<span class="onboarding-models-empty">No models detected yet. After Ollama is running, use <strong>Pull recommended model</strong> to download <code>' +
          escapeHtml(rec) +
          '</code>, or run <code>ollama pull ' +
          escapeHtml(rec) +
          '</code> in a terminal.</span>';
      } else {
        const names = models
          .slice(0, 8)
          .map(function (m) {
            return escapeHtml(m.id || m.name || m.displayName || '');
          })
          .filter(Boolean);
        const more = models.length > 8 ? ' +' + (models.length - 8) + ' more' : '';
        modelsHint.innerHTML =
          '<span class="onboarding-models-ok">Detected <strong>' +
          models.length +
          '</strong> local model(s): ' +
          names.join(', ') +
          more +
          '</span>';
        if (pullBtn) pullBtn.style.display = 'none';
      }
    }
    const cap = onboardingWelcomeEl.querySelector('#onboarding-caption');
    if (cap && data.setupHints && data.setupHints.caption) {
      cap.textContent = data.setupHints.caption;
    }
  }

  function updateOnboardingFromHealth(h) {
    if (!onboardingWelcomeEl || onboardingDismissed) return;
    const st = onboardingWelcomeEl.querySelector('#onboarding-status');
    const cap = onboardingWelcomeEl.querySelector('#onboarding-caption');
    const hints = h && h.setupHints ? h.setupHints : {};
    if (cap && hints.caption) {
      cap.textContent = hints.caption;
    }
    if (!st) return;
    if (h && h.ok) {
      st.className = 'onboarding-status onboarding-status-ok';
      st.textContent = 'Connected to LLM backend (' + (h.provider || 'ok') + ').';
    } else {
      st.className = 'onboarding-status onboarding-status-err';
      const err = (h && h.error) ? String(h.error) : 'Not reachable';
      st.textContent = 'LLM backend: ' + err + ' — follow the steps above, then use Test connection.';
    }
  }

  function updateConnectionTestResult(payload) {
    if (!onboardingWelcomeEl || onboardingDismissed) return;
    const st = onboardingWelcomeEl.querySelector('#onboarding-status');
    const testBtn = onboardingWelcomeEl.querySelector('#onboarding-test-btn');
    if (testBtn) testBtn.disabled = false;
    if (!st) return;
    if (!payload || !payload.ok) {
      st.className = 'onboarding-status onboarding-status-err';
      st.textContent = 'Test failed: ' + (payload && payload.error ? String(payload.error) : 'unknown error');
      return;
    }
    const health = payload.health || {};
    const models = payload.models || {};
    const n = Array.isArray(models.models) ? models.models.length : 0;
    const sample = payload.sampleTest || null;
    if (payload.onboarding) {
      applyOnboardingStatusPayload(payload.onboarding);
    }
    let msg = '';
    if (health.ok) {
      st.className = 'onboarding-status onboarding-status-ok';
      msg =
        'Test OK — provider ' +
        (health.provider || '?') +
        ', ' +
        n +
        ' model(s) listed.';
      if (sample && sample.ok === true && sample.reply) {
        msg += ' Sample prompt reply: "' + String(sample.reply).slice(0, 120) + (String(sample.reply).length > 120 ? '…' : '') + '"';
      } else if (sample && sample.ok === false) {
        msg += ' Sample prompt failed: ' + (sample.error || 'unknown');
      } else if (n === 0) {
        msg += ' Pull a model to start chatting.';
      } else {
        msg += ' You can start chatting.';
      }
      st.textContent = msg;
      if (sample && sample.ok === true && payload.onboarding?.readiness?.ready === true) {
        dismissOnboardingWhenReady('All set — Agent mode ready (Proof + HIR). Starting chat…');
      }
    } else {
      st.className = 'onboarding-status onboarding-status-err';
      st.textContent =
        'Agent server responded but LLM check failed: ' +
        (health.error || 'unknown') +
        (n ? ' (' + n + ' models listed anyway)' : '');
    }
  }

  function buildPrelimitSnapshot() {
    const conv = conversationManager ? conversationManager.getCurrentConversation?.() : null;
    const messages = Array.isArray(conv?.messages) ? conv.messages : [];
    const recent = messages.slice(-40).map((m) => {
      const sender = m.sender === 'user' ? 'User' : 'Assistant';
      const text = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 500);
      return `${sender}: ${text}`;
    }).join('\n');
    const ctxFiles = (contextBlobs || []).map((b) => b.path || b.name).slice(0, 30).join('\n');
    return (
      'AUTO-SAVED PRE-LIMIT SNAPSHOT\n' +
      'Use this as prior context when switching to local model.\n\n' +
      'RECENT CONVERSATION:\n' + (recent || '(none)') + '\n\n' +
      'CONTEXT FILES:\n' + (ctxFiles || '(none)')
    );
  }

  function maybeAutoSnapshotBeforeLimit(nextPrompt) {
    const provider = String(currentProvider || '').toLowerCase();
    if (!(provider.includes('openai') || provider.includes('api'))) return;
    const conv = conversationManager ? conversationManager.getCurrentConversation?.() : null;
    const messages = Array.isArray(conv?.messages) ? conv.messages : [];
    const msgCount = messages.length;
    const recentChars = messages.slice(-25).reduce((n, m) => n + String(m.content || '').length, 0);
    const incomingChars = String(nextPrompt || '').length;
    const thresholdReached = msgCount >= 24 || (recentChars + incomingChars) >= 24000;
    if (!thresholdReached) return;
    prelimitSnapshot = buildPrelimitSnapshot();
    persistState();
    vscode.postMessage({
      type: 'prelimit-snapshot',
      sessionId: getSessionId(),
      model: modelSelect ? modelSelect.value : undefined,
      snapshotText: prelimitSnapshot,
      reason: `provider=${provider}, messages=${msgCount}, chars=${recentChars + incomingChars}`
    });
  }

  function setAssistantMode(mode) {
    if (!mode || !['chat', 'agent', 'agent_plus'].includes(mode)) return;
    currentMode = mode;
    if (modePills && modePills.length) {
      modePills.forEach((btn) => {
        const isActive = btn.dataset.mode === currentMode;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
    }
    persistState();
  }

  function getModeFlags(promptText = '') {
    const text = String(promptText || '').trim().toLowerCase();
    const realtimeFactQuery =
      /\b(latest|current|today|newest|up[-\s]?to[-\s]?date|release|version|pricing|news)\b/.test(text) &&
      /\b(openai|anthropic|google|gemini|claude|gpt|model|api|sdk)\b/.test(text);
    const explicitWebToolIntent =
      /\b(web\s*search|search\s+web|browse|look\s+up|check\s+online|chromedevtools|chrome\s*devtools|mcp)\b/.test(text);
    if (currentMode === 'chat') {
      // Chat stays single-response by default. Enable tool/MCP run only when explicit.
      const explicitToolMode = /^\/(tool|tools|mcp|agentic)\b/.test(text);
      return { autoMode: explicitToolMode || realtimeFactQuery || explicitWebToolIntent, agentPlus: false };
    }
    const autoMode = currentMode === 'agent' || currentMode === 'agent_plus';
    const agentPlus = currentMode === 'agent_plus';
    return { autoMode, agentPlus };
  }

  const CONTEXT_CHIPS_COLLAPSE_THRESHOLD = 2; // Always consolidate when 2+ files

  function clearAllContext() {
    contextBlobs = [];
    renderContextChips();
    persistState();
  }

  function makeClearAllButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'context-clear-all';
    btn.textContent = 'Clear all';
    btn.title = 'Remove all files from context';
    btn.onclick = (e) => { e.stopPropagation(); clearAllContext(); };
    return btn;
  }

  function renderContextChips() {
    if (!contextChipsEl) return;
    contextChipsEl.innerHTML = '';
    const n = contextBlobs.length;
    if (n === 0) return;

    function makeChip(blob, index) {
      const chip = document.createElement('div');
      chip.className = 'md-chip';
      const label = document.createElement('span');
      label.textContent = blob.name || blob.path;
      const remove = document.createElement('span');
      remove.className = 'md-chip-remove';
      remove.textContent = '×';
      remove.title = 'Remove from context';
      remove.onclick = () => {
        contextBlobs.splice(index, 1);
        renderContextChips();
        persistState();
      };
      chip.appendChild(label);
      chip.appendChild(remove);
      return chip;
    }

    if (n < CONTEXT_CHIPS_COLLAPSE_THRESHOLD) {
      // 1 file: single chip + Clear all
      const wrap = document.createElement('div');
      wrap.className = 'context-chips-inline';
      contextBlobs.forEach((blob, index) => wrap.appendChild(makeChip(blob, index)));
      wrap.appendChild(makeClearAllButton());
      contextChipsEl.appendChild(wrap);
      return;
    }

    // 2+ files: collapsible group (always consolidated) + Clear all in toggle row
    const group = document.createElement('div');
    group.className = 'agent-steps-group context-chips-group';

    const toggle = document.createElement('div');
    toggle.className = 'agent-steps-toggle context-chips-toggle';
    const left = document.createElement('span');
    left.className = 'context-chips-toggle-left';
    const arrow = document.createElement('span');
    arrow.className = 'toggle-arrow';
    arrow.textContent = '▶';
    const label = document.createElement('span');
    label.textContent = `${n} files in context — click to expand`;
    left.appendChild(arrow);
    left.appendChild(label);
    left.onclick = () => {
      const isExpanded = body.classList.contains('expanded');
      body.classList.toggle('expanded', !isExpanded);
      arrow.classList.toggle('expanded', !isExpanded);
      arrow.textContent = isExpanded ? '▶' : '▼';
      label.textContent = isExpanded ? `${n} files in context — click to expand` : `${n} files in context — click to collapse`;
    };
    toggle.appendChild(left);
    toggle.appendChild(makeClearAllButton());

    const body = document.createElement('div');
    body.className = 'agent-steps-body context-chips-body';
    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'context-chips-wrap';
    contextBlobs.forEach((blob, index) => chipsWrap.appendChild(makeChip(blob, index)));
    body.appendChild(chipsWrap);

    group.appendChild(toggle);
    group.appendChild(body);
    contextChipsEl.appendChild(group);
  }

  function scrollChatToBottom() {
    if (!chatHistory) return;
    chatHistory.scrollTop = chatHistory.scrollHeight;
  }

  function createMessageRow(sender, content) {
    if (!chatHistory) return;

    const row = document.createElement('div');
    row.className = `message-row ${sender === 'user' ? 'user' : 'agent'}`;

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    const img = document.createElement('img');
    if (sender === 'user') {
      img.alt = 'You';
      img.src = window.iconUri || '';
    } else {
      img.alt = 'IsoCode';
      img.src = window.iconUri || '';
    }
    avatar.appendChild(img);

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble md-card agent-message-content';
    if (sender === 'user') {
      bubble.innerText = content;
    } else {
      const normalized = normalizeResponseValue(content);
      bubble.innerHTML = renderMarkdownToHtml(normalized);
    }

    row.appendChild(avatar);
    row.appendChild(bubble);
    chatHistory.appendChild(row);
    if (sender === 'assistant') {
      lastAssistantRow = row;
      lastAssistantBubble = bubble;
    }
    scrollChatToBottom();

    return { row, bubble };
  }

  function switchVersion(bubble, version) {
    const panels = bubble.querySelectorAll('.version-panel');
    const tabs = bubble.querySelectorAll('.version-tab');
    panels.forEach((p) => p.classList.toggle('version-active', p.dataset.version === version));
    tabs.forEach((t) => t.classList.toggle('active', t.dataset.v === version));
  }

  function addVersionToLastAssistant(newContentHtml) {
    if (!lastAssistantRow || !lastAssistantBubble) return;
    const bubble = lastAssistantBubble;
    if (bubble.querySelector('.version-tabs')) {
      const panel2 = bubble.querySelector('.version-panel[data-version="2"]');
      if (panel2) {
        panel2.innerHTML = newContentHtml;
        switchVersion(bubble, '2');
      }
      return;
    }
    const currentContent = bubble.innerHTML;
    bubble.innerHTML = '';
    const tabs = document.createElement('div');
    tabs.className = 'version-tabs';
    const btn1 = document.createElement('button');
    btn1.className = 'version-tab active';
    btn1.dataset.v = '1';
    btn1.textContent = 'v1';
    const btn2 = document.createElement('button');
    btn2.className = 'version-tab';
    btn2.dataset.v = '2';
    btn2.textContent = 'v2';
    btn1.onclick = () => switchVersion(bubble, '1');
    btn2.onclick = () => switchVersion(bubble, '2');
    tabs.appendChild(btn1);
    tabs.appendChild(btn2);
    const panel1 = document.createElement('div');
    panel1.className = 'version-panel version-active';
    panel1.dataset.version = '1';
    panel1.innerHTML = currentContent;
    const panel2 = document.createElement('div');
    panel2.className = 'version-panel';
    panel2.dataset.version = '2';
    panel2.innerHTML = newContentHtml;
    bubble.appendChild(tabs);
    bubble.appendChild(panel1);
    bubble.appendChild(panel2);
    switchVersion(bubble, '2');
  }

  function prepareLastAssistantForStreamingV2() {
    if (!lastAssistantRow || !lastAssistantBubble) return null;
    const bubble = lastAssistantBubble;
    if (bubble.querySelector('.version-tabs')) {
      const panel2 = bubble.querySelector('.version-panel[data-version="2"]');
      if (panel2) {
        panel2.innerHTML = '';
        switchVersion(bubble, '2');
        return panel2;
      }
      return null;
    }
    const currentContent = bubble.innerHTML;
    bubble.innerHTML = '';
    const tabs = document.createElement('div');
    tabs.className = 'version-tabs';
    const btn1 = document.createElement('button');
    btn1.className = 'version-tab active';
    btn1.dataset.v = '1';
    btn1.textContent = 'v1';
    const btn2 = document.createElement('button');
    btn2.className = 'version-tab';
    btn2.dataset.v = '2';
    btn2.textContent = 'v2';
    btn1.onclick = () => switchVersion(bubble, '1');
    btn2.onclick = () => switchVersion(bubble, '2');
    tabs.appendChild(btn1);
    tabs.appendChild(btn2);
    const panel1 = document.createElement('div');
    panel1.className = 'version-panel version-active';
    panel1.dataset.version = '1';
    panel1.innerHTML = currentContent;
    const panel2 = document.createElement('div');
    panel2.className = 'version-panel';
    panel2.dataset.version = '2';
    bubble.appendChild(tabs);
    bubble.appendChild(panel1);
    bubble.appendChild(panel2);
    switchVersion(bubble, '2');
    return panel2;
  }

  // Track current collapsible steps group
  let currentStepsGroup = null;
  let currentStepsBody = null;
  let currentStepsCount = 0;
  let currentStepsLabel = null;
  let lastThoughtKey = ''; // avoid repeating the same thought/plan step in UI

  // Retry versioning (ChatGPT-style: show 2nd version on same message)
  let isRetryResponse = false;
  let lastAssistantRow = null;
  let lastAssistantBubble = null;

  function getOrCreateStepsGroup() {
    if (currentStepsGroup && chatHistory && chatHistory.contains(currentStepsGroup)) {
      return currentStepsBody;
    }
    // Create a new collapsible group
    const group = document.createElement('div');
    group.className = 'agent-steps-group';

    const toggle = document.createElement('div');
    toggle.className = 'agent-steps-toggle';
    const arrow = document.createElement('span');
    arrow.className = 'toggle-arrow';
    arrow.textContent = '▶';
    const label = document.createElement('span');
    label.textContent = 'Working...';
    toggle.appendChild(arrow);
    toggle.appendChild(label);

    const body = document.createElement('div');
    body.className = 'agent-steps-body'; // starts collapsed (no 'expanded' class)

    toggle.onclick = () => {
      const isExpanded = body.classList.contains('expanded');
      body.classList.toggle('expanded', !isExpanded);
      arrow.classList.toggle('expanded', !isExpanded);
      arrow.textContent = isExpanded ? '▶' : '▼';
    };

    group.appendChild(toggle);
    group.appendChild(body);
    if (chatHistory) chatHistory.appendChild(group);

    currentStepsGroup = group;
    currentStepsBody = body;
    currentStepsCount = 0;
    currentStepsLabel = label;
    return body;
  }

  function updateStepsLabel() {
    if (currentStepsLabel) {
      currentStepsLabel.textContent = `${currentStepsCount} step${currentStepsCount !== 1 ? 's' : ''} completed`;
    }
  }

  function closeStepsGroup() {
    if (currentStepsLabel && currentStepsCount > 0) {
      currentStepsLabel.textContent = `${currentStepsCount} step${currentStepsCount !== 1 ? 's' : ''} — click to expand`;
    }
    currentStepsGroup = null;
    currentStepsBody = null;
    currentStepsCount = 0;
    currentStepsLabel = null;
    lastThoughtKey = '';
  }

  /**
   * Detect code blocks in a chat response that might be file content,
   * and add "Apply to <filename>" buttons.
   */
  function addCodeApplyButtons(bubble, text) {
    if (!text || !contextBlobs || contextBlobs.length === 0) return;
    const codeBlocks = bubble.querySelectorAll('pre.agent-code-block');
    if (codeBlocks.length === 0) return;

    // If we have a context file, offer to apply each code block to it
    const ctxFile = contextBlobs[0];
    if (!ctxFile || !ctxFile.path) return;
    const fileName = ctxFile.name || ctxFile.path.split(/[\\/]/).pop() || 'file';

    codeBlocks.forEach((pre) => {
      const code = pre.querySelector('code');
      if (!code) return;
      const codeText = code.textContent || '';
      if (codeText.trim().length < 10) return;

      const btn = document.createElement('button');
      btn.className = 'code-apply-btn';
      btn.textContent = `Apply to ${fileName}`;
      btn.onclick = () => {
        vscode.postMessage({
          type: 'chat-apply-code',
          filePath: ctxFile.path,
          code: codeText
        });
        btn.textContent = 'Applied ✓';
        btn.disabled = true;
        btn.style.opacity = '0.5';
      };
      pre.parentElement.insertBefore(btn, pre.nextSibling);
    });
  }

  function renderAgentMessage(content) {
    if (typeof content === 'object' && content.type === 'diff_request') {
      renderDiffApproval(content);
      return;
    }
    const displayText = typeof content === 'string' ? normalizeResponseValue(content) : (content && content.content != null ? String(content.content) : '');
    if (!displayText || !displayText.trim()) return;

    // Close any open steps group when we get a real message
    closeStepsGroup();

    if (isRetryResponse && lastAssistantRow && lastAssistantBubble) {
      addVersionToLastAssistant(renderMarkdownToHtml(displayText));
      isRetryResponse = false;
      const bubble = lastAssistantBubble;
      const panel2 = bubble.querySelector('.version-panel[data-version="2"]');
      if (panel2 && currentMode === 'chat') addCodeApplyButtons(panel2, displayText);
      return;
    }

    const { row, bubble } = createMessageRow('assistant', displayText) || {};
    if (!row || !bubble) return;

    // Add "Apply to file" buttons on code blocks in chat mode
    if (currentMode === 'chat') {
      addCodeApplyButtons(bubble, displayText);
    }

    // Handle artifacts detection
    if (artifactManager) {
      const detected = artifactManager.detectArtifacts(displayText);
      if (detected.length > 0) {
        detected.forEach((a) => {
          const artifact = artifactManager.createArtifact(a.type, a.content, { filename: a.filename });
          const preview = artifactManager.renderArtifactPreview(artifact);
          row.appendChild(preview);
        });
      }
    }
  }


  function getSessionId() {
    if (conversationManager) {
      const conv = conversationManager.getCurrentConversation?.();
      if (conv && conv.id) return conv.id;
    }
    // Generate a unique fallback ID so we never reuse a stale session
    if (!window._isoSessionId) {
      window._isoSessionId = 'session_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    }
    return window._isoSessionId;
  }

  function sendPrompt() {
    if (!promptInput) return;
    const raw = promptInput.value.trim();
    if (!raw) return;

    removeOnboardingWelcome();
    stopRequestedLocal = false;

    // Built-in slash commands (handled before workflow commands)
    if (raw.startsWith('/')) {
      const cmd = raw.split(/\s+/)[0].toLowerCase();

      if (cmd === '/compact') {
        vscode.postMessage({ type: 'compact', sessionId: getSessionId() });
        promptInput.value = '';
        updatePromptTokenCount();
        renderAgentMessage('Compacting conversation context...');
        return;
      }
      if (cmd === '/sessions' || cmd === '/history') {
        vscode.postMessage({ type: 'get-sessions' });
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/help') {
        renderAgentMessage(
          '**IsoCode Commands:**\n\n' +
          '**Conversation:**\n' +
          '- `/new` — Start fresh conversation\n' +
          '- `/compact` — Compress context (frees token space)\n' +
          '- `/grasp` — Build a context handoff summary for the currently selected model (useful after switching from paid API to local model)\n' +
          '- `/sessions` — List conversation history\n' +
          '- `/tools` — Show available tools/capabilities\n' +
          '- `/skills` — Show workflow/skill capabilities\n' +
          '- `/clear` — Clear chat display\n\n' +
          '**Modes:**\n' +
          '- **Chat** — Direct Q&A with streaming. No tools, no file edits. Fast answers.\n' +
          '- **Agent** — ReAct agent with planning. Plans tasks first, implements one-by-one. Proposes diffs for your approval. Continues after each approval.\n' +
          '- **Agent+** — Full autonomy. 60 steps, auto-approves ALL changes, no permission prompts. Plans and completes end-to-end without stopping.\n\n' +
          '**Agent Tools (38+):**\n' +
          '- File: read, write, replace, apply_diff, batch_read\n' +
          '- Search: codebase_search, search_files, glob_files\n' +
          '- Git: status, diff, log, commit, branch\n' +
          '- Verify: run_lint, run_tests\n' +
          '- Memory: persist facts across sessions\n' +
          '- Shell: execute commands\n' +
          '- Vision: screenshot_url, analyze_image\n' +
          '- Browser: open, click, type, extract, evaluate, wait, screenshot\n' +
          '- MCP: external tool servers\n\n' +
          '**Tips:**\n' +
          '- Use `@` in the input to search and attach files\n' +
          '- Use slash workflows like `/fix <scope>`, `/refactor <scope>`, `/optimize <scope>`\n' +
          '- Agent auto-gathers relevant context from your codebase\n' +
          '- Create `.isocode/rules.md` for project-specific instructions'
        );
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/tools' || cmd === '/skills') {
        vscode.postMessage({ type: 'get-capabilities' });
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/mcp' || cmd === '/tool' || cmd === '/agentic') {
        if (/^\/mcp\s+list\s+tools?$/i.test(raw)) {
          vscode.postMessage({ type: 'mcp-list-tools' });
          promptInput.value = '';
          updatePromptTokenCount();
          return;
        }
        const userRow = createMessageRow('user', raw);
        if (userRow && userRow.bubble) {
          const inlineRetry = document.createElement('button');
          inlineRetry.className = 'retry-inline-btn';
          inlineRetry.textContent = 'Retry';
          inlineRetry.onclick = () => {
            lastFullPrompt = raw;
            lastAskOptions = { autoMode: true, agentPlus: false, model: modelSelect ? modelSelect.value : undefined };
            isRetryResponse = true;
            retryLastQuery();
          };
          userRow.bubble.appendChild(inlineRetry);
        }
        if (conversationManager) conversationManager.addMessage('user', raw);
        const selectedModel = modelSelect ? modelSelect.value : undefined;
        lastUserMessage = raw;
        lastFullPrompt = raw;
        lastAskOptions = { autoMode: true, agentPlus: false, model: selectedModel };
        setLoading(true, 'Running tools...');
        vscode.postMessage({
          type: 'ask',
          value: raw,
          autoMode: true,
          agentPlus: false,
          model: selectedModel,
          contextBlobs: contextBlobs,
          sessionId: getSessionId(),
        });
        promptInput.value = '';
        updatePromptTokenCount();
        persistState();
        if (typeof updateRetryButton === 'function') updateRetryButton();
        return;
      }
      if (cmd === '/mcp_list_tools') {
        vscode.postMessage({ type: 'mcp-list-tools' });
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/setup' || cmd === '/onboarding') {
        ensureOnboardingVisible();
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/grasp') {
        const conv = conversationManager ? conversationManager.getCurrentConversation?.() : null;
        const messages = Array.isArray(conv?.messages) ? conv.messages : [];
        const recent = messages.slice(-30).map((m) => {
          const sender = m.sender === 'user' ? 'User' : 'Assistant';
          const text = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 400);
          return `${sender}: ${text}`;
        }).join('\n');
        const ctxFiles = (contextBlobs || []).map((b) => b.path || b.name).slice(0, 20).join('\n');
        const fallbackSnapshot = prelimitSnapshot ? ('\n\nAUTO_SNAPSHOT:\n' + prelimitSnapshot) : '';
        const graspPrompt =
          'GRASP CONTEXT HANDOFF\n' +
          'Use the following recent conversation and context-file hints as prior context. ' +
          'First provide a concise "What I know so far" summary, then continue with the user intent.\n\n' +
          'RECENT CONVERSATION:\n' + (recent || '(none)') + '\n\n' +
          'CONTEXT FILES:\n' + (ctxFiles || '(none)') + '\n\n' +
          'Now continue from this context.' + fallbackSnapshot;
        const selectedModel = modelSelect ? modelSelect.value : undefined;
        setLoading(true, 'Grasping context...');
        vscode.postMessage({
          type: 'ask',
          value: graspPrompt,
          autoMode: false,
          agentPlus: false,
          model: selectedModel,
          contextBlobs: contextBlobs,
          sessionId: getSessionId(),
        });
        promptInput.value = '';
        updatePromptTokenCount();
        return;
      }
      if (cmd === '/clear') {
        if (chatHistory) chatHistory.innerHTML = '';
        promptInput.value = '';
        updatePromptTokenCount();
        if (!onboardingDismissed) renderOnboardingWelcome();
        return;
      }
      if (cmd === '/new') {
        const oldId = getSessionId();
        vscode.postMessage({ type: 'create-new-session', oldSessionId: oldId });
        window._isoSessionId = null; // Reset so next getSessionId() creates a fresh one
        if (conversationManager) conversationManager.createConversation();
        if (chatHistory) chatHistory.innerHTML = '';
        promptInput.value = '';
        updatePromptTokenCount();
        if (!onboardingDismissed) renderOnboardingWelcome();
        return;
      }

      // Fall through to workflow commands
      if (workflowCommands) {
        const result = workflowCommands.executeCommand(raw);
        if (result) {
          if (result.type === 'help') {
            renderAgentMessage(result.content);
          } else if (result.action === 'clear-chat' && chatHistory) {
            chatHistory.innerHTML = '';
            if (!onboardingDismissed) renderOnboardingWelcome();
          } else if (result.action === 'new-conversation' && conversationManager) {
            conversationManager.createConversation();
            if (chatHistory) chatHistory.innerHTML = '';
          } else if (result.type === 'workflow' && typeof result.prompt === 'string' && result.prompt.trim()) {
            const workflowPrompt = result.prompt.trim();
            const selectedModel = modelSelect ? modelSelect.value : undefined;
            const useAutoMode = result.autoMode !== false;
            const useAgentPlus = result.agentPlus === true;

            const userRow = createMessageRow('user', raw);
            if (userRow && userRow.bubble) {
              const inlineRetry = document.createElement('button');
              inlineRetry.className = 'retry-inline-btn';
              inlineRetry.textContent = 'Retry';
              inlineRetry.onclick = () => {
                lastFullPrompt = workflowPrompt;
                lastAskOptions = { autoMode: useAutoMode, agentPlus: useAgentPlus, model: selectedModel };
                isRetryResponse = true;
                retryLastQuery();
              };
              userRow.bubble.appendChild(inlineRetry);
            }
            if (conversationManager) {
              conversationManager.addMessage('user', raw);
            }
            maybeAutoSnapshotBeforeLimit(workflowPrompt);
            lastUserMessage = raw;
            lastFullPrompt = workflowPrompt;
            lastAskOptions = { autoMode: useAutoMode, agentPlus: useAgentPlus, model: selectedModel };
            setLoading(true, useAgentPlus ? 'Agent+ workflow running...' : 'Agent workflow running...');
            vscode.postMessage({
              type: 'ask',
              value: workflowPrompt,
              autoMode: useAutoMode,
              agentPlus: useAgentPlus,
              model: selectedModel,
              contextBlobs: contextBlobs,
              sessionId: getSessionId(),
            });
            promptInput.value = '';
            updatePromptTokenCount();
            persistState();
            if (typeof updateRetryButton === 'function') updateRetryButton();
            return;
          }
          promptInput.value = '';
          updatePromptTokenCount();
          return;
        }
      }
    }

    const userRow = createMessageRow('user', raw);
    if (userRow && userRow.bubble) {
      const inlineRetry = document.createElement('button');
      inlineRetry.className = 'retry-inline-btn';
      inlineRetry.textContent = 'Retry';
      inlineRetry.onclick = () => {
        lastFullPrompt = raw;
        lastAskOptions = { ...getModeFlags(raw), model: modelSelect ? modelSelect.value : undefined };
        isRetryResponse = true;
        retryLastQuery();
      };
      userRow.bubble.appendChild(inlineRetry);
    }
    if (conversationManager) conversationManager.addMessage('user', raw);

    const finalPrompt = raw;
    maybeAutoSnapshotBeforeLimit(finalPrompt);

    const { autoMode, agentPlus } = getModeFlags(finalPrompt);
    const selectedModel = modelSelect ? modelSelect.value : undefined;
    console.log('[Frontend] Sending prompt with model:', selectedModel);

    lastUserMessage = raw;
    lastFullPrompt = finalPrompt;
    lastAskOptions = { autoMode, agentPlus, model: selectedModel };

    const loadLabel = agentPlus ? 'Agent+ working...' : autoMode ? 'Agent thinking...' : 'Generating...';
    setLoading(true, loadLabel);
    vscode.postMessage({
      type: 'ask',
      value: finalPrompt,
      autoMode,
      agentPlus,
      model: selectedModel,
      contextBlobs: contextBlobs,
      sessionId: getSessionId(),
    });

    promptInput.value = '';
    updatePromptTokenCount();
    persistState();
    if (typeof updateRetryButton === 'function') updateRetryButton();
  }

  function retryLastQuery() {
    if (!lastFullPrompt) return;
    isRetryResponse = true;
    setLoading(true, 'Retrying...');
    vscode.postMessage({
      type: 'ask',
      value: lastFullPrompt,
      autoMode: lastAskOptions.autoMode,
      agentPlus: lastAskOptions.agentPlus,
      model: lastAskOptions.model,
      contextBlobs: contextBlobs,
      sessionId: getSessionId(),
    });
  }

  function handleAtAutocomplete() {
    if (!promptInput || !autocompleteOverlay) return;

    const text = promptInput.value;
    const caret = promptInput.selectionStart || text.length;
    const uptoCaret = text.slice(0, caret);
    const atIndex = uptoCaret.lastIndexOf('@');
    if (atIndex === -1) {
      autocompleteOverlay.classList.add('hidden');
      return;
    }

    const token = uptoCaret.slice(atIndex + 1);
    if (/\s/.test(token)) {
      autocompleteOverlay.classList.add('hidden');
      return;
    }

    lastAtQuery = token;
    if (atSearchTimeout) clearTimeout(atSearchTimeout);
    atSearchTimeout = setTimeout(() => {
      vscode.postMessage({
        type: 'search-files',
        value: lastAtQuery,
      });
    }, 200);
  }

  function handleCommandAutocomplete() {
    if (!promptInput || !autocompleteOverlay || !workflowCommands) return false;
    const text = promptInput.value || '';
    const caret = promptInput.selectionStart || text.length;
    const uptoCaret = text.slice(0, caret);
    // Only trigger command suggestions when editing the first token.
    if (!uptoCaret.startsWith('/')) return false;
    if (/\s/.test(uptoCaret)) return false;

    const query = uptoCaret.slice(1);
    const suggestions = workflowCommands.getSuggestions(query);
    if (!suggestions || suggestions.length === 0) {
      autocompleteOverlay.classList.add('hidden');
      autocompleteIndex = -1;
      return true;
    }

    autocompleteItems = suggestions.map((s) => ({
      label: `${s.name} — ${s.description}`,
      command: s.name
    }));
    autocompleteIndex = -1;
    autocompleteOverlay.innerHTML = '';
    const ul = document.createElement('ul');
    autocompleteItems.forEach((item, index) => {
      const li = document.createElement('li');
      li.textContent = item.label;
      li.dataset.index = String(index);
      li.onclick = () => selectCommandSuggestion(index);
      ul.appendChild(li);
    });
    autocompleteOverlay.appendChild(ul);
    autocompleteOverlay.classList.remove('hidden');
    return true;
  }

  function selectCommandSuggestion(index) {
    if (!promptInput) return;
    const item = autocompleteItems[index];
    if (!item || !item.command) return;
    promptInput.value = item.command + ' ';
    promptInput.focus();
    const pos = promptInput.value.length;
    promptInput.selectionStart = promptInput.selectionEnd = pos;
    autocompleteOverlay.classList.add('hidden');
    autocompleteIndex = -1;
  }

  function renderAutocompleteList(items) {
    if (!autocompleteOverlay) return;
    if (!items || items.length === 0) {
      autocompleteOverlay.classList.add('hidden');
      autocompleteIndex = -1;
      return;
    }

    autocompleteItems = items;
    autocompleteIndex = -1;

    autocompleteOverlay.innerHTML = '';
    const ul = document.createElement('ul');
    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.textContent = item.label;
      li.dataset.index = index;
      li.onclick = () => {
        selectAutocompleteItem(index);
      };
      ul.appendChild(li);
    });
    autocompleteOverlay.appendChild(ul);
    autocompleteOverlay.classList.remove('hidden');
  }

  function selectAutocompleteItem(index) {
    const item = autocompleteItems[index];
    if (!item) return;
    if (item.command) {
      selectCommandSuggestion(index);
      return;
    }
    vscode.postMessage({
      type: item.kind === 'folder' ? 'read-folder-context' : 'read-file-context',
      value: item.path,
    });
    autocompleteOverlay.classList.add('hidden');
    autocompleteIndex = -1;
    // Clear the @ search from input
    if (promptInput) {
      const text = promptInput.value;
      const caret = promptInput.selectionStart || text.length;
      const uptoCaret = text.slice(0, caret);
      const atIndex = uptoCaret.lastIndexOf('@');
      if (atIndex !== -1) {
        promptInput.value = text.slice(0, atIndex) + text.slice(caret);
        promptInput.selectionStart = promptInput.selectionEnd = atIndex;
      }
    }
  }

  function navigateAutocomplete(direction) {
    if (!autocompleteOverlay || autocompleteOverlay.classList.contains('hidden')) return;
    
    const items = autocompleteOverlay.querySelectorAll('li');
    if (items.length === 0) return;

    // Remove previous selection
    items.forEach(item => item.classList.remove('selected'));

    if (direction === 'down') {
      autocompleteIndex = (autocompleteIndex + 1) % items.length;
    } else if (direction === 'up') {
      autocompleteIndex = autocompleteIndex <= 0 ? items.length - 1 : autocompleteIndex - 1;
    } else if (direction === 'enter' && autocompleteIndex >= 0) {
      selectAutocompleteItem(autocompleteIndex);
      return;
    }

    if (autocompleteIndex >= 0 && autocompleteIndex < items.length) {
      items[autocompleteIndex].classList.add('selected');
      items[autocompleteIndex].scrollIntoView({ block: 'nearest' });
    }
  }

  function openSettings() {
    if (!settingsPanel) return;
    settingsPanel.style.display = 'flex';
    settingsPanel.classList.remove('hidden');
    settingsBackdrop.classList.remove('hidden');
    vscode.postMessage({ type: 'get-settings' });
  }
  
  function parseUnifiedDiff(diff) {
  const lines = diff.split('\n');
  return lines.map(line => {
    if (line.startsWith('@@')) return { type: 'hunk', text: line };
    if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      return { type: 'meta', text: line };
    }
    if (line.startsWith('+')) return { type: 'add', text: line };
    if (line.startsWith('-')) return { type: 'del', text: line };
    return { type: 'ctx', text: line };
  });
  }

  function splitDiffIntoHunks(diff) {
    const lines = String(diff || '').split('\n');
    const header = [];
    const hunks = [];
    let current = null;
    lines.forEach((line) => {
      if (line.startsWith('@@')) {
        if (current) hunks.push(current);
        current = { header: line, lines: [line] };
        return;
      }
      if (!current) {
        header.push(line);
      } else {
        current.lines.push(line);
      }
    });
    if (current) hunks.push(current);
    return { header, hunks };
  }

  function composeDiffFromHunks(header, hunks, selected) {
    const picked = hunks.filter((_, i) => selected.has(i));
    if (picked.length === 0) return '';
    return [...header, ...picked.flatMap((h) => h.lines)].join('\n');
  }

  function normalizeDiffMeta(msg) {
    const riskRaw = String(msg && msg.riskLevel ? msg.riskLevel : '').toLowerCase();
    const riskLevel = ['low', 'medium', 'high'].includes(riskRaw) ? riskRaw : 'medium';
    const impactSummary = msg && msg.impactSummary ? String(msg.impactSummary) : '';
    const explanations = Array.isArray(msg && msg.explanations)
      ? msg.explanations
          .filter((e) => e && typeof e === 'object')
          .map((e, i) => ({
            title: String(e.title || `Change ${i + 1}`),
            description: String(e.description || '').trim(),
            filePath: e.filePath ? String(e.filePath) : ''
          }))
          .filter((e) => e.description)
      : [];
    return { riskLevel, impactSummary, explanations };
  }


  function renderDiffApproval(msg) {
  pendingDiffs.push(msg);
  const { row, bubble } = createMessageRow('assistant', '');
  bubble.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'diff-header compact';
  header.textContent = `Proposed changes: ${msg.filePath}`;
  bubble.appendChild(header);

  const meta = normalizeDiffMeta(msg);
  const metaBox = document.createElement('div');
  metaBox.className = 'diff-meta-box';

  const risk = document.createElement('div');
  risk.className = `diff-risk risk-${meta.riskLevel}`;
  risk.innerHTML = `<strong>Risk:</strong> ${escapeHtml(meta.riskLevel.toUpperCase())}`;
  metaBox.appendChild(risk);

  if (meta.impactSummary) {
    const impact = document.createElement('div');
    impact.className = 'diff-impact';
    impact.innerHTML = `<strong>Codebase impact:</strong> ${escapeHtml(meta.impactSummary)}`;
    metaBox.appendChild(impact);
  }

  if (meta.explanations.length > 0) {
    const explTitle = document.createElement('div');
    explTitle.className = 'diff-expl-title';
    explTitle.textContent = 'Change explanations:';
    metaBox.appendChild(explTitle);
    const list = document.createElement('ul');
    list.className = 'diff-expl-list';
    meta.explanations.forEach((e) => {
      const li = document.createElement('li');
      li.innerHTML =
        `<strong>${escapeHtml(e.title)}</strong>: ${escapeHtml(e.description)}` +
        (e.filePath ? ` <code>${escapeHtml(e.filePath)}</code>` : '');
      list.appendChild(li);
    });
    metaBox.appendChild(list);
  }

  bubble.appendChild(metaBox);

  const diffContainer = document.createElement('div');
  diffContainer.className = 'diff-container';

  const parsed = parseUnifiedDiff(msg.diff);
  const hunkData = splitDiffIntoHunks(msg.diff);
  const selectedHunks = new Set(hunkData.hunks.map((_, i) => i));

  let changedLines = 0;
  parsed.forEach(l => {
    const line = document.createElement('div');
    line.className = `diff-line ${l.type}`;
    line.textContent = l.text;
    if (l.type === 'add' || l.type === 'del') changedLines++;
    diffContainer.appendChild(line);
  });

  bubble.appendChild(diffContainer);
  if (hunkData.hunks.length > 0) {
    const hunkRow = document.createElement('div');
    hunkRow.className = 'diff-hunk-row';
    hunkData.hunks.forEach((h, idx) => {
      const btn = document.createElement('button');
      btn.className = 'diff-hunk-btn active';
      btn.textContent = `Hunk ${idx + 1}`;
      btn.title = h.header;
      btn.onclick = () => {
        if (selectedHunks.has(idx)) {
          selectedHunks.delete(idx);
          btn.classList.remove('active');
        } else {
          selectedHunks.add(idx);
          btn.classList.add('active');
        }
      };
      hunkRow.appendChild(btn);
    });
    bubble.appendChild(hunkRow);
  }
  if (changedLines === 0) {
    const hint = document.createElement('div');
    hint.className = 'diff-nochange-hint';
    hint.textContent = 'No modified lines detected in this patch. Ask agent to regenerate with actual edits.';
    bubble.appendChild(hint);
  }

  const actions = document.createElement('div');
  actions.className = 'diff-actions';

  const viewBtn = document.createElement('button');
  viewBtn.className = 'diff-btn-view';
  viewBtn.textContent = 'View Diff';
  viewBtn.onclick = () => {
    vscode.postMessage({ type: 'preview-diff', filePath: msg.filePath, diff: msg.diff });
  };

  const finalizeDecision = (statusText) => {
    actions.innerHTML = '';
    const done = document.createElement('div');
    done.className = 'diff-decision-status';
    done.textContent = statusText;
    actions.appendChild(done);
  };

  const approve = document.createElement('button');
  approve.className = 'diff-btn-apply';
  approve.textContent = 'Apply';
  approve.onclick = () => {
    const partialDiff = hunkData.hunks.length > 0
      ? composeDiffFromHunks(hunkData.header, hunkData.hunks, selectedHunks)
      : msg.diff;
    if (!partialDiff.trim()) {
      finalizeDecision('No hunks selected. Select at least one hunk to apply.');
      return;
    }
    finalizeDecision('Applied. Waiting for next agent step...');
    vscode.postMessage({
      type: 'agent-decision',
      decision: 'approve',
      sessionId: msg.sessionId,
      filePath: msg.filePath,
      diff: partialDiff
    });
  };

  const reject = document.createElement('button');
  reject.className = 'diff-btn-reject';
  reject.textContent = 'Reject';
  reject.onclick = () => {
    finalizeDecision('Rejected. Waiting for agent to regenerate...');
    vscode.postMessage({
      type: 'agent-decision',
      decision: 'reject',
      sessionId: msg.sessionId,
      filePath: msg.filePath
    });
  };

  const applyAll = document.createElement('button');
  applyAll.className = 'diff-btn-apply-all';
  applyAll.textContent = 'Apply All';
  applyAll.onclick = () => {
  finalizeDecision('Applying all pending diffs...');
  pendingDiffs.forEach(d => {
    vscode.postMessage({
      type: 'agent-decision',
      decision: 'approve',
      sessionId: d.sessionId,
      filePath: d.filePath,
      diff: d.diff
    });
  });
  pendingDiffs = [];
};


  actions.appendChild(viewBtn);
  actions.appendChild(approve);
  const rejectSelected = document.createElement('button');
  rejectSelected.className = 'diff-btn-view';
  rejectSelected.textContent = 'Reject Selected Hunks';
  rejectSelected.onclick = () => {
    if (hunkData.hunks.length === 0) {
      finalizeDecision('No hunk metadata. Rejecting full diff.');
      vscode.postMessage({
        type: 'agent-decision',
        decision: 'reject',
        sessionId: msg.sessionId,
        filePath: msg.filePath
      });
      return;
    }
    const keep = new Set(hunkData.hunks.map((_, idx) => idx).filter((idx) => !selectedHunks.has(idx)));
    const regenDiff = composeDiffFromHunks(hunkData.header, hunkData.hunks, keep);
    if (!regenDiff.trim()) {
      finalizeDecision('All hunks rejected. Asking agent to regenerate...');
      vscode.postMessage({
        type: 'agent-decision',
        decision: 'reject',
        sessionId: msg.sessionId,
        filePath: msg.filePath
      });
      return;
    }
    finalizeDecision('Applied unselected hunks only.');
    vscode.postMessage({
      type: 'agent-decision',
      decision: 'approve',
      sessionId: msg.sessionId,
      filePath: msg.filePath,
      diff: regenDiff
    });
  };
  actions.appendChild(rejectSelected);
  actions.appendChild(reject);
  actions.appendChild(applyAll);
  bubble.appendChild(actions);
  }



  function closeSettings() {
    if (!settingsPanel) return;
    settingsPanel.style.display = 'none';
    settingsPanel.classList.add('hidden');
    settingsBackdrop.classList.add('hidden');
  }

  // Event wiring
  if (sendBtn) {
    sendBtn.addEventListener('click', sendPrompt);
  } else {
    console.error('[IsoCode] send button not found');
  }
  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      stopRequestedLocal = true;
      vscode.postMessage({ type: 'stop-agent', sessionId: getSessionId() });
      setLoading(false, '');
    });
  }
  if (promptInput) {
    promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (autocompleteIndex >= 0) {
          e.preventDefault();
          navigateAutocomplete('enter');
          return;
        }
        e.preventDefault();
        sendPrompt();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!autocompleteOverlay.classList.contains('hidden')) {
          e.preventDefault();
          navigateAutocomplete(e.key === 'ArrowDown' ? 'down' : 'up');
        }
      } else if (e.key === 'Escape') {
        autocompleteOverlay.classList.add('hidden');
        autocompleteIndex = -1;
      }
    });
    promptInput.addEventListener('keyup', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') {
        if (handleCommandAutocomplete()) return;
        handleAtAutocomplete();
      }
      updatePromptTokenCount();
    });
    promptInput.addEventListener('input', updatePromptTokenCount);
  } else {
    console.error('[IsoCode] prompt input not found');
  }

  // Model switch mid-chat — notify server to summarize context for new model
  let previousModel = modelSelect ? modelSelect.value : undefined;
  if (modelSelect) {
    modelSelect.addEventListener('change', () => {
      const newModel = modelSelect.value;
      if (newModel && newModel !== previousModel && previousModel && previousModel !== 'local') {
        vscode.postMessage({
          type: 'switch-model',
          model: newModel,
          sessionId: getSessionId()
        });
      }
      previousModel = newModel;
      updatePromptTokenCount();
      persistState();
    });
  }

  if (addContextBtn) {
    addContextBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'select-context-files' });
    });
  }

  if (settingsBtn) {
    settingsBtn.addEventListener('click', openSettings);
  }
  if (closeSettingsBtn) {
    closeSettingsBtn.addEventListener('click', closeSettings);
  }

  if (saveSettingsBtn) {
    saveSettingsBtn.addEventListener('click', () => {
      vscode.postMessage({
        type: 'save-settings',
        value: {
          shellPerm: permShell ? permShell.value : 'ask',
          editPerm: permEdit ? permEdit.value : 'ask',
          mcpConfig: mcpConfig ? mcpConfig.value : '',
          sysPrompt: sysPrompt ? sysPrompt.value : '',
          historyLimit: historyLimit ? parseInt(historyLimit.value) : 50,
          contextWindow: contextWindow ? parseInt(contextWindow.value) : 10,
          mcpEnabled: mcpEnabled ? mcpEnabled.checked : false,
          llmApiKey: llmApiKey ? llmApiKey.value : '',
        },
      });
      if (llmApiKey) llmApiKey.value = '';
      closeSettings();
    });
  }

  if (clearApiKeyBtn) {
    clearApiKeyBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'clear-api-key' });
    });
  }

  if (settingsBackdrop) {
    settingsBackdrop.addEventListener('click', closeSettings);
  }

  // Escape key to close settings
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSettings();
      if (autocompleteOverlay) autocompleteOverlay.classList.add('hidden');
    }
  });

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      const oldId = getSessionId();
      vscode.postMessage({ type: 'create-new-session', oldSessionId: oldId });
      window._isoSessionId = null; // Reset for fresh session
      if (conversationManager) conversationManager.createConversation();
      if (chatHistory) chatHistory.innerHTML = '';
      prelimitSnapshot = '';
      persistState();
      if (!onboardingDismissed) renderOnboardingWelcome();
    });
  }

  if (historyBtn && conversationManager) {
    historyBtn.addEventListener('click', () => {
      conversationManager.renderHistorySidebar();
    });
  }

  function renderChatFromMessages(messages) {
    if (!chatHistory) return;
    chatHistory.innerHTML = '';
    if (!messages || !messages.length) return;
    messages.forEach((msg) => {
      const sender = msg.sender === 'user' ? 'user' : 'assistant';
      const content = typeof msg.content === 'string' ? msg.content : (msg.content?.content ?? String(msg.content));
      createMessageRow(sender, content);
    });
  }

  window.onIsoCodeSwitchConversation = function (convId, messages) {
    renderChatFromMessages(messages || []);
    const sidebar = document.querySelector('.conversation-sidebar');
    if (sidebar) {
      sidebar.style.right = '-300px';
      setTimeout(() => sidebar.remove(), 300);
    }
  };
  window.onIsoCodeNewConversation = function () {
    if (chatHistory) chatHistory.innerHTML = '';
    const sidebar = document.querySelector('.conversation-sidebar');
    if (sidebar) {
      sidebar.style.right = '-300px';
      setTimeout(() => sidebar.remove(), 300);
    }
  };

  if (closeWindowBtn) {
    closeWindowBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'close-sidebar' });
    });
  }

  // Retry button (re-send last query)
  const retryBtn = document.getElementById('retry-btn');
  function updateRetryButton() {
    if (retryBtn) retryBtn.disabled = !lastFullPrompt;
  }
  if (retryBtn) {
    retryBtn.addEventListener('click', () => retryLastQuery());
    updateRetryButton();
  }

  // Initial state
  if (modePills && modePills.length) {
    modePills.forEach((btn) => {
      btn.addEventListener('click', () => setAssistantMode(btn.dataset.mode || 'chat'));
    });
  }
  const restoredMode =
    (typeof state.assistantMode === 'string' && state.assistantMode) ||
    (state.agentPlusMode ? 'agent_plus' : (state.agentMode ? 'agent' : 'chat'));
  setAssistantMode(restoredMode);
  if (modelSelect && state.selectedModel) {
    modelSelect.value = state.selectedModel;
  }
  renderContextChips();

  // Listen for messages from extension (must be registered BEFORE requesting models)
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (
      stopRequestedLocal &&
      ['thought', 'action', 'observation', 'agent_state', 'retry_event'].includes(String(message.type || ''))
    ) {
      return;
    }
    if (message.type === 'diff_request' && message.filePath) {
      stopRequestedLocal = false;
      setLoading(false, '');
      renderDiffApproval(message);
      vscode.postMessage({ type: 'preview-diff', filePath: message.filePath, diff: message.diff });
      return;
    }
    if (message && message.type === 'final' && message.content != null) {
      stopRequestedLocal = false;
      setLoading(false);
      renderAgentMessage(String(message.content));
      if (conversationManager) conversationManager.addMessage('assistant', message.content);
      if (typeof updateRetryButton === 'function') updateRetryButton();
      return;
    }
    switch (message.type) {
      case 'thought': {
        if (agentStateBadge) agentStateBadge.textContent = 'State: planning';
        setLoading(true, 'Thinking...');
        if (message.content && chatHistory) {
          const text = String(message.content).slice(0, 150);
          // Skip duplicate compaction messages
          if (text.includes('Compacting conversation')) break;
          // Skip duplicate thought/plan (same content as last) to avoid repeated PLAN steps in Agent+
          const thoughtKey = text.replace(/\s+/g, ' ').trim().slice(0, 100);
          if (thoughtKey && thoughtKey === lastThoughtKey) break;
          lastThoughtKey = thoughtKey;

          const body = getOrCreateStepsGroup();
          const div = document.createElement('div');
          // Detect plan/progress thoughts and style them differently
          const isPlan = text.includes('PLAN:') || text.includes('PLAN\n') || /^\d+\.\s/.test(text);
          const isProgress = text.includes('PROGRESS:') || text.includes('Completed task') || text.includes('Continuing');
          if (isPlan) {
            div.className = 'thought-activity plan-thought';
            div.innerHTML = `<span class="step-kind">PLAN</span> <span class="thought-text">${escapeHtml(text)}</span>`;
          } else if (isProgress) {
            div.className = 'thought-activity progress-thought';
            div.innerHTML = `<span class="step-kind">PROGRESS</span> <span class="thought-text">${escapeHtml(text)}</span>`;
          } else {
            div.className = 'thought-activity';
            div.innerHTML = `<span class="step-kind">THINK</span> <span class="thought-text">${escapeHtml(text)}</span>`;
          }
          body.appendChild(div);
          currentStepsCount++;
          updateStepsLabel();
          scrollChatToBottom();
        }
        break;
      }
      case 'action': {
        if (agentStateBadge) agentStateBadge.textContent = 'State: executing';
        lastThoughtKey = ''; // new action = allow next thought to show even if similar
        const toolName = message.tool || 'tool';
        const toolLabels = {
          'read_file': 'Reading file...', 'write_file': 'Writing file...',
          'replace_in_file': 'Editing file...', 'apply_diff': 'Applying changes...',
          'search_files': 'Searching code...', 'codebase_search': 'Searching codebase...',
          'list_files': 'Listing files...', 'glob_files': 'Finding files...',
          'batch_read': 'Reading files...', 'run_shell': 'Running command...',
          'run_lint': 'Running linter...', 'run_tests': 'Running tests...',
          'git_status': 'Checking git...', 'git_diff': 'Getting diff...',
          'git_commit': 'Committing...', 'git_log': 'Reading git log...',
          'git_branch': 'Branch operation...', 'memory_read': 'Reading memory...',
          'memory_write': 'Saving to memory...',
          'screenshot_url': 'Capturing screenshot...', 'analyze_image': 'Analyzing image...',
          'browser_open': 'Opening browser...', 'browser_screenshot': 'Taking screenshot...',
          'browser_click': 'Clicking element...', 'browser_type': 'Typing text...',
          'browser_extract': 'Extracting content...', 'browser_evaluate': 'Running JS...',
          'browser_wait': 'Waiting...', 'browser_close': 'Closing browser...',
          'read_url': 'Reading URL...',
        };
        setLoading(true, toolLabels[toolName] || `Running ${toolName}...`);

        if (chatHistory) {
          const argsPreview = message.args
            ? Object.entries(message.args)
                .filter(([k]) => !['content', 'diff'].includes(k))
                .map(([k,v]) => `${k}=${typeof v === 'string' ? v.slice(0,35) : v}`)
                .join(', ').slice(0, 80)
            : '';
          const body = getOrCreateStepsGroup();
          const div = document.createElement('div');
          div.className = 'tool-activity';
          div.innerHTML = `<span class="step-kind">TOOL</span> <span class="tool-name">${escapeHtml(toolName)}</span>${argsPreview ? `<span class="tool-args">${escapeHtml(argsPreview)}</span>` : ''}`;
          body.appendChild(div);
          currentStepsCount++;
          updateStepsLabel();
          scrollChatToBottom();
        }
        break;
      }
      case 'observation': {
        setLoading(true, 'Analyzing...');
        const obs = message.content;
        if (obs && typeof obs === 'object') {
          if (obs.autoApplied) {
            // Agent+ auto-applied a diff
            const body = getOrCreateStepsGroup();
            const div = document.createElement('div');
            div.className = 'thought-activity progress-thought';
            div.innerHTML = `<span class="step-kind">AUTO</span> <span class="thought-text">Changes auto-applied (Agent+ mode)</span>`;
            body.appendChild(div);
            currentStepsCount++;
            updateStepsLabel();
          } else if (obs.error) {
            renderAgentMessage(`⚠️ ${String(obs.error)}`);
          }
        }
        break;
      }
      case 'heat_summary': {
        lastHeatSummary = message;
        renderHeatSummary(message);
        if (agentStateBadge) {
          agentStateBadge.textContent = message.proof === true ? 'State: verified' : 'State: finished';
        }
        break;
      }
      case 'agent_state': {
        if (agentStateBadge) {
          const stateLabel = String(message.state || 'unknown').replace(/_/g, ' ');
          agentStateBadge.textContent = `State: ${stateLabel}`;
        }
        break;
      }
      case 'retry_event': {
        if (message?.category && chatHistory) {
          const body = getOrCreateStepsGroup();
          const div = document.createElement('div');
          div.className = 'thought-activity';
          div.innerHTML = `<span class="step-kind">RETRY</span> <span class="thought-text">${escapeHtml(String(message.category))}: ${escapeHtml(String(message.code || 'retry'))}</span>`;
          body.appendChild(div);
        }
        break;
      }
      case 'addResponse': {
        setLoading(false);
        const text = message.value || '';
        const normalized = normalizeResponseValue(text);
        if (normalized && normalized.trim()) {
          renderAgentMessage(normalized);
        }
        if (conversationManager) {
          conversationManager.addMessage('assistant', text);
        }
        if (pendingPermissionEl) {
          pendingPermissionEl = null;
        }
        if (typeof updateRetryButton === 'function') updateRetryButton();
        break;
      }
      case 'search-results': {
        renderAutocompleteList(message.value || []);
        break;
      }
      case 'add-context-blob': {
        const blob = message.value;
        if (blob && blob.path) {
          const idx = contextBlobs.findIndex((b) => b.path === blob.path);
          if (idx >= 0) {
            contextBlobs[idx] = { ...contextBlobs[idx], ...blob };
          } else {
            contextBlobs.push(blob);
          }
          renderContextChips();
          persistState();
        }
        break;
      }
      case 'append-to-prompt': {
        if (promptInput) {
          promptInput.value = `${message.value || ''}\n${promptInput.value}`;
        }
        break;
      }
      case 'clear-chat': {
        if (chatHistory) chatHistory.innerHTML = '';
        if (!onboardingDismissed) renderOnboardingWelcome();
        break;
      }
      case 'sidebar-opened': {
        // Keep current conversation when sidebar regains focus.
        const openFiles = message.openEditorFiles || [];
        if ((!contextBlobs || contextBlobs.length === 0) && Array.isArray(openFiles) && openFiles.length > 0) {
          contextBlobs = openFiles.map((f) => ({ name: f.name || f.path, path: f.path, content: f.content || '' }));
        }
        const currentConv = conversationManager && typeof conversationManager.getCurrentConversation === 'function'
          ? conversationManager.getCurrentConversation()
          : null;
        const existingMessages = Array.isArray(currentConv?.messages) ? currentConv.messages : [];
        if (existingMessages.length > 0) {
          renderChatFromMessages(existingMessages);
        } else if (chatHistory) {
          chatHistory.innerHTML = '';
          if (conversationManager && typeof conversationManager.createConversation === 'function' && !currentConv) {
            conversationManager.createConversation();
          }
        }
        renderContextChips();
        persistState();
        if (!onboardingDismissed) renderOnboardingWelcome();
        break;
      }
      case 'models': {
        const raw = message.value;
        const models = Array.isArray(raw) ? raw : [];
        if (!modelSelect) break;
        modelSelect.innerHTML = '';
        if (models.length > 0) {
          models.forEach((m) => {
            const opt = document.createElement('option');
            const id = m.id || m.name || m.model || String(m);
            const label = m.displayName || m.id || m.name || m.model || String(m);
            opt.value = id;
            opt.textContent = label;
            modelSelect.appendChild(opt);
          });
          if (state.selectedModel && models.some((m) => (m.id || m.name || m.model) === state.selectedModel)) {
            modelSelect.value = state.selectedModel;
          } else {
            modelSelect.value = models[0].id || models[0].name || models[0].model || String(models[0]);
          }
        } else {
          const def = document.createElement('option');
          def.value = 'local';
          def.textContent = 'No models found — check Ollama/LM Studio';
          modelSelect.appendChild(def);
        }
        break;
      }
      case 'sessions': {
        const { active = [], saved = [] } = message.value || {};
        let html = '**Active sessions:**\n';
        if (active.length === 0) html += '- (none)\n';
        for (const s of active) {
          html += `- \`${s.sessionId}\` — ${s.messageCount} msgs, ~${s.estimatedTokens} tokens, model: ${s.model || 'default'}\n`;
        }
        html += '\n**Saved conversations:**\n';
        if (saved.length === 0) html += '- (none)\n';
        for (const s of saved.slice(0, 10)) {
          html += `- \`${s.sessionId}\` — ${s.messageCount} msgs — ${s.preview || '(no preview)'}\n`;
        }
        renderAgentMessage(html);
        break;
      }
      case 'capabilities': {
        const v = message.value || {};
        const tools = Array.isArray(v.tools) ? v.tools : [];
        const modes = v.modes || {};
        const skills = Array.isArray(v.skills) ? v.skills : [];
        const mcp = Array.isArray(v.mcpServers) ? v.mcpServers : [];
        let out = '**Capabilities**\n\n';
        out += `- Modes: Chat tools=${modes.chatTools ? 'on' : 'off'}, Agent tools=${modes.agentTools ? 'on' : 'off'}, Agent+ tools=${modes.agentPlusTools ? 'on' : 'off'}\n`;
        out += `- MCP servers: ${mcp.length ? mcp.join(', ') : '(none configured)'}\n\n`;
        out += '**Skills / Workflows**\n';
        if (skills.length) out += skills.map((s) => `- ${s}`).join('\n') + '\n\n';
        else out += '- fix\n- refactor\n- optimize\n\n';
        out += '**Top Tools**\n';
        if (tools.length) {
          out += tools.slice(0, 30).map((t) => `- \`${t.name}\` — ${t.description || ''}`).join('\n');
        } else {
          out += '- (tool list unavailable)';
        }
        renderAgentMessage(out);
        break;
      }
      case 'stream-chunk': {
        const chunk = message.content || '';
        if (message.first) {
          setLoading(false);
          if (isRetryResponse && lastAssistantRow && lastAssistantBubble) {
            const panel2 = prepareLastAssistantForStreamingV2();
            isRetryResponse = false;
            if (panel2) {
              const streamContainer = document.createElement('div');
              streamContainer.id = 'streaming-bubble';
              const textNode = document.createElement('span');
              textNode.className = 'streaming-text';
              textNode.textContent = chunk;
              const cursor = document.createElement('span');
              cursor.className = 'streaming-cursor';
              cursor.textContent = '▌';
              streamContainer.appendChild(textNode);
              streamContainer.appendChild(cursor);
              panel2.appendChild(streamContainer);
            }
          } else {
            isRetryResponse = false;
            const { row, bubble } = createMessageRow('assistant', '') || {};
            if (bubble) {
              bubble.id = 'streaming-bubble';
              bubble.innerHTML = '';
              const textNode = document.createElement('span');
              textNode.className = 'streaming-text';
              textNode.textContent = chunk;
              bubble.appendChild(textNode);
              const cursor = document.createElement('span');
              cursor.className = 'streaming-cursor';
              cursor.textContent = '▌';
              bubble.appendChild(cursor);
            }
          }
        } else {
          const bubble = document.getElementById('streaming-bubble');
          if (bubble) {
            const textNode = bubble.querySelector('.streaming-text');
            if (textNode) textNode.textContent += chunk;
            scrollChatToBottom();
          }
        }
        break;
      }
      case 'stream-end': {
        const bubble = document.getElementById('streaming-bubble');
        if (bubble) {
          const cursor = bubble.querySelector('.streaming-cursor');
          if (cursor) cursor.remove();
          bubble.removeAttribute('id');
          const fullContent = message.content || '';
          bubble.innerHTML = renderMarkdownToHtml(fullContent);
        }
        if (conversationManager) conversationManager.addMessage('assistant', message.content || '');
        break;
      }
      case 'health': {
        const h = message.value || {};
        currentProvider = String(h.provider || currentProvider || '').toLowerCase();
        persistState();
        if (!h.ok) ensureOnboardingVisible();
        updateOnboardingFromHealth(h);
        if (!h.ok && chatHistory && onboardingDismissed) {
          const provider = h.provider || 'LLM';
          const hint = provider === 'ollama'
            ? 'Run <code>ollama serve</code> and pull a model: <code>ollama pull qwen2.5-coder:7b</code>'
            : provider === 'lmstudio'
              ? 'Start LM Studio and load a model.'
              : 'Check your LLM API configuration.';
          const div = document.createElement('div');
          div.className = 'message system-message';
          div.innerHTML = `<div class="message-content" style="color: var(--vscode-errorForeground, #f44); font-size: 0.85rem;">${escapeHtml(provider)} server not reachable. ${hint}</div>`;
          chatHistory.appendChild(div);
          chatHistory.scrollTop = chatHistory.scrollHeight;
        }
        break;
      }
      case 'onboarding-info': {
        const v = message.value || {};
        if (typeof v.useEmbeddedServer === 'boolean') {
          useEmbeddedServerInfo = v.useEmbeddedServer;
          persistState();
          const lead = onboardingWelcomeEl && onboardingWelcomeEl.querySelector('#onboarding-lead');
          if (lead) {
            lead.textContent = useEmbeddedServerInfo
              ? 'The agent server starts with this extension—no separate terminal or npm start required. You still need a local LLM (Ollama or LM Studio) or a configured API.'
              : 'Using an external IsoCode server: set isocode.serverUrl and ensure that process is running. Configure your LLM provider in settings.';
          }
        }
        break;
      }
      case 'onboarding-visibility': {
        const v = message.value || {};
        if (v.shouldShow === true) {
          onboardingDismissed = false;
          persistState();
          renderOnboardingWelcome();
        }
        break;
      }
      case 'connection-test-result': {
        updateConnectionTestResult(message.value || {});
        break;
      }
      case 'semantic-status-warning': {
        showSemanticStatusWarning(message.value || {});
        break;
      }
      case 'onboarding-status': {
        const data = message.value || {};
        const models = Array.isArray(data.models) ? data.models : [];
        const provider = String(data.provider || '').toLowerCase();
        const cliMissing = provider === 'ollama' && data?.ollamaCli?.installed === false;
        if (data.fetchError || cliMissing || models.length === 0) {
          ensureOnboardingVisible();
        }
        applyOnboardingStatusPayload(data);
        if (data.readiness && data.readiness.ready === true && !onboardingAutoTestPending) {
          scheduleOnboardingAutoTest();
        }
        if (data.suggestedModel && modelSelect) {
          const suggested = String(data.suggestedModel);
          const opts = Array.from(modelSelect.options).map((o) => o.value);
          if (opts.includes(suggested)) {
            modelSelect.value = suggested;
            persistState();
          }
        }
        break;
      }
      case 'auto-setup-check': {
        if (!onboardingDismissed) {
          vscode.postMessage({ type: 'test-connection' });
        }
        break;
      }
      case 'ollama-pull-result': {
        const v = message.value || {};
        if (onboardingWelcomeEl && !onboardingDismissed) {
          const mh = onboardingWelcomeEl.querySelector('#onboarding-models-hint');
          if (mh) {
            if (v.ok) {
              mh.innerHTML =
                '<span class="onboarding-models-ok">Pull finished for <code>' +
                escapeHtml(String(v.model || '')) +
                '</code>. Use <strong>Test connection</strong> to verify.</span>';
            } else {
              mh.innerHTML =
                '<span class="onboarding-models-empty" style="color: var(--vscode-errorForeground, #f44);">Pull failed: ' +
                escapeHtml(String(v.error || 'unknown')) +
                '</span>';
            }
          }
        }
        break;
      }
      case 'prelimit-snapshot-saved': {
        if (message.snapshotText) {
          prelimitSnapshot = String(message.snapshotText);
          persistState();
        }
        break;
      }
      case 'settings': {
        const v = message.value || {};
        if (permShell && v.shellPerm) permShell.value = v.shellPerm;
        if (permEdit && v.editPerm) permEdit.value = v.editPerm;
        if (mcpConfig && typeof v.mcpConfig === 'string') mcpConfig.value = v.mcpConfig;
        if (sysPrompt && typeof v.sysPrompt === 'string') sysPrompt.value = v.sysPrompt;
        if (historyLimit && v.historyLimit) historyLimit.value = v.historyLimit;
        if (contextWindow && v.contextWindow) contextWindow.value = v.contextWindow;
        if (mcpEnabled && typeof v.mcpEnabled === 'boolean') mcpEnabled.checked = v.mcpEnabled;
        if (apiKeyStatus) {
          apiKeyStatus.textContent = v.hasApiKey ? 'API key is stored securely in VS Code' : 'No API key stored';
        }
        if (llmApiKey) llmApiKey.value = '';
        break;
      }
      case 'api-key-cleared': {
        if (apiKeyStatus) apiKeyStatus.textContent = 'No API key stored';
        if (llmApiKey) llmApiKey.value = '';
        break;
      }
    }
  });

  // Tell extension host that webview boot completed
  vscode.postMessage({ type: 'webview-ready' });

  if (!onboardingDismissed) {
    renderOnboardingWelcome();
  }
  updatePromptTokenCount();

  // Request models after listener is ready so we don't miss the response
  vscode.postMessage({ type: 'get-models' });
  // Retry after 1.5s in case server wasn't ready (e.g. LM Studio / Node just started)
  setTimeout(function () {
    vscode.postMessage({ type: 'get-models' });
  }, 1500);

  // Auto-add currently active editor file to context on startup (can remove with x)
  vscode.postMessage({ type: 'get-active-file' });
})();
