const state = {
  health: null,
  traces: [],
  rows: [],
  selectedTraceId: null,
  suites: [],
  lastMarkdown: ''
};

const els = {
  connectionSummary: document.getElementById('connection-summary'),
  metricCount: document.getElementById('metric-count'),
  metricBranches: document.getElementById('metric-branches'),
  metricTtft: document.getElementById('metric-ttft'),
  metricCache: document.getElementById('metric-cache'),
  metricCost: document.getElementById('metric-cost'),
  traceSearch: document.getElementById('trace-search'),
  traceModelFilter: document.getElementById('trace-model-filter'),
  traceToolFilter: document.getElementById('trace-tool-filter'),
  traceList: document.getElementById('trace-list'),
  traceDetail: document.getElementById('trace-detail'),
  suiteSelect: document.getElementById('suite-select'),
  runBenchBtn: document.getElementById('run-bench-btn'),
  copyMdBtn: document.getElementById('copy-md-btn'),
  evalStatus: document.getElementById('eval-status'),
  evalSummaryGrid: document.getElementById('eval-summary-grid'),
  evalMatrixBody: document.getElementById('eval-matrix-body'),
  pgForm: document.getElementById('playground-form'),
  pgModel: document.getElementById('pg-model'),
  pgRegion: document.getElementById('pg-region'),
  pgPrev: document.getElementById('pg-prev'),
  pgInstructions: document.getElementById('pg-instructions'),
  pgPrompt: document.getElementById('pg-prompt'),
  pgStream: document.getElementById('pg-stream'),
  pgSubmitBtn: document.getElementById('pg-submit-btn'),
  pgOutput: document.getElementById('pg-output'),
  themeToggle: document.getElementById('theme-toggle'),
  openSettingsBtn: document.getElementById('open-settings-btn'),
  settingsDialog: document.getElementById('settings-dialog'),
  settingsKeyStatus: document.getElementById('settings-key-status'),
  settingsMockToggle: document.getElementById('settings-mock-toggle'),
  resetDemoBtn: document.getElementById('reset-demo-btn')
};

function initColorSchemeToggle() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const getSystemScheme = () =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  const getStoredScheme = () => {
    try {
      const value = localStorage.getItem('color-scheme');
      return value === 'light' || value === 'dark' ? value : null;
    } catch {
      return null;
    }
  };

  const applyScheme = (stored) => {
    meta.content = stored ?? 'light dark';
  };

  els.themeToggle.addEventListener('click', () => {
    const system = getSystemScheme();
    const rendered = getStoredScheme() ?? system;
    const target = rendered === 'dark' ? 'light' : 'dark';

    try {
      if (target === system) {
        localStorage.removeItem('color-scheme');
        applyScheme(null);
      } else {
        localStorage.setItem('color-scheme', target);
        applyScheme(target);
      }
    } catch {
      applyScheme(target);
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme') {
      applyScheme(getStoredScheme());
    }
  });
}

function initTabs() {
  const tabs = Array.from(document.querySelectorAll('.tablist [role="tab"]'));
  const panels = Array.from(document.querySelectorAll('.tabpanel[role="tabpanel"]'));

  const selectTab = (targetTab, { focus = false } = {}) => {
    for (const tab of tabs) {
      const active = tab === targetTab;
      tab.ariaSelected = String(active);
      tab.toggleAttribute('focusgroupstart', active);
      tab.tabIndex = active ? 0 : -1;
    }

    const panelId = targetTab.dataset.panel;
    for (const panel of panels) {
      const active = panel.id === panelId;
      if (active) {
        panel.removeAttribute('hidden');
        panel.tabIndex = 0;
      } else {
        panel.hidden = 'until-found';
        panel.removeAttribute('tabindex');
      }
    }

    targetTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focus) targetTab.focus();
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      const idx = tabs.indexOf(tab);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectTab(tabs[(idx + 1) % tabs.length], { focus: true });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectTab(tabs[(idx - 1 + tabs.length) % tabs.length], { focus: true });
      } else if (e.key === 'Home') {
        e.preventDefault();
        selectTab(tabs[0], { focus: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        selectTab(tabs[tabs.length - 1], { focus: true });
      }
    });
  }

  for (const panel of panels) {
    panel.addEventListener('beforematch', () => {
      const owner = tabs.find((t) => t.dataset.panel === panel.id);
      if (owner) selectTab(owner);
    });
  }
}

