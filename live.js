// Nova Live: shared browsing sessions on Supabase.
//  - Sessions/members/chat live in Postgres (RLS: members only), see supabase/migrations.
//  - Presence, cursors and tab sync travel over a private Realtime channel "live:<id>".
//  - Only URLs, tab titles and pointer positions are shared. Never page content or input.
// Runs after index.html's main script and uses its globals (tabs, activeId, addTab,
// selectTab, removeTab, navTo, currentUser, bridge, showAuthModal).
(function () {
  'use strict';
  const client = window.NovaCloud?.client;
  const $ = id => document.getElementById(id);
  const t = (s, v) => window.novaI18n?.t ? window.novaI18n.t(s, v) : s;

  // Small DOM builder; text always goes through textContent.
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const svg = (d, size = 14) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.5');
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p);
    return s;
  };
  const ICON = {
    chat: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z',
    copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
    leave: 'M6.5 2.5h-3v11h3M10 5l3 3-3 3M13 8H6.5',
    close: 'M4 4l8 8M12 4l-8 8',
    send: 'M2.5 8l11-5-4 11-2-4.5z',
  };

  // ── State ──────────────────────────────────────────────────────────────────
  let session = null;          // live_sessions row
  let me = null;               // { uid, name, color }
  let isHost = false;
  let channel = null, dbChannel = null;
  let presence = [];           // [{ key, uid, name, color, role, url, title }]
  const memberInfo = new Map(); // uid -> { name, color, role }
  const remote = new Map();     // uid -> { x, docY, url, click, ts }
  let following = true;
  let chatOpen = false, unread = 0, messages = [];
  let lastTabsSig = '', applying = false, overlayTab = null;
  let popOpen = false, popError = '', busy = false;

  const normUrl = u => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return String(u || ''); } };
  const isWeb = u => /^https?:\/\//i.test(u || '') && String(u).length < 2048;
  const activeTab = () => (typeof curTab === 'function' ? curTab() : null);
  const myName = () => currentUser?.displayName || (currentUser?.email || '').split('@')[0] || 'Nova user';
  const nameOf = uid => memberInfo.get(uid)?.name || presence.find(p => p.uid === uid)?.name || 'Guest';
  const colorOf = uid => memberInfo.get(uid)?.color || presence.find(p => p.uid === uid)?.color || '#1a73e8';
  const initials = n => (String(n || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2) || '?').toUpperCase();

  // ── Popover (start / join / session info) ─────────────────────────────────
  const pop = h('div', { id: 'live-pop', role: 'dialog', 'aria-label': 'Live session' });
  $('app')?.appendChild(pop);

  function openPop() { popOpen = true; popError = ''; renderPop(); pop.classList.add('show'); place(); setTimeout(() => pop.querySelector('input')?.focus(), 30); }
  function closePop() { popOpen = false; pop.classList.remove('show'); }
  function place() {
    const b = $('livebtn')?.getBoundingClientRect(); if (!b) return;
    pop.style.top = Math.round(b.bottom + 8) + 'px';
    pop.style.right = Math.max(8, Math.round(innerWidth - b.right - 8)) + 'px';
  }
  $('livebtn')?.addEventListener('click', e => { e.stopPropagation(); popOpen ? closePop() : openPop(); });
  document.addEventListener('mousedown', e => { if (popOpen && !pop.contains(e.target) && !$('livebtn')?.contains(e.target)) closePop(); });
  document.addEventListener('keydown', e => { if (popOpen && e.key === 'Escape') closePop(); });
  window.addEventListener('resize', () => popOpen && place());

  function renderPop() {
    pop.replaceChildren();
    if (!client) { pop.append(h('p', { class: 'lv-muted', text: t('Live needs a connection to Nova’s servers') })); return; }
    if (!currentUser) {
      pop.append(
        h('div', { class: 'lv-title', text: t('Browse together') }),
        h('p', { class: 'lv-muted', text: t('Sign in to start a Live session or join one with a code') }),
        h('button', { class: 'lv-btn primary', text: t('Sign in'), onclick: () => { closePop(); showAuthModal(); } }),
      );
      return;
    }
    if (session) {
      pop.append(
        h('div', { class: 'lv-title', text: session.name }),
        h('p', { class: 'lv-muted', text: t('Share this code. Anyone signed in to Nova can join for the next 24 hours') }),
        h('div', { class: 'lv-code-row' },
          h('span', { class: 'lv-code', text: session.code }),
          h('button', { class: 'lv-btn', onclick: copyCode }, svg(ICON.copy), t('Copy'))),
        h('div', { class: 'lv-sec', text: t('People here') }),
        h('div', { class: 'lv-people' }, presence.map(p => h('div', { class: 'lv-person' },
          h('span', { class: 'lv-av', style: `background:${p.color}`, text: initials(p.name) }),
          h('span', { class: 'lv-pname', text: p.uid === me?.uid ? `${p.name} (${t('you')})` : p.name }),
          h('span', { class: 'lv-prole', text: p.role === 'host' ? t('Host') : '' })))),
        h('button', { class: 'lv-btn danger', onclick: leave }, isHost ? t('End session for everyone') : t('Leave session')),
      );
      return;
    }
    const nameIn = h('input', { class: 'lv-input', placeholder: t('Session name'), maxlength: '60', value: `${myName()}’s session` });
    const codeIn = h('input', { class: 'lv-input lv-code-input', placeholder: 'ABC234', maxlength: '6', autocomplete: 'off', spellcheck: 'false',
      oninput: e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); } });
    nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') start(nameIn.value); });
    codeIn.addEventListener('keydown', e => { if (e.key === 'Enter') join(codeIn.value); });
    pop.append(
      h('div', { class: 'lv-title', text: t('Browse together') }),
      h('p', { class: 'lv-muted', text: t('Everyone sees each other’s cursor. In Follow mode, guests go where the host goes') }),
      h('label', { class: 'lv-sec', text: t('Start a session') }),
      h('div', { class: 'lv-row' }, nameIn, h('button', { class: 'lv-btn primary', disabled: busy, onclick: () => start(nameIn.value), text: t('Start') })),
      h('label', { class: 'lv-sec', text: t('Join with a code') }),
      h('div', { class: 'lv-row' }, codeIn, h('button', { class: 'lv-btn', disabled: busy, onclick: () => join(codeIn.value), text: t('Join') })),
      popError ? h('p', { class: 'lv-error', role: 'alert', text: popError }) : null,
    );
  }

  async function copyCode() {
    try { await navigator.clipboard.writeText(session.code); flash(t('Code copied')); } catch { flash(session.code); }
  }

  // ── Session lifecycle ─────────────────────────────────────────────────────
  async function start(name) {
    if (busy) return; busy = true; popError = ''; renderPop();
    const { data, error } = await client.rpc('create_live_session', { p_name: String(name || '').trim() });
    busy = false;
    if (error) { popError = friendly(error); renderPop(); return; }
    await enter(data);
    closePop();
  }
  async function join(code) {
    code = String(code || '').trim().toUpperCase();
    if (code.length !== 6) { popError = t('Codes have 6 letters and digits'); renderPop(); return; }
    if (busy) return; busy = true; popError = ''; renderPop();
    const { data, error } = await client.rpc('join_live_session', { p_code: code });
    busy = false;
    if (error) { popError = friendly(error); renderPop(); return; }
    await enter(data);
    closePop();
  }
  function friendly(err) {
    const m = String(err?.message || err || '');
    if (/failed to fetch|network/i.test(m)) return t('Can’t reach Nova’s servers. Check your connection');
    return m.replace(/^.*?exception:\s*/i, '') || t('Something went wrong. Try again');
  }

  async function enter(row) {
    if (!row || !row.id) return;
    if (session) await teardown();
    session = row;
    isHost = row.host_id === currentUser.uid;
    following = true;
    try { localStorage.setItem('novaLiveSession', row.id); } catch {}
    await loadMembers();
    me = { uid: currentUser.uid, name: memberInfo.get(currentUser.uid)?.name || myName(), color: memberInfo.get(currentUser.uid)?.color || '#1a73e8' };
    await loadMessages();
    await connect();
    bridge?.liveCapture(true);
    renderAll();
    if (isHost) publishTabs(true);
    else if (row.mode === 'follow' && row.state?.list) applyMirror(row.state);
  }

  async function loadMembers() {
    const { data } = await client.from('live_members').select('user_id,display_name,color,role').eq('session_id', session.id);
    for (const m of data || []) memberInfo.set(m.user_id, { name: m.display_name || 'Guest', color: m.color, role: m.role });
  }
  async function loadMessages() {
    const { data } = await client.from('live_messages').select('id,user_id,body,created_at')
      .eq('session_id', session.id).order('created_at', { ascending: false }).limit(100);
    messages = (data || []).reverse();
  }

  async function connect() {
    try { await client.realtime.setAuth(); } catch {}
    const id = session.id;
    channel = client.channel('live:' + id, { config: { private: true, broadcast: { self: false }, presence: { key: me.uid } } });
    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        presence = Object.entries(state).map(([key, metas]) => ({ key, ...(metas[0] || {}) })).filter(p => p.uid);
        presence.sort((a, b) => (a.role === 'host' ? -1 : b.role === 'host' ? 1 : a.name.localeCompare(b.name)));
        if (presence.some(p => !memberInfo.has(p.uid))) loadMembers().then(renderBar);
        for (const uid of [...remote.keys()]) if (!presence.some(p => p.uid === uid)) remote.delete(uid);
        renderBar(); if (popOpen) renderPop(); pushCursors();
      })
      .on('broadcast', { event: 'cursor' }, ({ payload: p }) => {
        if (!p || !p.uid || p.uid === me.uid) return;
        remote.set(p.uid, { x: +p.x, docY: +p.docY, url: p.url, click: !!p.click, ts: Date.now() });
        pushCursors();
      })
      .on('broadcast', { event: 'tabs' }, ({ payload }) => { if (!isHost) applyMirror(payload); })
      .on('broadcast', { event: 'hello' }, () => { if (isHost) publishTabs(true); })
      .subscribe(async status => {
        if (status === 'SUBSCRIBED') {
          setConn('');
          await track();
          if (!isHost) channel.send({ type: 'broadcast', event: 'hello', payload: {} });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConn(t('Reconnecting…'));
        }
      });
    dbChannel = client.channel('live-db:' + id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_messages', filter: 'session_id=eq.' + id }, p => onMessage(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_sessions', filter: 'id=eq.' + id }, p => onSessionUpdate(p.new))
      .subscribe();
  }

  let trackTimer = 0;
  function track() {
    if (!channel) return;
    const tab = activeTab();
    return channel.track({ uid: me.uid, name: me.name, color: me.color, role: isHost ? 'host' : 'guest',
      url: tab && isWeb(tab.url) ? normUrl(tab.url) : '', title: tab?.title || '' }).catch(() => {});
  }
  const trackSoon = () => { clearTimeout(trackTimer); trackTimer = setTimeout(track, 250); };

  async function teardown() {
    bridge?.liveCapture(false);
    clearOverlay();
    try { channel && await client.removeChannel(channel); } catch {}
    try { dbChannel && await client.removeChannel(dbChannel); } catch {}
    channel = dbChannel = null;
    presence = []; remote.clear(); memberInfo.clear(); messages = []; unread = 0; lastTabsSig = '';
    tabs.forEach(tb => { delete tb.liveMirror; });
  }

  async function leave() {
    if (!session) return;
    const id = session.id;
    if (isHost) await client.from('live_sessions').update({ ended_at: new Date().toISOString() }).eq('id', id);
    else await client.from('live_members').delete().eq('session_id', id).eq('user_id', currentUser.uid);
    await endLocal();
  }
  async function endLocal(message) {
    await teardown();
    session = null; isHost = false;
    try { localStorage.removeItem('novaLiveSession'); } catch {}
    closeChat();
    closePop();
    renderAll();
    if (message) flash(message);
  }

  function onSessionUpdate(row) {
    if (!session || !row) return;
    if (row.ended_at) { if (!isHost) endLocal(t('The host ended this session')); return; }
    const modeChanged = row.mode !== session.mode;
    session = { ...session, ...row };
    renderBar();
    if (modeChanged && !isHost) flash(row.mode === 'follow' ? t('Follow mode is on: you go where the host goes') : t('Free mode: browse on your own'));
  }

  // ── Tabs: host publishes, followers mirror ────────────────────────────────
  function tabSnapshot() {
    const shared = tabs.filter(x => !x.isPrivate && isWeb(x.url)).slice(0, 12);
    const list = shared.map(x => ({ url: normUrl(x.url), title: String(x.title || '').slice(0, 120) }));
    return { list, active: shared.findIndex(x => x.id === activeId) };
  }
  let stateTimer = 0;
  function publishTabs(force) {
    if (!session || !isHost || !channel) return;
    const snap = tabSnapshot();
    const sig = JSON.stringify(snap);
    if (!force && sig === lastTabsSig) return;
    lastTabsSig = sig;
    channel.send({ type: 'broadcast', event: 'tabs', payload: snap });
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => client.from('live_sessions').update({ state: snap }).eq('id', session.id), 1500);
  }

  function navigateTab(tab, url) {
    if (tab.id === activeId) { navTo(url); return; }
    tab.url = url; tab.title = url;
    bridge?.navigate({ tabId: tab.id, url, isPrivate: false });
  }

  function applyMirror(snap) {
    if (!session || isHost || session.mode !== 'follow' || !following || !snap || !Array.isArray(snap.list)) return;
    const list = snap.list.filter(x => isWeb(x.url)).slice(0, 12);
    applying = true;
    try {
      const returnTo = activeId;
      let mirrors = tabs.filter(x => x.liveMirror === session.id);
      list.forEach((item, i) => {
        const tab = mirrors[i];
        if (tab) { if (normUrl(tab.url) !== normUrl(item.url)) navigateTab(tab, item.url); }
        else { addTab(item.url); const nt = tabs[tabs.length - 1]; nt.liveMirror = session.id; mirrors.push(nt); }
      });
      mirrors.slice(list.length).forEach(x => removeTab(x.id));
      mirrors = mirrors.slice(0, list.length);
      const target = mirrors[snap.active];
      if (target && target.id !== activeId) selectTab(target.id);
      else if (!target && tabs.some(x => x.id === returnTo) && returnTo !== activeId) selectTab(returnTo);
    } finally { applying = false; }
  }

  let tabsTimer = 0, lastActive = null;
  window.addEventListener('nova-tabs-changed', () => {
    if (!session || applying) return;
    if (activeId !== lastActive) { clearOverlay(); lastActive = activeId; pushCursors(); }
    clearTimeout(tabsTimer);
    tabsTimer = setTimeout(() => {
      trackSoon();
      if (isHost && session?.mode === 'follow') publishTabs(false);
      renderMirrorMarks();
    }, 300);
  });

  // ── Cursors ───────────────────────────────────────────────────────────────
  let lastSent = 0;
  bridge?.onLivePointer?.(p => {
    if (!session || !channel || p.tabId !== activeId) return;
    const now = Date.now();
    if (!p.click && now - lastSent < 33) return;
    lastSent = now;
    channel.send({ type: 'broadcast', event: 'cursor', payload: { uid: me.uid, x: p.x, docY: p.docY, click: p.click, url: normUrl(p.url) } });
  });

  let pushQueued = false;
  function pushCursors() {
    if (pushQueued) return; pushQueued = true;
    requestAnimationFrame(() => {
      pushQueued = false;
      const tab = activeTab();
      if (!session || !tab || !isWeb(tab.url)) return;
      const here = normUrl(tab.url), now = Date.now();
      const list = [];
      for (const [uid, c] of remote) {
        if (now - c.ts > 20000 || normUrl(c.url) !== here) continue;
        list.push({ id: uid, name: nameOf(uid), color: colorOf(uid), x: c.x, docY: c.docY, click: c.click });
        c.click = false;
      }
      bridge?.pageOverlay(tab.id, { type: 'live-cursors', cursors: list });
      overlayTab = tab.id;
    });
  }
  function clearOverlay() {
    if (overlayTab != null) bridge?.pageOverlay(overlayTab, { type: 'live-clear' });
    overlayTab = null;
  }
  setInterval(() => { if (session && remote.size) pushCursors(); }, 4000);

  // ── Session bar ───────────────────────────────────────────────────────────
  let connText = '';
  function setConn(s) { connText = s; renderBar(); }

  function renderBar() {
    const bar = $('live-bar'); if (!bar) return;
    $('livebtn')?.classList.toggle('on', !!session);
    if (!session) { bar.replaceChildren(); bar.classList.remove('show'); return; }
    bar.classList.add('show');
    const host = presence.find(p => p.role === 'host');
    const modeCtl = isHost
      ? h('div', { class: 'lv-seg', role: 'group', 'aria-label': t('Session mode') },
          h('button', { class: session.mode === 'follow' ? 'on' : '', onclick: () => setMode('follow'), title: t('Guests open the same tabs as you'), text: t('Follow me') }),
          h('button', { class: session.mode === 'free' ? 'on' : '', onclick: () => setMode('free'), title: t('Everyone browses on their own'), text: t('Free') }))
      : session.mode === 'follow'
        ? h('label', { class: 'lv-switch', title: t('Go where the host goes') },
            h('input', { type: 'checkbox', checked: following, onchange: e => { following = e.target.checked; if (following) channel?.send({ type: 'broadcast', event: 'hello', payload: {} }); } }),
            h('span', { class: 'lv-switch-track' }), t('Follow host'))
        : h('span', { class: 'lv-muted', text: t('Free browsing') });
    bar.replaceChildren(
      h('span', { class: 'lv-live' }, h('span', { class: 'lv-dot' }), t('Live')),
      h('span', { class: 'lv-name', text: session.name }),
      h('button', { class: 'lv-chip', title: t('Copy invite code'), onclick: copyCode }, h('span', { text: session.code }), svg(ICON.copy, 12)),
      connText ? h('span', { class: 'lv-muted', text: connText }) : null,
      h('div', { class: 'lv-avatars' }, presence.slice(0, 8).map(p =>
        h('span', { class: 'lv-av', style: `background:${p.color}`, title: `${p.name}${p.role === 'host' ? ' · ' + t('Host') : ''}${p.title ? ' · ' + p.title : ''}`, text: initials(p.name) })),
        presence.length > 8 ? h('span', { class: 'lv-av more', text: '+' + (presence.length - 8) }) : null),
      h('span', { class: 'lv-spacer' }),
      !isHost && host ? h('span', { class: 'lv-muted', text: t('Host: {name}', { name: host.name }) }) : null,
      modeCtl,
      h('button', { class: 'lv-icon' + (chatOpen ? ' on' : ''), title: t('Chat'), 'aria-pressed': String(chatOpen), onclick: toggleChat },
        svg(ICON.chat), unread ? h('span', { class: 'lv-badge', text: unread > 9 ? '9+' : String(unread) }) : null),
      h('button', { class: 'lv-icon', title: isHost ? t('End session') : t('Leave session'), onclick: leave }, svg(ICON.leave)),
    );
  }
  async function setMode(mode) {
    if (!isHost || session.mode === mode) return;
    session.mode = mode; renderBar();
    const { error } = await client.from('live_sessions').update({ mode }).eq('id', session.id);
    if (error) flash(friendly(error));
    if (mode === 'follow') publishTabs(true);
  }
  function renderMirrorMarks() {
    document.querySelectorAll('#tabwrap .tab[data-tid]').forEach(el => {
      const tab = tabs.find(x => String(x.id) === el.dataset.tid);
      el.classList.toggle('live-mirror', !!(session && tab?.liveMirror === session.id));
    });
  }

  // ── Chat ──────────────────────────────────────────────────────────────────
  const chat = h('aside', { id: 'live-chat', 'aria-label': 'Live chat' });
  $('app')?.appendChild(chat);
  function toggleChat() { chatOpen ? closeChat() : openChat(); }
  function openChat() {
    if (typeof _aiOpen !== 'undefined' && _aiOpen) closeAI();
    chatOpen = true; unread = 0;
    renderChat(); chat.classList.add('open');
    bridge?.resizeSidebar?.({ sidebarWidth: 340 });
    renderBar();
    setTimeout(() => chat.querySelector('textarea')?.focus(), 220);
  }
  function closeChat() {
    if (!chatOpen) return;
    chatOpen = false; chat.classList.remove('open');
    if (!(typeof _aiOpen !== 'undefined' && _aiOpen)) bridge?.resizeSidebar?.({ sidebarWidth: 0 });
    renderBar();
  }
  // The AI panel and chat share the right edge: opening one closes the other.
  if (typeof window.openAI === 'function') {
    const origOpenAI = window.openAI;
    window.openAI = function () { if (chatOpen) { chatOpen = false; chat.classList.remove('open'); renderBar(); } return origOpenAI.apply(this, arguments); };
  }

  function msgEl(m) {
    const mine = m.user_id === me?.uid;
    const when = new Date(m.created_at);
    return h('div', { class: 'lv-msg' + (mine ? ' mine' : '') },
      h('div', { class: 'lv-msg-head' },
        h('span', { class: 'lv-msg-dot', style: `background:${colorOf(m.user_id)}` }),
        h('span', { class: 'lv-msg-name', text: mine ? t('You') : nameOf(m.user_id) }),
        h('time', { class: 'lv-msg-time', datetime: m.created_at, text: when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })),
      h('div', { class: 'lv-msg-body', text: m.body }));
  }
  function renderChat() {
    const list = h('div', { class: 'lv-msgs scroll-thin' },
      messages.length ? messages.map(msgEl) : h('p', { class: 'lv-muted lv-empty', text: t('No messages yet') }));
    const input = h('textarea', { class: 'lv-input', rows: '2', maxlength: '2000', placeholder: t('Message everyone') });
    const err = h('p', { class: 'lv-error', role: 'alert' });
    const send = async () => {
      const body = input.value.trim(); if (!body) return;
      input.value = ''; err.textContent = '';
      const { error } = await client.from('live_messages').insert({ session_id: session.id, body });
      if (error) { err.textContent = friendly(error); input.value = body; }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    chat.replaceChildren(
      h('header', { class: 'lv-chat-head' },
        h('span', { class: 'lv-chat-title', text: t('Chat') }),
        h('span', { class: 'lv-muted', text: session ? session.name : '' }),
        h('button', { class: 'lv-icon', title: t('Close chat'), onclick: closeChat }, svg(ICON.close))),
      list,
      h('div', { class: 'lv-compose' }, input, h('button', { class: 'lv-icon send', title: t('Send'), onclick: send }, svg(ICON.send))),
      err);
    requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  }
  function onMessage(m) {
    if (!session || !m || messages.some(x => x.id === m.id)) return;
    messages.push(m);
    if (messages.length > 200) messages.shift();
    if (chatOpen) {
      const list = chat.querySelector('.lv-msgs');
      list?.querySelector('.lv-empty')?.remove();
      const stick = list && list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      list?.append(msgEl(m));
      if (stick) list.scrollTop = list.scrollHeight;
    } else if (m.user_id !== me?.uid) { unread++; renderBar(); }
  }

  // ── Toast ─────────────────────────────────────────────────────────────────
  const toast = h('div', { id: 'live-toast', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(toast);
  let toastTimer = 0;
  function flash(text) {
    toast.textContent = text; toast.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }

  function renderAll() { renderBar(); if (popOpen) renderPop(); if (chatOpen) renderChat(); renderMirrorMarks(); }

  // ── Resume after restart / react to sign-in changes ───────────────────────
  window.addEventListener('nova-user', async e => {
    const user = e.detail;
    if (!user) { if (session) await endLocal(); return; }
    if (session) return;
    let saved = null; try { saved = localStorage.getItem('novaLiveSession'); } catch {}
    if (!saved || !client) return;
    const { data } = await client.from('live_sessions').select('*').eq('id', saved).is('ended_at', null).maybeSingle();
    if (data) enter(data); else try { localStorage.removeItem('novaLiveSession'); } catch {}
  });

  window.NovaLive = { get session() { return session; }, openPop, leave };
  renderBar();
})();
