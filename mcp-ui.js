// Nova MCP connector, UI side (Settings → AI Assistant → AI apps).
//  - Runs tab commands that main.js sends for AI apps (list, open, close…)
//  - Shows "<app> is controlling Nova" with Stop / Resume in the control bar
//  - Settings: on/off, port, connected apps and their keys, Allow/Ask/Block
// Uses index.html globals: bridge, tabs, activeId, addTab, removeTab, selectTab,
// navTo, duplicateTab, reopenLastTab, detachTab, wakeTab, renderTabs, tabCounter.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const t = (s, v) => window.novaI18n?.t ? window.novaI18n.t(s, v) : s;
  if (!bridge?.onMcpCommand) return; // main never sends AI commands to private windows

  // ── Tab commands from main ────────────────────────────────────────────────
  const find = id => { const tab = tabs.find(x => x.id === id); if (!tab) throw new Error('That tab is closed'); return tab; };
  const COMMANDS = {
    'list-tabs': () => tabs.map((x, index) => ({ id: x.id, index, title: x.title, url: x.url, active: x.id === activeId, pinned: !!x.pinned,
      muted: !!x.muted, loading: !!x.loading, sleeping: !!x.sleeping, isPrivate: !!x.isPrivate })),
    'select-tab': ({ tabId }) => { const x = find(tabId); if (x.sleeping) wakeTab(tabId); if (activeId !== tabId) selectTab(tabId); return true; },
    'new-tab': ({ url, background }) => { const id = tabCounter; addTab(url || 'nova://newtab', false, { background: !!background }); return { tabId: id }; },
    'close-tab': ({ tabId }) => { find(tabId); removeTab(tabId); return true; },
    'navigate': ({ tabId, url }) => { find(tabId); if (activeId !== tabId) selectTab(tabId); navTo(url); return true; },
    'duplicate-tab': ({ tabId }) => { find(tabId); const id = tabCounter; duplicateTab(tabId); return { tabId: id }; },
    'reopen-tab': () => { const id = tabCounter; reopenLastTab(); return { tabId: tabCounter > id ? id : null }; },
    'move-tab': ({ tabId, index }) => {
      const x = find(tabId); const from = tabs.indexOf(x);
      tabs.splice(from, 1); tabs.splice(Math.max(0, Math.min(tabs.length, Number(index) || 0)), 0, x); renderTabs(); return true;
    },
    'pin-tab': ({ tabId, pinned }) => { find(tabId).pinned = !!pinned; renderTabs(); return true; },
    'mute-tab': ({ tabId, muted }) => { const x = find(tabId); x.muted = !!muted; bridge.muteTab({ tabId, muted: x.muted }); renderTabs(); return true; },
    'suspend-tab': ({ tabId }) => {
      const x = find(tabId);
      if (tabId === activeId) throw new Error('The tab on screen cannot be suspended');
      if (!x.sleeping) { x.sleeping = true; renderTabs(); bridge.suspendTab?.({ tabId }); }
      return true;
    },
    'wake-tab': ({ tabId }) => { find(tabId); wakeTab(tabId); return true; },
    'detach-tab': ({ tabId }) => { const x = find(tabId); if (x.url === 'nova://newtab') throw new Error('A New Tab page cannot be moved'); detachTab(tabId); return true; },
  };
  bridge.onMcpCommand(({ id, op, args }) => {
    let result, error;
    try {
      if (!Object.hasOwn(COMMANDS, op)) throw new Error('Unknown command');
      result = COMMANDS[op](args || {});
    } catch (e) { error = e.message || String(e); }
    bridge.mcpResult({ id, result, error });
  });

  // ── Control bar ───────────────────────────────────────────────────────────
  const bar = $('agent-bar');
  let idleTimer = null, shown = false;
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
    }
    el.append(...kids.filter(Boolean));
    return el;
  }
  function hideBar() { if (!shown || window.NovaAgent?.running) return; shown = false; bar?.classList.remove('show', 'working'); bar?.replaceChildren(); }
  bridge.onMcpActivity(a => {
    if (!bar || window.NovaAgent?.running) return;
    clearTimeout(idleTimer);
    if (a.paused) {
      bar.replaceChildren(h('span', { class: 'ag-pulse' }), h('span', { class: 'ag-text' }, h('strong', { text: t('AI control is paused') })),
        h('button', { class: 'lv-btn', text: t('Resume'), onclick: () => bridge.mcp('mcp-resume').then(() => hideBar()) }));
      bar.classList.add('show'); bar.classList.remove('working'); shown = true;
      return;
    }
    if (!a.app || Date.now() - a.at > 8000) { hideBar(); return; }
    bar.replaceChildren(h('span', { class: 'ag-pulse' }),
      h('span', { class: 'ag-text' }, h('strong', { text: t('{app} is controlling Nova', { app: a.app }) }), a.action ? ' · ' + a.action : ''),
      h('kbd', { class: 'ag-kbd', text: 'Esc' }),
      h('button', { class: 'lv-btn', text: t('Stop'), onclick: () => bridge.mcp('mcp-pause') }));
    bar.classList.add('show', 'working'); shown = true;
    idleTimer = setTimeout(hideBar, 8000);
  });
  document.addEventListener('keydown', e => { if (shown && e.key === 'Escape' && bar?.querySelector('.ag-kbd')) bridge.mcp('mcp-pause'); }, true);

  // ── Nova account → relay ──────────────────────────────────────────────────
  // The relay links this Nova to the signed-in account (AI apps on the web).
  const cloud = window.NovaCloud?.client;
  cloud?.auth.onAuthStateChange((event, session) => {
    const s = session?.access_token ? { token: session.access_token, userId: session.user?.id, email: session.user?.email } : null;
    setTimeout(() => bridge.mcp('mcp-relay-session', { session: s, event }).catch(() => {}), 0);
  });

  // ── Settings ──────────────────────────────────────────────────────────────
  const enabledEl = $('sp-mcp-enabled');
  if (!enabledEl) return;
  const urlEl = $('sp-mcp-url'), portEl = $('sp-mcp-port'), listEl = $('sp-mcp-clients'), newEl = $('sp-mcp-new');
  const nameEl = $('sp-mcp-name'), addEl = $('sp-mcp-add'), logEl = $('sp-mcp-log');
  const policyEls = [...document.querySelectorAll('[data-mcp-policy]')];
  const relayEl = $('sp-mcp-relay'), relayStateEl = $('sp-mcp-relay-state'), webEl = $('sp-mcp-web'), appsEl = $('sp-mcp-apps');
  const connectorEl = $('sp-mcp-connector'), connectorCopy = $('sp-mcp-connector-copy');
  const RELAY_STATE = {
    off: () => t('Off'),
    signin: () => t('Sign in to your Nova account (Settings → Sync & Accounts) to use this'),
    connecting: () => t('Connecting…'),
    online: r => t('Connected as {email}', { email: r.email || r.account }),
    error: r => r.error,
  };
  function renderRelay(r) {
    if (!r || !relayEl) return;
    relayEl.checked = r.enabled;
    const state = r.enabled ? r.state : 'off';
    relayStateEl.textContent = (RELAY_STATE[state] || RELAY_STATE.off)(r) + (state === 'connecting' && r.error ? ' · ' + r.error : '');
    relayStateEl.classList.toggle('err', state === 'error' || state === 'signin');
    webEl.hidden = !r.enabled;
    connectorEl.textContent = r.connectorUrl;
    appsEl.replaceChildren(...(r.apps.length ? r.apps.map(a => h('div', { class: 'sp-mcp-client' },
      h('span', { class: 'sp-mcp-client-name', text: a.name }),
      a.host ? h('code', { class: 'sp-mcp-client-key', text: a.host }) : null,
      h('span', { class: 'sp-mcp-client-when', text: a.lastUsed ? t('Last used {when}', { when: new Date(a.lastUsed).toLocaleString() }) : t('Never used') }),
      h('button', { class: 'sp-btn', text: t('Remove'), onclick: async () => { render(await bridge.mcp('mcp-remove-app', { id: a.id })); } }))) :
      [h('div', { class: 'sp-mcp-empty', text: t('No app approved yet') })]));
  }

  function render(s) {
    enabledEl.checked = s.enabled;
    portEl.value = s.port;
    urlEl.textContent = s.error ? s.error : s.running ? s.url : t('Off');
    urlEl.classList.toggle('err', !!s.error);
    for (const el of policyEls) el.value = s.policy[el.dataset.mcpPolicy];
    listEl.replaceChildren(...(s.clients.length ? s.clients.map(c => h('div', { class: 'sp-mcp-client' },
      h('span', { class: 'sp-mcp-client-name', text: c.name }),
      c.hint ? h('code', { class: 'sp-mcp-client-key', text: c.hint + '…' }) : null,
      h('span', { class: 'sp-mcp-client-when', text: c.lastUsed ? t('Last used {when}', { when: new Date(c.lastUsed).toLocaleString() }) : t('Never used') }),
      h('button', { class: 'sp-btn', text: t('Remove'), onclick: async () => { render(await bridge.mcp('mcp-remove-client', { id: c.id })); } }))) :
      [h('div', { class: 'sp-mcp-empty', text: t('No app connected yet') })]));
    renderRelay(s.relay);
  }
  const refresh = () => bridge.mcp('mcp-status').then(render).catch(() => {});
  enabledEl.addEventListener('change', async () => render(await bridge.mcp('mcp-set-enabled', { enabled: enabledEl.checked })));
  relayEl?.addEventListener('change', async () => render(await bridge.mcp('mcp-relay-enabled', { enabled: relayEl.checked })));
  connectorCopy?.addEventListener('click', () => navigator.clipboard.writeText(connectorEl.textContent).then(() => {
    connectorCopy.textContent = t('Copied'); setTimeout(() => { connectorCopy.textContent = t('Copy'); }, 1500);
  }));
  bridge.onMcpStatus?.(render);
  portEl.addEventListener('change', async () => {
    try { render(await bridge.mcp('mcp-set-port', { port: Number(portEl.value) })); }
    catch (e) { urlEl.textContent = t('Choose a port between 1025 and 65535'); urlEl.classList.add('err'); }
  });
  for (const el of policyEls) el.addEventListener('change', async () => render(await bridge.mcp('mcp-set-policy', { type: el.dataset.mcpPolicy, value: el.value })));
  addEl.addEventListener('click', async () => {
    const r = await bridge.mcp('mcp-add-client', { name: nameEl.value || 'Claude Code' });
    nameEl.value = '';
    render(r.status);
    const url = r.status.url || `http://127.0.0.1:${r.status.port}/mcp`;
    const command = `claude mcp add --transport http nova ${url} --header "Authorization: Bearer ${r.token}"`;
    const copy = (text, btn) => navigator.clipboard.writeText(text).then(() => { btn.textContent = t('Copied'); setTimeout(() => { btn.textContent = t('Copy'); }, 1500); });
    const cmdBtn = h('button', { class: 'sp-btn', text: t('Copy') }); cmdBtn.onclick = () => copy(command, cmdBtn);
    const keyBtn = h('button', { class: 'sp-btn', text: t('Copy') }); keyBtn.onclick = () => copy(r.token, keyBtn);
    const json = JSON.stringify({ mcpServers: { nova: { type: 'http', url, headers: { Authorization: `Bearer ${r.token}` } } } }, null, 2);
    const jsonBtn = h('button', { class: 'sp-btn', text: t('Copy') }); jsonBtn.onclick = () => copy(json, jsonBtn);
    newEl.replaceChildren(
      h('div', { class: 'sp-mcp-new-title', text: t('{app} is connected. Copy its key now: Nova will not show it again.', { app: r.client.name }) }),
      h('div', { class: 'sp-mcp-new-label', text: t('For Claude Code, run:') }),
      h('div', { class: 'sp-mcp-code' }, h('code', { text: command }), cmdBtn),
      h('div', { class: 'sp-mcp-new-label', text: t('Or save this as .mcp.json in a project folder (Claude Code, including the Code tab of the Claude desktop app):') }),
      h('div', { class: 'sp-mcp-code' }, h('code', { class: 'sp-mcp-json', text: json }), jsonBtn),
      h('div', { class: 'sp-mcp-new-label', text: t('Other apps: address {url}, header Authorization: Bearer and this key', { url }) }),
      h('div', { class: 'sp-mcp-code' }, h('code', { text: r.token }), keyBtn),
      h('button', { class: 'sp-btn', text: t('Done'), onclick: () => newEl.replaceChildren() }));
  });
  logEl.addEventListener('click', async () => {
    const entries = await bridge.mcp('mcp-log');
    const lines = entries.length ? entries.slice().reverse().map(e => `${new Date(e.at).toLocaleTimeString()}  ${e.app}  ${e.tool}  ${e.ok ? '✓' : '✗ ' + (e.error || '')}`).join('\n') : t('Nothing yet');
    newEl.replaceChildren(h('div', { class: 'sp-mcp-new-title', text: t('Recent AI app activity') }), h('pre', { class: 'sp-mcp-log', text: lines }),
      h('button', { class: 'sp-btn', text: t('Done'), onclick: () => newEl.replaceChildren() }));
  });
  refresh();
  // Fresh status whenever Settings opens
  const openSettingsBase = window.openSettings;
  if (typeof openSettingsBase === 'function') window.openSettings = function (...args) { const r = openSettingsBase.apply(this, args); refresh(); return r; };
  window.NovaMcp = { refresh };
})();