function initDialogFallbacks() {
  const dialog = els.settingsDialog;

  // Progressive fallback when Invoker Commands (commandfor) is unavailable
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    els.openSettingsBtn.addEventListener('click', () => {
      if (!dialog.open) dialog.showModal();
    });
  }

  // Progressive fallback when closedby="any" is unavailable
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) dialog.close();
    });
  }

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
  });
}

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function loadHealth() {
  state.health = await fetchJson('/api/health');
  const modeLabel = state.health.mockMode ? 'Offline replay mode' : 'Live xAI API';
  els.connectionSummary.textContent = `${modeLabel} · ${state.health.baseUrl}`;
  els.settingsMockToggle.checked = Boolean(state.health.mockMode);
  els.settingsKeyStatus.textContent = state.health.hasApiKey
    ? `XAI_API_KEY detected (${state.health.region} routing active).`
    : 'XAI_API_KEY not set in environment. Running deterministic offline replay.';
}

async function loadTraces() {
  const params = new URLSearchParams();
  if (els.traceSearch.value.trim()) params.set('q', els.traceSearch.value.trim());
  if (els.traceModelFilter.value) params.set('model', els.traceModelFilter.value);
  if (els.traceToolFilter.value) params.set('tool', els.traceToolFilter.value);

  const data = await fetchJson(`/api/traces?${params.toString()}`);
  state.traces = data.traces || [];
  state.rows = data.rows || [];

  els.metricCount.textContent = String(data.summary.count);
  els.metricBranches.textContent = String(data.branchPoints || 0);
  els.metricTtft.textContent = `${data.summary.avgTtftMs} ms`;
  els.metricCache.textContent = `${Math.round((data.summary.cacheHitRate || 0) * 100)}%`;
  els.metricCost.textContent = `$${Number(data.summary.totalCostUsd || 0).toFixed(5)}`;

  renderTraceList();
  if (state.selectedTraceId && state.traces.some((t) => t.id === state.selectedTraceId)) {
    renderTraceDetail(state.selectedTraceId);
  } else if (state.rows.length > 0) {
    state.selectedTraceId = state.rows[0].id;
    renderTraceList();
    renderTraceDetail(state.selectedTraceId);
  } else {
    els.traceDetail.innerHTML = `
      <div class="empty-state">
        <h2>No matching traces</h2>
        <p>Adjust your search filters or execute a new turn in the Responses runner tab.</p>
      </div>
    `;
  }
}

function renderTraceList() {
  if (state.rows.length === 0) {
    els.traceList.innerHTML = '<div style="padding: 1rem" class="muted-copy">No traces recorded.</div>';
    return;
  }

  els.traceList.innerHTML = '';
  for (const row of state.rows) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'trace-node';
    btn.role = 'option';
    btn.ariaSelected = String(row.id === state.selectedTraceId);
    btn.style.paddingInlineStart = `${0.875 + Math.min(row.depth, 5) * 1.1}rem`;

    const prefix = row.depth > 0 ? '└ ' : '';
    const toolsText = row.requestedTools.length > 0 ? ` · ${row.requestedTools.join(', ')}` : '';

    btn.innerHTML = `
      <div class="trace-node-top">
        <span>${escapeHtml(prefix + row.id)}</span>
        <span>${escapeHtml(row.model)}</span>
      </div>
      <div class="trace-node-prompt">${escapeHtml(row.prompt)}</div>
      <div class="trace-node-meta">${row.latencyMs} ms · $${Number(row.estimatedCostUsd || 0).toFixed(5)}${escapeHtml(toolsText)}</div>
    `;

    btn.addEventListener('click', () => {
      state.selectedTraceId = row.id;
      renderTraceList();
      renderTraceDetail(row.id);
    });
    els.traceList.appendChild(btn);
  }
}

