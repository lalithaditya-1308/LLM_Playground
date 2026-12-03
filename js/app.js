/**
 * GroqCloud Playground Replica — Main UI Controller
 */
(function () {
  const DEFAULT_PARAMS = {
    temperature: 1,
    maxCompletionTokens: 1024,
    topP: 1,
    stream: true,
    jsonMode: false,
    reasoningFormat: 'parsed',
    stop: [],
    seed: ''
  };

  const state = {
    activeView: 'playground',
    activeInspectorTab: 'parameters',
    modelId: window.GroqModels[0].id,
    systemPrompt: 'You are a helpful assistant.',
    composerRole: 'user',
    messages: [], // { id, role, content, analysis?, metrics?, streaming?, expandedAnalysis? }
    selectedAnalysisMessageId: null,
    params: { ...DEFAULT_PARAMS, stop: [] },
    isStreaming: false,
    abortController: null,
    codeLang: 'curl',
    editingMessageId: null
  };

  // Shortcuts for DOM lookups
  const $ = (id) => document.getElementById(id);

  function uid() {
    return 'msg_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    $('toastContainer').appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  // ============================================================================
  // Safe Markdown + <think> Block Renderer
  // ============================================================================
  function renderMarkdown(rawText) {
    if (!rawText) return '';

    let text = String(rawText);
    let thinkHtml = '';

    // Extract complete or in-progress <think>...</think> block
    const completeThink = text.match(/<think>([\s\S]*?)<\/think>/i);
    if (completeThink) {
      const thought = completeThink[1].trim();
      text = text.replace(completeThink[0], '').trim();
      thinkHtml = `
        <details class="think-block">
          <summary>Thought Process (Reasoning Trace)</summary>
          <div class="think-content">${escapeHtml(thought)}</div>
        </details>
      `;
    } else if (text.startsWith('<think>')) {
      const partialThought = text.replace(/^<think>/i, '').trim();
      thinkHtml = `
        <details class="think-block" open>
          <summary>Thinking...</summary>
          <div class="think-content">${escapeHtml(partialThought)}</div>
        </details>
      `;
      return thinkHtml;
    }

    // Protect fenced code blocks first
    const codeBlocks = [];
    text = text.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || 'text', code: code.replace(/\n$/, '') });
      return `__CODE_BLOCK_${idx}__`;
    });

    let safe = escapeHtml(text);

    // Inline code
    safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    // Bold & Italic
    safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    // Headings
    safe = safe.replace(/^### (.+)$/gm, '<h4>$1</h4>');
    safe = safe.replace(/^## (.+)$/gm, '<h3>$1</h3>');
    safe = safe.replace(/^# (.+)$/gm, '<h2>$1</h2>');

    // Paragraphs and simple lists
    const blocks = safe.split(/\n{2,}/).map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^__CODE_BLOCK_\d+__$/.test(trimmed)) return trimmed;
      if (/^<h[2-4]>/.test(trimmed)) return trimmed;

      const lines = trimmed.split('\n');
      if (lines.every((l) => /^[-*] /.test(l.trim()))) {
        const items = lines.map((l) => `<li>${l.trim().replace(/^[-*] /, '')}</li>`).join('');
        return `<ul>${items}</ul>`;
      }
      if (lines.every((l) => /^\d+\. /.test(l.trim()))) {
        const items = lines.map((l) => `<li>${l.trim().replace(/^\d+\. /, '')}</li>`).join('');
        return `<ol>${items}</ol>`;
      }
      return `<p>${lines.join('<br>')}</p>`;
    });

    let html = blocks.join('\n');

    // Restore fenced code blocks with copy button
    html = html.replace(/__CODE_BLOCK_(\d+)__/g, (_, idxStr) => {
      const block = codeBlocks[Number(idxStr)];
      const encoded = encodeURIComponent(block.code);
      return `
        <div class="code-block-wrap">
          <button class="code-copy-mini" data-copy-code="${encoded}" type="button">Copy</button>
          <pre><code class="lang-${escapeHtml(block.lang)}">${escapeHtml(block.code)}</code></pre>
        </div>
      `;
    });

    return thinkHtml + html;
  }

  // ============================================================================
  // View & Navigation
  // ============================================================================
  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });

    const titles = {
      playground: 'Playground',
      models: 'Models',
      apikeys: 'API Keys',
      analyzer: 'Prompt Analysis Lab'
    };
    $('topbarTitle').textContent = titles[viewName] || 'Playground';

    if (viewName === 'models') renderModelsCatalog();
    if (viewName === 'apikeys') syncApiKeyUI();
    if (viewName === 'analyzer') renderPromptLab();
  }

  function switchInspectorTab(tabName) {
    state.activeInspectorTab = tabName;
    document.querySelectorAll('.inspector-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    $('tab-parameters').classList.toggle('active', tabName === 'parameters');
    $('tab-analysis').classList.toggle('active', tabName === 'analysis');
  }

  // ============================================================================
  // API Key Status & Modal
  // ============================================================================
  function syncApiKeyUI() {
    const key = window.GroqClient.getApiKey();
    const demo = window.GroqClient.isDemoMode();

    const headerBtn = $('apiKeyHeaderBtn');
    const headerLabel = $('apiKeyHeaderLabel');
    const navDot = $('navKeyDot');
    const banner = $('apiKeyBanner');
    const pagePill = $('keyPageStatusPill');

    headerBtn.classList.remove('missing', 'connected', 'demo');
    navDot.classList.remove('missing', 'connected', 'demo');
    pagePill.classList.remove('missing', 'connected', 'demo');

    if (key) {
      const masked = `${key.slice(0, 7)}...${key.slice(-4)}`;
      headerBtn.classList.add('connected');
      headerLabel.textContent = `Key: ${masked}`;
      navDot.classList.add('connected');
      banner.hidden = true;
      pagePill.classList.add('connected');
      pagePill.textContent = 'Connected';
    } else if (demo) {
      headerBtn.classList.add('demo');
      headerLabel.textContent = 'Demo Simulation';
      navDot.classList.add('demo');
      banner.hidden = true;
      pagePill.classList.add('demo');
      pagePill.textContent = 'Demo Mode Active';
    } else {
      headerBtn.classList.add('missing');
      headerLabel.textContent = 'API Key Required';
      navDot.classList.add('missing');
      banner.hidden = false;
      pagePill.classList.add('missing');
      pagePill.textContent = 'Not Configured';
    }

    $('pageApiKeyInput').value = key;
    $('pageDemoModeToggle').checked = demo;
  }

  function openApiKeyModal(feedbackMsg = '', feedbackType = 'info') {
    $('modalApiKeyInput').value = window.GroqClient.getApiKey();
    $('modalDemoModeCheck').checked = window.GroqClient.isDemoMode();
    const fb = $('modalKeyFeedback');
    fb.textContent = feedbackMsg;
    fb.className = `key-feedback ${feedbackType}`;
    $('apiKeyModal').hidden = false;
    setTimeout(() => $('modalApiKeyInput').focus(), 40);
  }

  function closeApiKeyModal() {
    $('apiKeyModal').hidden = true;
  }

  async function handleSaveKey(source) {
    const input = source === 'modal' ? $('modalApiKeyInput') : $('pageApiKeyInput');
    const feedback = source === 'modal' ? $('modalKeyFeedback') : $('pageKeyFeedback');
    const btn = source === 'modal' ? $('modalSaveKeyBtn') : $('pageSaveKeyBtn');
    const demoCheck = source === 'modal' ? $('modalDemoModeCheck') : $('pageDemoModeToggle');

    const keyVal = input.value.trim();
    window.GroqClient.setDemoMode(demoCheck.checked);

    if (!keyVal) {
      window.GroqClient.setApiKey('');
      syncApiKeyUI();
      if (demoCheck.checked) {
        feedback.textContent = 'Demo Simulation Mode enabled (no live API key stored).';
        feedback.className = 'key-feedback ok';
        showToast('Demo Simulation Mode enabled', 'success');
        if (source === 'modal') closeApiKeyModal();
      } else {
        feedback.textContent = 'API key cleared. Enter a gsk_... key or enable Demo Mode.';
        feedback.className = 'key-feedback err';
      }
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Verifying...';
    feedback.textContent = 'Checking key against api.groq.com/openai/v1/models...';
    feedback.className = 'key-feedback info';

    const result = await window.GroqClient.verifyApiKey(keyVal);
    btn.disabled = false;
    btn.textContent = 'Save & Verify';

    if (result.ok) {
      window.GroqClient.setApiKey(keyVal);
      syncApiKeyUI();
      feedback.textContent = `Verified! Key active (${result.modelCount} Groq models accessible).`;
      feedback.className = 'key-feedback ok';
      showToast('Groq API Key verified and saved', 'success');
      if (source === 'modal') setTimeout(closeApiKeyModal, 450);
    } else {
      // Allow saving if format starts with gsk_ and it's a network/CORS failure, but show clear notice
      if (keyVal.startsWith('gsk_') && result.error.includes('Network error')) {
        window.GroqClient.setApiKey(keyVal);
        syncApiKeyUI();
        feedback.textContent = `Saved locally (${result.error})`;
        feedback.className = 'key-feedback info';
        showToast('API key saved locally', 'info');
      } else {
        feedback.textContent = result.error;
        feedback.className = 'key-feedback err';
      }
    }
  }

  // ============================================================================
  // Model Picker & Catalog
  // ============================================================================
  function getSelectedModel() {
    return window.GroqModels.find((m) => m.id === state.modelId) || window.GroqModels[0];
  }

  function selectModel(modelId) {
    state.modelId = modelId;
    const m = getSelectedModel();
    $('selectedModelProvider').textContent = m.provider;
    $('selectedModelName').textContent = m.id;
    $('selectedModelCtx').textContent = `${Math.round(m.contextWindow / 1024)}k`;

    // Sync maxCompletionTokens slider ceiling
    const maxCap = Math.min(m.maxCompletion, 131072);
    $('paramMaxTokens').max = maxCap;
    $('paramMaxTokensNum').max = maxCap;
    if (state.params.maxCompletionTokens > maxCap) {
      state.params.maxCompletionTokens = maxCap;
      $('paramMaxTokens').value = maxCap;
      $('paramMaxTokensNum').value = maxCap;
    }

    $('reasoningFormatGroup').hidden = !m.reasoning;

    $('paramModelSummary').innerHTML = `
      <div class="pms-title">${escapeHtml(m.id)}</div>
      <div class="pms-stats">
        <span>${escapeHtml(m.developer)}</span>
        <span>•</span>
        <span>${m.contextWindow.toLocaleString()} ctx</span>
        <span>•</span>
        <span>~${m.typicalSpeed} T/s</span>
      </div>
    `;

    renderModelDropdown($('modelSearchInput').value);
    $('modelDropdown').hidden = true;
    $('modelPickerTrigger').setAttribute('aria-expanded', 'false');
  }

  function renderModelDropdown(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const list = $('modelList');
    const filtered = window.GroqModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.developer.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      list.innerHTML = `<div style="padding:14px;text-align:center;color:var(--text-muted);font-size:12.5px;">No matching models found.</div>`;
      return;
    }

    list.innerHTML = filtered
      .map(
        (m) => `
      <button class="model-option ${m.id === state.modelId ? 'selected' : ''}" data-model-id="${escapeHtml(m.id)}" type="button">
        <div class="model-option-top">
          <span class="model-option-id">${escapeHtml(m.id)}</span>
          <span class="model-speed-tag">~${m.typicalSpeed} T/s</span>
        </div>
        <div class="model-option-meta">
          <span>${escapeHtml(m.developer)}</span>
          <span>•</span>
          <span>${Math.round(m.contextWindow / 1024)}k context</span>
          ${m.reasoning ? '<span>• Reasoning</span>' : ''}
        </div>
      </button>
    `
      )
      .join('');
  }

  function renderModelsCatalog() {
    const q = ($('catalogSearchInput').value || '').trim().toLowerCase();
    const filtered = window.GroqModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.developer.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
    );

    $('modelsCatalogGrid').innerHTML = filtered
      .map(
        (m) => `
      <div class="model-card">
        <div>
          <div class="model-card-top">
            <span class="model-provider-badge">${escapeHtml(m.provider)}</span>
            <span class="model-speed-tag">~${m.typicalSpeed} T/s</span>
          </div>
          <div class="model-card-id">${escapeHtml(m.id)}</div>
          <p class="model-card-desc">${escapeHtml(m.description)}</p>
        </div>
        <div>
          <div class="model-card-specs">
            <span>Context: ${m.contextWindow.toLocaleString()}</span>
            <span>Max Out: ${m.maxCompletion.toLocaleString()}</span>
            ${m.reasoning ? '<span>• CoT Reasoning</span>' : ''}
          </div>
          <div style="margin-top:12px;">
            <button class="btn ${m.id === state.modelId ? 'btn-secondary' : 'btn-primary'} btn-sm btn-full catalog-use-btn" data-model-id="${escapeHtml(m.id)}" type="button">
              ${m.id === state.modelId ? 'Selected in Playground' : 'Open in Playground'}
            </button>
          </div>
        </div>
      </div>
    `
      )
      .join('');
  }

  // ============================================================================
  // Presets & Starters
  // ============================================================================
  function renderPresetsAndStarters() {
    $('presetsDropdown').innerHTML = window.PromptPresets.map(
      (p) => `
      <button class="preset-item" data-preset-id="${escapeHtml(p.id)}" type="button">
        <span class="preset-item-title">
          <span>${escapeHtml(p.title)}</span>
          <span class="preset-item-tag">${escapeHtml(p.tag)}</span>
        </span>
        <span class="preset-item-desc">${escapeHtml(p.desc)}</span>
      </button>
    `
    ).join('');

    $('quickStarters').innerHTML = window.PromptPresets.map(
      (p) => `
      <button class="starter-card" data-preset-id="${escapeHtml(p.id)}" type="button">
        <span class="starter-tag">${escapeHtml(p.tag)}</span>
        <span class="starter-title">${escapeHtml(p.title)}</span>
        <span class="starter-preview">${escapeHtml(p.prompt)}</span>
      </button>
    `
    ).join('');
  }

  function loadPreset(presetId) {
    const preset = window.PromptPresets.find((p) => p.id === presetId);
    if (!preset) return;
    state.systemPrompt = preset.system;
    $('systemPromptInput').value = preset.system;
    updateSystemMeta();

    state.params.jsonMode = Boolean(preset.jsonMode);
    $('paramJsonMode').checked = state.params.jsonMode;

    $('promptInput').value = preset.prompt;
    autoResizeTextarea($('promptInput'));
    updateComposerTokenEst();
    $('presetsDropdown').hidden = true;
    $('promptInput').focus();
    showToast(`Loaded "${preset.title}" — click Submit to run & analyze`, 'info');
  }

  // ============================================================================
  // Messages Thread & Prompt Analysis Rendering
  // ============================================================================
  function updateSystemMeta() {
    const txt = $('systemPromptInput').value;
    state.systemPrompt = txt;
    const tok = window.PromptAnalyzer.estimateTokens(txt);
    $('systemTokenCount').textContent = `~${tok} tokens`;
    $('systemPreview').textContent = txt.trim() ? txt.trim().slice(0, 70) : 'Empty';
  }

  function updateComposerTokenEst() {
    const txt = $('promptInput').value;
    const tok = window.PromptAnalyzer.estimateTokens(txt);
    $('composerTokenEst').textContent = `~${tok} tokens`;
  }

  function renderMessages() {
    const listEl = $('messagesList');
    const emptyEl = $('emptyState');

    if (state.messages.length === 0) {
      emptyEl.hidden = false;
      listEl.innerHTML = '';
      return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = state.messages
      .map((msg) => {
        const isUser = msg.role === 'user';
        const isEditing = state.editingMessageId === msg.id;
        const isSelectedForAnalysis = isUser && state.selectedAnalysisMessageId === msg.id;

        let bodyHtml = '';
        if (isEditing) {
          bodyHtml = `
            <textarea class="msg-edit-area" id="editArea-${msg.id}">${escapeHtml(msg.content)}</textarea>
            <div class="msg-edit-controls">
              <button class="btn btn-ghost btn-sm" data-cancel-edit="${msg.id}" type="button">Cancel</button>
              <button class="btn btn-primary btn-sm" data-save-edit="${msg.id}" type="button">Save</button>
            </div>
          `;
        } else if (isUser) {
          bodyHtml = `<div class="message-body" style="white-space:pre-wrap;">${escapeHtml(msg.content)}</div>`;
        } else {
          bodyHtml = `<div class="message-body ${msg.streaming ? 'streaming-cursor' : ''}">${renderMarkdown(msg.content)}</div>`;
        }

        // Inline Prompt Analysis Bar for released user prompts
        let analysisBarHtml = '';
        if (isUser && msg.analysis) {
          const a = msg.analysis;
          const secondaryHtml = a.secondaryTags
            .slice(0, 3)
            .map((t) => `<span class="secondary-tag">${escapeHtml(t)}</span>`)
            .join('');
          analysisBarHtml = `
            <div class="inline-analysis-bar">
              <div class="inline-analysis-summary">
                <div class="inline-analysis-left">
                  <span class="technique-pill ${escapeHtml(a.techniqueClass)}">
                    <span>⚡ ${escapeHtml(a.primaryTechnique)}</span>
                    <span>(${a.confidence}%)</span>
                  </span>
                  ${secondaryHtml}
                  <span class="score-mini">Score: ${a.score}/100</span>
                </div>
                <button class="inspect-analysis-btn" data-inspect-msg="${msg.id}" type="button">
                  Inspect Analysis →
                </button>
              </div>
              <div class="inline-analysis-explain">${escapeHtml(a.explanation)}</div>
            </div>
          `;
        }

        // Telemetry Bar for assistant responses
        let telemetryHtml = '';
        if (!isUser && msg.metrics) {
          const m = msg.metrics;
          telemetryHtml = `
            <div class="telemetry-bar">
              <span class="telemetry-speed">⚡ ${m.tokensPerSec.toFixed(1)} T/s</span>
              <span>TTFT: ${m.ttft.toFixed(2)}s</span>
              <span>Total: ${m.totalTime.toFixed(2)}s</span>
              <span>Tokens: ${m.promptTokens} in · ${m.completionTokens} out (${m.totalTokens} total)</span>
              ${m.simulated ? '<span style="color:var(--blue)">[Simulated Demo]</span>' : ''}
            </div>
          `;
        }

        return `
          <article class="message-card ${isUser ? 'user-msg' : 'assistant-msg'} ${isSelectedForAnalysis ? 'selected-analysis' : ''}" data-msg-id="${msg.id}">
            <div class="message-header">
              <div class="message-header-left">
                <button class="role-badge ${msg.role} clickable" data-toggle-role="${msg.id}" type="button" title="Click to switch role">${msg.role.toUpperCase()}</button>
                ${msg.modelId ? `<span class="token-est">${escapeHtml(msg.modelId)}</span>` : ''}
              </div>
              <div class="message-actions">
                <button class="msg-action-btn" data-copy-msg="${msg.id}" type="button">Copy</button>
                <button class="msg-action-btn" data-edit-msg="${msg.id}" type="button">Edit</button>
                ${!isUser ? `<button class="msg-action-btn" data-regen-msg="${msg.id}" type="button">Regenerate</button>` : ''}
                <button class="msg-action-btn" data-delete-msg="${msg.id}" type="button">Delete</button>
              </div>
            </div>
            ${bodyHtml}
            ${analysisBarHtml}
            ${telemetryHtml}
          </article>
        `;
      })
      .join('');

    const scroller = $('messagesScroll');
    scroller.scrollTop = scroller.scrollHeight;
  }

  function renderPromptAnalysisPanel(analysis) {
    const panel = $('promptAnalysisPanel');
    const badge = $('analysisTabBadge');

    if (!analysis) {
      badge.textContent = 'Ready';
      badge.classList.remove('has-data');
      panel.innerHTML = `
        <div class="analysis-empty">
          <div class="analysis-empty-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
          </div>
          <h3>No Prompt Released Yet</h3>
          <p>Submit a prompt in the Playground to automatically inspect its prompting strategy (<strong>Zero-Shot</strong>, <strong>One-Shot</strong>, <strong>Few-Shot</strong>, <strong>Chain-of-Thought</strong>, <strong>Role-Guided</strong>, etc.), token footprint, and optimization suggestions.</p>
        </div>
      `;
      return;
    }

    badge.textContent = analysis.primaryTechnique;
    badge.classList.add('has-data');

    const tagsHtml = analysis.secondaryTags
      .map((t) => `<span class="secondary-tag">${escapeHtml(t)}</span>`)
      .join('');

    const anatomyItems = [
      { label: 'Role / Persona Framing', ok: analysis.anatomy.persona, note: analysis.anatomy.persona ? 'Active' : 'Generic' },
      { label: 'In-Context Examples', ok: analysis.anatomy.examples, note: `${analysis.anatomy.examplesCount} detected` },
      { label: 'Chain-of-Thought Cues', ok: analysis.anatomy.cot, note: analysis.anatomy.cot ? 'Detected' : 'None' },
      { label: 'Output Format Spec', ok: analysis.anatomy.structuredOutput, note: analysis.anatomy.structuredOutput ? 'Specified' : 'Freeform' },
      { label: 'Delimiters / Context Tags', ok: analysis.anatomy.delimiters, note: analysis.anatomy.delimiters ? 'Present' : 'None' },
      { label: 'Explicit Constraints', ok: analysis.anatomy.constraints, note: analysis.anatomy.constraints ? 'Present' : 'None' }
    ];

    const anatomyHtml = anatomyItems
      .map(
        (item) => `
      <div class="anatomy-row">
        <span>${escapeHtml(item.label)}</span>
        <span class="anatomy-status ${item.ok ? 'yes' : 'no'}">${escapeHtml(item.note)}</span>
      </div>
    `
      )
      .join('');

    const recsHtml = analysis.recommendations
      .map((r) => `<li>${escapeHtml(r)}</li>`)
      .join('');

    panel.innerHTML = `
      <div class="analysis-section">
        <div class="analysis-hero-top">
          <div>
            <span class="analysis-kicker">Detected Strategy</span>
            <h3 class="analysis-primary-title">${escapeHtml(analysis.primaryTechnique)}</h3>
          </div>
          <span class="confidence-badge">${analysis.confidence}% conf</span>
        </div>
        <p class="analysis-summary-text">${escapeHtml(analysis.explanation)}</p>
        <div class="analysis-tags-wrap">${tagsHtml}</div>
      </div>

      <div class="analysis-section">
        <div class="score-row">
          <span class="analysis-kicker" style="margin:0;">Prompt Clarity &amp; Structure</span>
          <strong class="mono">${analysis.score}/100 · ${escapeHtml(analysis.scoreTier)}</strong>
        </div>
        <div class="score-bar-track">
          <div class="score-bar-fill" style="width:${analysis.score}%"></div>
        </div>
      </div>

      <div class="analysis-section">
        <span class="analysis-kicker">Prompt Anatomy</span>
        <div class="anatomy-list">${anatomyHtml}</div>
      </div>

      <div class="analysis-section">
        <span class="analysis-kicker">Token &amp; Context Footprint</span>
        <div class="metrics-grid">
          <div class="metric-box">
            <span class="metric-label">Prompt Tokens</span>
            <span class="metric-val">~${analysis.metrics.promptTokens}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Total Input</span>
            <span class="metric-val">~${analysis.metrics.totalInputTokens}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Words / Chars</span>
            <span class="metric-val">${analysis.metrics.wordCount} / ${analysis.metrics.charCount}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Context Used</span>
            <span class="metric-val">${analysis.metrics.contextPct}%</span>
          </div>
        </div>
      </div>

      <div class="analysis-section">
        <span class="analysis-kicker">Optimization Suggestions</span>
        <ul class="rec-list">${recsHtml}</ul>
      </div>
    `;
  }

  function renderPromptLab() {
    const analyzedPrompts = state.messages.filter((m) => m.role === 'user' && m.analysis);
    const grid = $('promptLabGrid');

    if (analyzedPrompts.length === 0) {
      grid.innerHTML = `
        <div class="card" style="text-align:center;padding:40px 20px;">
          <h3 style="margin:0 0 6px;">No Prompts Released in This Session</h3>
          <p class="muted">Submit one or more prompts in the Playground to inspect and compare Zero-Shot, One-Shot, Few-Shot, and CoT prompt analyses here.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = [...analyzedPrompts]
      .reverse()
      .map((m, idx) => {
        const a = m.analysis;
        return `
        <div class="lab-item">
          <div class="lab-item-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="technique-pill ${escapeHtml(a.techniqueClass)}">${escapeHtml(a.primaryTechnique)}</span>
              ${a.secondaryTags.map((t) => `<span class="secondary-tag">${escapeHtml(t)}</span>`).join('')}
            </div>
            <span class="mono" style="font-size:12px;color:var(--text-secondary);">Score ${a.score}/100 · ~${a.metrics.promptTokens} tokens · Prompt #${analyzedPrompts.length - idx}</span>
          </div>
          <div class="lab-prompt-text">${escapeHtml(m.content)}</div>
          <p class="muted" style="font-size:12.5px;">${escapeHtml(a.explanation)}</p>
        </div>
      `;
      })
      .join('');
  }

  // ============================================================================
  // Prompt Release & Completion Execution
  // ============================================================================
  async function handleSubmitPrompt() {
    if (state.isStreaming) return;

    const rawText = $('promptInput').value.trim();
    const hasMessages = state.messages.length > 0;

    if (!rawText && !hasMessages) {
      showToast('Enter a prompt before submitting.', 'error');
      $('promptInput').focus();
      return;
    }

    // Enforce API Key requirement cleanly before releasing
    if (!window.GroqClient.hasExecutionAccess()) {
      openApiKeyModal('A Groq API Key is required to submit prompts. Paste your gsk_... key or enable Demo Simulation Mode.', 'err');
      return;
    }

    const model = getSelectedModel();

    if (rawText) {
      const priorHistory = [...state.messages];
      const analysis = window.PromptAnalyzer.analyzePrompt({
        prompt: rawText,
        systemPrompt: state.systemPrompt,
        history: priorHistory,
        jsonMode: state.params.jsonMode,
        modelContextWindow: model.contextWindow
      });

      const userMsg = {
        id: uid(),
        role: 'user',
        content: rawText,
        analysis
      };

      state.messages.push(userMsg);
      state.selectedAnalysisMessageId = userMsg.id;
      renderPromptAnalysisPanel(analysis);
      switchInspectorTab('analysis');

      $('promptInput').value = '';
      autoResizeTextarea($('promptInput'));
      updateComposerTokenEst();
    } else {
      // Re-analyze last user message if submitting existing messages
      const lastUser = [...state.messages].reverse().find((m) => m.role === 'user');
      if (lastUser) {
        const idx = state.messages.indexOf(lastUser);
        lastUser.analysis = window.PromptAnalyzer.analyzePrompt({
          prompt: lastUser.content,
          systemPrompt: state.systemPrompt,
          history: state.messages.slice(0, idx),
          jsonMode: state.params.jsonMode,
          modelContextWindow: model.contextWindow
        });
        state.selectedAnalysisMessageId = lastUser.id;
        renderPromptAnalysisPanel(lastUser.analysis);
        switchInspectorTab('analysis');
      }
    }

    await executeCompletion();
  }

  async function executeCompletion() {
    const assistantMsg = {
      id: uid(),
      role: 'assistant',
      content: '',
      modelId: state.modelId,
      streaming: true,
      metrics: null
    };
    state.messages.push(assistantMsg);
    state.isStreaming = true;
    state.abortController = new AbortController();

    $('submitBtn').disabled = true;
    $('stopBtn').hidden = false;
    renderMessages();

    try {
      const requestState = {
        modelId: state.modelId,
        systemPrompt: state.systemPrompt,
        messages: state.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
        params: state.params
      };

      await window.GroqClient.runCompletion({
        state: requestState,
        signal: state.abortController.signal,
        onToken: (text) => {
          assistantMsg.content = text;
          renderMessages();
        },
        onComplete: ({ content, metrics }) => {
          assistantMsg.content = content;
          assistantMsg.streaming = false;
          assistantMsg.metrics = metrics;
          renderMessages();
        }
      });
    } catch (err) {
      if (err.name === 'AbortError') {
        assistantMsg.streaming = false;
        if (!assistantMsg.content) assistantMsg.content = '*[Generation stopped]*';
        renderMessages();
        showToast('Generation stopped', 'info');
      } else if (err.code === 'API_KEY_REQUIRED') {
        state.messages.pop();
        renderMessages();
        openApiKeyModal('Groq API key required.', 'err');
      } else {
        assistantMsg.streaming = false;
        assistantMsg.content = `**Error:** ${err.message}`;
        renderMessages();
        showToast(err.message, 'error');
      }
    } finally {
      state.isStreaming = false;
      state.abortController = null;
      $('submitBtn').disabled = false;
      $('stopBtn').hidden = true;
    }
  }

  function handleAddManualMessage() {
    const text = $('promptInput').value.trim();
    if (!text) {
      showToast('Type a message to add to the conversation.', 'info');
      return;
    }

    const model = getSelectedModel();
    const role = state.composerRole;
    const msg = {
      id: uid(),
      role,
      content: text
    };

    if (role === 'user') {
      msg.analysis = window.PromptAnalyzer.analyzePrompt({
        prompt: text,
        systemPrompt: state.systemPrompt,
        history: state.messages,
        jsonMode: state.params.jsonMode,
        modelContextWindow: model.contextWindow
      });
      state.selectedAnalysisMessageId = msg.id;
      renderPromptAnalysisPanel(msg.analysis);
    }

    state.messages.push(msg);
    $('promptInput').value = '';
    autoResizeTextarea($('promptInput'));
    updateComposerTokenEst();

    // Toggle composer role for convenient Few-Shot turn authoring
    state.composerRole = role === 'user' ? 'assistant' : 'user';
    updateComposerRoleBadge();
    renderMessages();
  }

  function updateComposerRoleBadge() {
    const btn = $('composerRoleBtn');
    btn.className = `role-badge ${state.composerRole} clickable`;
    btn.textContent = state.composerRole.toUpperCase();
  }

  // ============================================================================
  // View Code Modal
  // ============================================================================
  function generateCodeSnippet(lang) {
    const payload = window.GroqClient.buildPayload({
      modelId: state.modelId,
      systemPrompt: state.systemPrompt,
      messages: state.messages.map((m) => ({ role: m.role, content: m.content })),
      params: state.params
    });

    if (payload.messages.length === 0 || (payload.messages.length === 1 && payload.messages[0].role === 'system')) {
      payload.messages.push({ role: 'user', content: $('promptInput').value.trim() || 'Explain why Groq LPU inference is fast.' });
    }

    const jsonBody = JSON.stringify(payload, null, 2);

    if (lang === 'curl') {
      return `curl -X POST "https://api.groq.com/openai/v1/chat/completions" \\
  -H "Authorization: Bearer \${GROQ_API_KEY}" \\
  -H "Content-Type: application/json" \\
  -d '${jsonBody.replace(/'/g, `'\\''`)}'`;
    }

    if (lang === 'python') {
      const pyOpts = [
        `    model="${payload.model}",`,
        `    messages=${JSON.stringify(payload.messages, null, 4).replace(/\n/g, '\n    ')},`,
        `    temperature=${payload.temperature},`,
        `    max_completion_tokens=${payload.max_completion_tokens},`,
        `    top_p=${payload.top_p},`,
        `    stream=${payload.stream ? 'True' : 'False'},`
      ];
      if (payload.response_format) pyOpts.push(`    response_format={"type": "json_object"},`);
      if (payload.stop) pyOpts.push(`    stop=${JSON.stringify(payload.stop)},`);
      if (payload.seed !== undefined) pyOpts.push(`    seed=${payload.seed},`);

      return `import os
from groq import Groq

client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

completion = client.chat.completions.create(
${pyOpts.join('\n')}
)

${payload.stream ? `for chunk in completion:
    print(chunk.choices[0].delta.content or "", end="")` : `print(completion.choices[0].message.content)`}`;
    }

    // javascript
    return `import Groq from "groq-sdk";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

async function main() {
  const completion = await groq.chat.completions.create(${jsonBody.replace(/\n/g, '\n  ')});

${payload.stream ? `  for await (const chunk of completion) {
    process.stdout.write(chunk.choices[0]?.delta?.content || "");
  }` : `  console.log(completion.choices[0]?.message?.content || "");`}
}

main();`;
  }

  function openViewCodeModal() {
    $('generatedCodeOutput').textContent = generateCodeSnippet(state.codeLang);
    $('viewCodeModal').hidden = false;
  }

  // ============================================================================
  // Parameters Sync
  // ============================================================================
  function bindRangeAndNumber(rangeId, numId, paramKey, parser = parseFloat) {
    const rangeEl = $(rangeId);
    const numEl = $(numId);

    rangeEl.addEventListener('input', () => {
      const val = parser(rangeEl.value);
      state.params[paramKey] = val;
      numEl.value = val;
    });

    numEl.addEventListener('change', () => {
      let val = parser(numEl.value);
      const min = parser(rangeEl.min);
      const max = parser(rangeEl.max);
      if (Number.isNaN(val)) val = state.params[paramKey];
      val = Math.max(min, Math.min(max, val));
      state.params[paramKey] = val;
      numEl.value = val;
      rangeEl.value = val;
    });
  }

  function renderStopTags() {
    $('stopTagsList').innerHTML = state.params.stop
      .map(
        (seq, idx) => `
      <span class="stop-tag">
        <span>${escapeHtml(seq)}</span>
        <button data-remove-stop="${idx}" type="button" title="Remove">&times;</button>
      </span>
    `
      )
      .join('');
  }

  function autoResizeTextarea(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(200, Math.max(44, el.scrollHeight)) + 'px';
  }

  // ============================================================================
  // Event Wiring & Bootstrap
  // ============================================================================
  function init() {
    // Navigation rail
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    $('brandBtn').addEventListener('click', () => switchView('playground'));
    $('collapseRailBtn').addEventListener('click', () => {
      $('navRail').classList.toggle('collapsed');
    });

    // Theme toggle
    $('themeToggleBtn').addEventListener('click', () => {
      const root = document.documentElement;
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      $('themeLabel').textContent = next === 'dark' ? 'Light Mode' : 'Dark Mode';
    });

    // Inspector tabs & mobile drawer
    document.querySelectorAll('.inspector-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchInspectorTab(btn.dataset.tab));
    });
    $('mobileInspectorBtn').addEventListener('click', () => {
      $('inspectorPane').classList.toggle('open');
    });

    // Model Picker
    $('modelPickerTrigger').addEventListener('click', (e) => {
      e.stopPropagation();
      const dd = $('modelDropdown');
      const willOpen = dd.hidden;
      dd.hidden = !willOpen;
      $('modelPickerTrigger').setAttribute('aria-expanded', String(willOpen));
      if (willOpen) {
        $('modelSearchInput').value = '';
        renderModelDropdown('');
        setTimeout(() => $('modelSearchInput').focus(), 20);
      }
    });
    $('modelSearchInput').addEventListener('input', (e) => renderModelDropdown(e.target.value));
    $('modelList').addEventListener('click', (e) => {
      const opt = e.target.closest('.model-option');
      if (opt) selectModel(opt.dataset.modelId);
    });
    $('catalogSearchInput').addEventListener('input', renderModelsCatalog);
    $('modelsCatalogGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.catalog-use-btn');
      if (btn) {
        selectModel(btn.dataset.modelId);
        switchView('playground');
      }
    });

    // Presets
    renderPresetsAndStarters();
    $('presetsBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('presetsDropdown').hidden = !$('presetsDropdown').hidden;
    });
    $('presetsDropdown').addEventListener('click', (e) => {
      const item = e.target.closest('.preset-item');
      if (item) loadPreset(item.dataset.presetId);
    });
    $('quickStarters').addEventListener('click', (e) => {
      const card = e.target.closest('.starter-card');
      if (card) loadPreset(card.dataset.presetId);
    });

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
      if (!$('modelPicker').contains(e.target)) {
        $('modelDropdown').hidden = true;
        $('modelPickerTrigger').setAttribute('aria-expanded', 'false');
      }
      if (!$('presetsWrap').contains(e.target)) {
        $('presetsDropdown').hidden = true;
      }
    });

    // System Prompt card
    $('systemToggleBtn').addEventListener('click', () => {
      $('systemCard').classList.toggle('collapsed');
    });
    $('systemPromptInput').addEventListener('input', updateSystemMeta);
    $('systemPresetSelect').addEventListener('change', (e) => {
      const key = e.target.value;
      if (key && window.SystemTemplates[key]) {
        $('systemPromptInput').value = window.SystemTemplates[key];
        updateSystemMeta();
      }
      e.target.value = '';
    });

    // Composer
    $('promptInput').addEventListener('input', () => {
      autoResizeTextarea($('promptInput'));
      updateComposerTokenEst();
    });
    $('promptInput').addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSubmitPrompt();
      }
    });
    $('composerRoleBtn').addEventListener('click', () => {
      state.composerRole = state.composerRole === 'user' ? 'assistant' : 'user';
      updateComposerRoleBadge();
    });
    $('addMessageBtn').addEventListener('click', handleAddManualMessage);
    $('submitBtn').addEventListener('click', handleSubmitPrompt);
    $('stopBtn').addEventListener('click', () => {
      if (state.abortController) state.abortController.abort();
    });

    // Clear Conversation
    $('clearChatBtn').addEventListener('click', () => {
      if (state.isStreaming && state.abortController) state.abortController.abort();
      state.messages = [];
      state.selectedAnalysisMessageId = null;
      renderMessages();
      renderPromptAnalysisPanel(null);
      showToast('Conversation cleared', 'info');
    });

    // Message Card Actions (delegated)
    $('messagesList').addEventListener('click', (e) => {
      const inspectBtn = e.target.closest('[data-inspect-msg]');
      if (inspectBtn) {
        const msg = state.messages.find((m) => m.id === inspectBtn.dataset.inspectMsg);
        if (msg && msg.analysis) {
          state.selectedAnalysisMessageId = msg.id;
          renderMessages();
          renderPromptAnalysisPanel(msg.analysis);
          switchInspectorTab('analysis');
          $('inspectorPane').classList.add('open');
        }
        return;
      }

      const copyCodeBtn = e.target.closest('[data-copy-code]');
      if (copyCodeBtn) {
        const code = decodeURIComponent(copyCodeBtn.dataset.copyCode);
        navigator.clipboard.writeText(code);
        copyCodeBtn.textContent = 'Copied!';
        setTimeout(() => (copyCodeBtn.textContent = 'Copy'), 1200);
        return;
      }

      const toggleRoleBtn = e.target.closest('[data-toggle-role]');
      if (toggleRoleBtn) {
        const msg = state.messages.find((m) => m.id === toggleRoleBtn.dataset.toggleRole);
        if (msg && !msg.streaming) {
          msg.role = msg.role === 'user' ? 'assistant' : 'user';
          if (msg.role === 'user' && !msg.analysis) {
            const idx = state.messages.indexOf(msg);
            msg.analysis = window.PromptAnalyzer.analyzePrompt({
              prompt: msg.content,
              systemPrompt: state.systemPrompt,
              history: state.messages.slice(0, idx),
              jsonMode: state.params.jsonMode,
              modelContextWindow: getSelectedModel().contextWindow
            });
          }
          renderMessages();
        }
        return;
      }

      const copyMsgBtn = e.target.closest('[data-copy-msg]');
      if (copyMsgBtn) {
        const msg = state.messages.find((m) => m.id === copyMsgBtn.dataset.copyMsg);
        if (msg) {
          navigator.clipboard.writeText(msg.content);
          showToast('Message copied to clipboard', 'success');
        }
        return;
      }

      const editMsgBtn = e.target.closest('[data-edit-msg]');
      if (editMsgBtn) {
        state.editingMessageId = editMsgBtn.dataset.editMsg;
        renderMessages();
        return;
      }

      const cancelEditBtn = e.target.closest('[data-cancel-edit]');
      if (cancelEditBtn) {
        state.editingMessageId = null;
        renderMessages();
        return;
      }

      const saveEditBtn = e.target.closest('[data-save-edit]');
      if (saveEditBtn) {
        const id = saveEditBtn.dataset.saveEdit;
        const msg = state.messages.find((m) => m.id === id);
        const area = $(`editArea-${id}`);
        if (msg && area) {
          msg.content = area.value;
          if (msg.role === 'user') {
            const idx = state.messages.indexOf(msg);
            msg.analysis = window.PromptAnalyzer.analyzePrompt({
              prompt: msg.content,
              systemPrompt: state.systemPrompt,
              history: state.messages.slice(0, idx),
              jsonMode: state.params.jsonMode,
              modelContextWindow: getSelectedModel().contextWindow
            });
            if (state.selectedAnalysisMessageId === msg.id) {
              renderPromptAnalysisPanel(msg.analysis);
            }
          }
        }
        state.editingMessageId = null;
        renderMessages();
        return;
      }

      const regenBtn = e.target.closest('[data-regen-msg]');
      if (regenBtn && !state.isStreaming) {
        const idx = state.messages.findIndex((m) => m.id === regenBtn.dataset.regenMsg);
        if (idx !== -1) {
          state.messages = state.messages.slice(0, idx);
          renderMessages();
          if (window.GroqClient.hasExecutionAccess()) {
            executeCompletion();
          } else {
            openApiKeyModal('Groq API key required to regenerate.', 'err');
          }
        }
        return;
      }

      const delBtn = e.target.closest('[data-delete-msg]');
      if (delBtn) {
        const id = delBtn.dataset.deleteMsg;
        state.messages = state.messages.filter((m) => m.id !== id);
        if (state.selectedAnalysisMessageId === id) {
          state.selectedAnalysisMessageId = null;
          renderPromptAnalysisPanel(null);
        }
        renderMessages();
      }
    });

    // Parameters controls
    bindRangeAndNumber('paramTemp', 'paramTempNum', 'temperature', parseFloat);
    bindRangeAndNumber('paramMaxTokens', 'paramMaxTokensNum', 'maxCompletionTokens', (v) => parseInt(v, 10));
    bindRangeAndNumber('paramTopP', 'paramTopPNum', 'topP', parseFloat);

    $('paramStream').addEventListener('change', (e) => (state.params.stream = e.target.checked));
    $('paramJsonMode').addEventListener('change', (e) => (state.params.jsonMode = e.target.checked));
    $('paramReasoningFormat').addEventListener('change', (e) => (state.params.reasoningFormat = e.target.value));
    $('paramSeed').addEventListener('input', (e) => (state.params.seed = e.target.value));

    $('paramStop').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = e.target.value;
        if (val && state.params.stop.length < 4 && !state.params.stop.includes(val)) {
          state.params.stop.push(val);
          e.target.value = '';
          renderStopTags();
        }
      }
    });
    $('stopTagsList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-stop]');
      if (btn) {
        state.params.stop.splice(Number(btn.dataset.removeStop), 1);
        renderStopTags();
      }
    });

    $('resetParamsBtn').addEventListener('click', () => {
      state.params = { ...DEFAULT_PARAMS, stop: [] };
      $('paramTemp').value = state.params.temperature;
      $('paramTempNum').value = state.params.temperature;
      $('paramMaxTokens').value = state.params.maxCompletionTokens;
      $('paramMaxTokensNum').value = state.params.maxCompletionTokens;
      $('paramTopP').value = state.params.topP;
      $('paramTopPNum').value = state.params.topP;
      $('paramStream').checked = state.params.stream;
      $('paramJsonMode').checked = state.params.jsonMode;
      $('paramReasoningFormat').value = state.params.reasoningFormat;
      $('paramSeed').value = '';
      renderStopTags();
      showToast('Parameters reset to defaults', 'info');
    });

    // API Key Modal & Page Controls
    $('apiKeyHeaderBtn').addEventListener('click', () => openApiKeyModal());
    $('bannerSetKeyBtn').addEventListener('click', () => openApiKeyModal());
    $('closeApiKeyModal').addEventListener('click', closeApiKeyModal);
    $('apiKeyModal').addEventListener('click', (e) => {
      if (e.target === $('apiKeyModal')) closeApiKeyModal();
    });
    $('modalToggleKeyVis').addEventListener('click', () => {
      const inp = $('modalApiKeyInput');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('modalToggleKeyVis').textContent = show ? 'Hide' : 'Show';
    });
    $('modalSaveKeyBtn').addEventListener('click', () => handleSaveKey('modal'));
    $('modalRemoveKeyBtn').addEventListener('click', () => {
      window.GroqClient.setApiKey('');
      $('modalApiKeyInput').value = '';
      syncApiKeyUI();
      $('modalKeyFeedback').textContent = 'Stored API key removed.';
      $('modalKeyFeedback').className = 'key-feedback info';
    });

    // API Keys Page Controls
    $('pageToggleKeyVisBtn').addEventListener('click', () => {
      const inp = $('pageApiKeyInput');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('pageToggleKeyVisBtn').textContent = show ? 'Hide' : 'Show';
    });
    $('pageSaveKeyBtn').addEventListener('click', () => handleSaveKey('page'));
    $('pageDemoModeToggle').addEventListener('change', (e) => {
      window.GroqClient.setDemoMode(e.target.checked);
      syncApiKeyUI();
      showToast(e.target.checked ? 'Demo Simulation Mode enabled' : 'Demo Simulation Mode disabled', 'info');
    });
    $('pageClearKeyBtn').addEventListener('click', () => {
      window.GroqClient.setApiKey('');
      syncApiKeyUI();
      $('pageKeyFeedback').textContent = 'API key removed from localStorage.';
      $('pageKeyFeedback').className = 'key-feedback info';
      showToast('API key removed', 'info');
    });

    // View Code Modal
    $('viewCodeBtn').addEventListener('click', openViewCodeModal);
    $('closeViewCodeModal').addEventListener('click', () => ($('viewCodeModal').hidden = true));
    $('viewCodeModal').addEventListener('click', (e) => {
      if (e.target === $('viewCodeModal')) $('viewCodeModal').hidden = true;
    });
    document.querySelectorAll('.code-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.codeLang = btn.dataset.lang;
        document.querySelectorAll('.code-tab').forEach((b) => b.classList.toggle('active', b === btn));
        $('generatedCodeOutput').textContent = generateCodeSnippet(state.codeLang);
      });
    });
    $('copyCodeBtn').addEventListener('click', () => {
      navigator.clipboard.writeText($('generatedCodeOutput').textContent);
      showToast('Code copied to clipboard', 'success');
    });

    // Initial state hydration
    selectModel(state.modelId);
    updateSystemMeta();
    updateComposerTokenEst();
    syncApiKeyUI();
    renderMessages();
    renderPromptAnalysisPanel(null);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