function renderTraceDetail(id) {
  const trace = state.traces.find((t) => t.id === id);
  if (!trace) return;

  const toolItems = (trace.toolCalls || [])
    .map(
      (call) => `
      <li class="tool-item">
        <strong>${escapeHtml(call.tool)}</strong> (${escapeHtml(call.status)}${call.durationMs ? `, ${call.durationMs} ms` : ''})
        ${call.query ? `<div class="muted-copy">Query: ${escapeHtml(call.query)}</div>` : ''}
        ${call.code ? `<pre class="code-block">${escapeHtml(call.code)}</pre>` : ''}
        ${call.output ? `<pre class="code-block">${escapeHtml(String(call.output))}</pre>` : ''}
      </li>
    `
    )
    .join('');

  const citationItems = (trace.citations || [])
    .map(
      (c) => `
      <li class="citation-item">
        <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title || c.url)}</a>
        <div class="muted-copy">${escapeHtml(c.source)} · ${escapeHtml(c.url)}</div>
        ${c.snippet ? `<div class="muted-copy">${escapeHtml(c.snippet)}</div>` : ''}
      </li>
    `
    )
    .join('');

  els.traceDetail.innerHTML = `
    <div class="detail-header">
      <div>
        <h2>${escapeHtml(trace.id)}</h2>
        <div class="detail-meta">
          ${escapeHtml(trace.model)} · region ${escapeHtml(trace.region || 'global')} ·
          TTFT ${trace.ttftMs} ms · total ${trace.latencyMs} ms ·
          tokens in=${trace.usage.input_tokens} (cached=${trace.usage.cached_tokens}) out=${trace.usage.output_tokens} ·
          est $${Number(trace.estimatedCostUsd || 0).toFixed(6)}
          ${trace.parentId ? ` · parent ${escapeHtml(trace.parentId)}` : ''}
        </div>
      </div>
      <button type="button" id="branch-from-trace-btn" class="secondary-btn">Branch from this turn</button>
    </div>

    <div class="detail-block">
      <h3>Prompt</h3>
      <div class="prose-box">${escapeHtml(trace.prompt)}</div>
    </div>

    <div class="detail-block">
      <h3>Response output</h3>
      <div class="prose-box">${escapeHtml(trace.outputText)}</div>
    </div>

    ${
      toolItems
        ? `<div class="detail-block"><h3>Server-side tool calls</h3><ul class="tool-list">${toolItems}</ul></div>`
        : ''
    }

    ${
      citationItems
        ? `<div class="detail-block"><h3>Extracted citations</h3><ul class="citation-list">${citationItems}</ul></div>`
        : ''
    }

    <details class="detail-block">
      <summary class="field-label">Raw request and response JSON</summary>
      <pre class="code-block">${escapeHtml(JSON.stringify({ request: trace.rawRequest, response: trace.rawResponse }, null, 2))}</pre>
    </details>
  `;

  document.getElementById('branch-from-trace-btn')?.addEventListener('click', () => {
    els.pgPrev.value = trace.id;
    els.pgModel.value = trace.model;
    document.getElementById('tab-playground')?.click();
    els.pgPrompt.focus();
  });
}

async function loadSuites() {
  const data = await fetchJson('/api/suites');
  state.suites = data.suites || [];
  els.suiteSelect.innerHTML = state.suites
    .map(
      (s) =>
        `<option value="${escapeHtml(s.file)}">${escapeHtml(s.name)} (${s.caseCount} cases)</option>`
    )
    .join('');

  if (data.lastReport) {
    renderEvalReport(data.lastReport);
  }
}

async function runBenchmark() {
  const suite = els.suiteSelect.value;
  const models = Array.from(document.querySelectorAll('input[name="eval-model"]:checked')).map(
    (el) => el.value
  );
  if (models.length === 0) {
    els.evalStatus.textContent = 'Select at least one model to evaluate.';
    return;
  }

  els.runBenchBtn.disabled = true;
  els.evalStatus.textContent = `Running ${suite} across ${models.join(', ')}...`;

  try {
    const data = await fetchJson('/api/bench', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suite, models })
    });
    state.lastMarkdown = data.markdown || '';
    els.copyMdBtn.disabled = !state.lastMarkdown;
    renderEvalReport(data.report);
    await loadTraces();
  } catch (err) {
    els.evalStatus.textContent = `Benchmark failed: ${err.message}`;
  } finally {
    els.runBenchBtn.disabled = false;
  }
}

function renderEvalReport(report) {
  els.evalStatus.textContent = `Completed ${report.suiteName} (${report.mocked ? 'offline replay' : 'live xAI API'}) at ${new Date(report.completedAt).toLocaleTimeString()}.`;

  els.evalSummaryGrid.innerHTML = report.modelSummaries
    .map(
      (s) => `
      <div class="eval-summary-item">
        <strong>${escapeHtml(s.model)}</strong>
        <div>Pass rate: ${s.passedCases}/${s.totalCases} (${Math.round(s.passRate * 100)}%)</div>
        <div class="muted-copy">Avg TTFT ${s.avgTtftMs} ms · Avg latency ${s.avgLatencyMs} ms · Est $${s.totalCostUsd.toFixed(6)}</div>
      </div>
    `
    )
    .join('');

  els.evalMatrixBody.innerHTML = report.results
    .map((r) => {
      const statusClass = r.passed ? 'status-pass' : 'status-fail';
      const statusText = r.error ? 'Error' : r.passed ? 'Pass' : 'Fail';
      const toolLabel = r.toolCalls.length > 0 ? r.toolCalls.join(', ') : 'none';
      return `
        <tr>
          <th scope="row">${escapeHtml(r.caseName)}</th>
          <td><code>${escapeHtml(r.model)}</code></td>
          <td class="${statusClass}">${statusText}</td>
          <td>${r.passedCount}/${r.totalCount}</td>
          <td>${r.ttftMs} ms</td>
          <td>${r.latencyMs} ms</td>
          <td>${escapeHtml(toolLabel)} · ${r.citationCount} citation(s)</td>
        </tr>
      `;
    })
    .join('');
}

async function handlePlaygroundSubmit(e) {
  e.preventDefault();
  const input = els.pgPrompt.value.trim();
  if (!input) return;

  const tools = Array.from(document.querySelectorAll('input[name="pg-tool"]:checked')).map(
    (el) => el.value
  );

  els.pgSubmitBtn.disabled = true;
  els.pgOutput.innerHTML = '<h2>Running request...</h2><p class="muted-copy">Waiting for /v1/responses telemetry.</p>';

  try {
    const data = await fetchJson('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: els.pgModel.value,
        region: els.pgRegion.value,
        previousResponseId: els.pgPrev.value.trim() || undefined,
        instructions: els.pgInstructions.value.trim() || undefined,
        input,
        tools,
        stream: els.pgStream.checked
      })
    });

    const t = data.trace;
    els.pgOutput.innerHTML = `
      <h2>${escapeHtml(t.id)}</h2>
      <div class="detail-meta">${escapeHtml(t.model)} · TTFT ${t.ttftMs} ms · total ${t.latencyMs} ms · est $${Number(t.estimatedCostUsd || 0).toFixed(6)}</div>
      <div class="prose-box">${escapeHtml(t.outputText)}</div>
      <button type="button" id="pg-chain-next-btn" class="secondary-btn">Continue from ${escapeHtml(t.id)}</button>
    `;

    document.getElementById('pg-chain-next-btn')?.addEventListener('click', () => {
      els.pgPrev.value = t.id;
      els.pgPrompt.focus();
    });

    state.selectedTraceId = t.id;
    await loadTraces();
  } catch (err) {
    els.pgOutput.innerHTML = `<h2>Request failed</h2><p class="status-fail">${escapeHtml(err.message)}</p>`;
  } finally {
    els.pgSubmitBtn.disabled = false;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function boot() {
  initColorSchemeToggle();
  initTabs();
  initDialogFallbacks();

  els.traceSearch.addEventListener('input', loadTraces);
  els.traceModelFilter.addEventListener('change', loadTraces);
  els.traceToolFilter.addEventListener('change', loadTraces);
  els.runBenchBtn.addEventListener('click', runBenchmark);
  els.pgForm.addEventListener('submit', handlePlaygroundSubmit);

  els.copyMdBtn.addEventListener('click', async () => {
    if (!state.lastMarkdown) return;
    await navigator.clipboard.writeText(state.lastMarkdown);
    els.evalStatus.textContent = 'Copied Markdown benchmark report to clipboard.';
  });

  els.settingsMockToggle.addEventListener('change', async () => {
    await fetchJson('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mockMode: els.settingsMockToggle.checked })
    });
    await loadHealth();
  });

  els.resetDemoBtn.addEventListener('click', async () => {
    await fetchJson('/api/traces/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reseed: true })
    });
    state.selectedTraceId = null;
    await loadTraces();
    els.settingsDialog.close();
  });

  await Promise.all([loadHealth(), loadTraces(), loadSuites()]);
}

boot().catch((err) => {
  els.connectionSummary.textContent = `Studio failed to initialize: ${err.message}`;
});
