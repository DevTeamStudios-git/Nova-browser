// Code the MCP connector runs inside web pages, in an isolated world: the page's
// own scripts can't see it, call it or change it. It is serialised with
// toString(), so it must not use anything from this file's scope.
//
// Element refs ("e12") point to elements found by the last snapshot or query.
// They reach into open shadow roots and same-origin iframes; cross-origin
// iframes are listed but not entered (their content is out of reach here).
// Password, card and one-time-code values are never returned.

function novaMcpLib() {
  'use strict';
  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),textarea,select,summary,details,label[for],[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=searchbox],[role=textbox],[role=slider],[role=spinbutton],[role=treeitem],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const SENSITIVE_NAME = /cc-|card.?(num|no)|cardnumber|\bcvc\b|\bcvv\b|csc|iban|\bssn\b|security.?code|one-time-code|otp|password|passcode|\bpin\b/i;
  let refs = [];        // [{ el, chain: [iframe elements from the top] }]

  const clean = (s, n = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  function isSensitive(el) {
    if (!el || el.nodeType !== 1) return false;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    const hint = [el.getAttribute('autocomplete'), el.name, el.id, el.getAttribute('aria-label'), el.placeholder].join(' ');
    return el.matches('input,textarea,[contenteditable=""],[contenteditable=true]') && SENSITIVE_NAME.test(hint);
  }
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0;
  }
  function labelOf(el) {
    const doc = el.ownerDocument;
    const by = el.getAttribute('aria-labelledby');
    if (by) { const t = by.split(/\s+/).map(id => doc.getElementById(id)?.innerText || '').join(' '); if (clean(t)) return clean(t, 100); }
    const aria = el.getAttribute('aria-label'); if (clean(aria)) return clean(aria, 100);
    if (el.labels && el.labels.length) { const t = [...el.labels].map(l => l.innerText).join(' '); if (clean(t)) return clean(t, 100); }
    const text = el.matches('input,textarea,select') ? '' : el.innerText;
    if (clean(text)) return clean(text, 100);
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type) && el.value) return clean(el.value, 100);
    return clean(el.placeholder || el.title || el.alt || el.getAttribute('name') || el.querySelector?.('img[alt]')?.alt || '', 100);
  }
  function valueOf(el) {
    if (isSensitive(el)) return el.value ? '«hidden»' : '';
    if (el.tagName === 'SELECT') return clean([...el.selectedOptions].map(o => o.text).join(', '), 80);
    if (el.matches('input,textarea')) {
      const type = (el.type || '').toLowerCase();
      if (['checkbox', 'radio'].includes(type)) return undefined;
      return clean(el.value, 80);
    }
    return undefined;
  }
  // Offset of an element's frame chain in top-level viewport coordinates.
  function frameOffset(chain) {
    let x = 0, y = 0;
    for (const f of chain) {
      const r = f.getBoundingClientRect();
      x += r.left + f.clientLeft + (parseFloat(getComputedStyleOf(f).paddingLeft) || 0);
      y += r.top + f.clientTop + (parseFloat(getComputedStyleOf(f).paddingTop) || 0);
    }
    return { x, y };
  }
  const getComputedStyleOf = el => el.ownerDocument.defaultView.getComputedStyle(el);

  // Walks the document, open shadow roots and same-origin iframes.
  function walk(root, chain, visit, frames) {
    const doc = root.ownerDocument || root;
    const it = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let el = it.currentNode.nodeType === 1 ? it.currentNode : it.nextNode(); el; el = it.nextNode()) {
      if (visit(el, chain) === false) return false;
      if (el.shadowRoot && walk(el.shadowRoot, chain, visit, frames) === false) return false;
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        let inner = null;
        try { inner = el.contentDocument; } catch {}
        if (inner?.documentElement) { if (walk(inner.documentElement, [...chain, el], visit, frames) === false) return false; }
        else if (frames) frames.push({ url: clean(el.src, 200), crossOrigin: true, label: clean(el.title || el.name, 60) });
      }
    }
  }
  function describe(el, chain, ref) {
    const off = frameOffset(chain);
    const r = el.getBoundingClientRect();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const out = { ref: 'e' + ref, tag: el.tagName.toLowerCase() };
    const role = el.getAttribute('role'); if (role) out.role = role;
    if (type) out.type = type;
    out.label = labelOf(el);
    if (el.href) out.href = clean(el.href, 200);
    const v = valueOf(el); if (v) out.value = v;
    if (['checkbox', 'radio'].includes(type) || ['checkbox', 'radio', 'switch'].includes(role)) out.checked = !!(el.checked || el.getAttribute('aria-checked') === 'true');
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.disabled = true;
    if (isSensitive(el)) out.sensitive = true;
    if (chain.length) out.inFrame = true;
    const top = r.top + off.y, left = r.left + off.x;
    out.inView = top < innerHeight && top + r.height > 0 && left < innerWidth && left + r.width > 0;
    return out;
  }
  function addRef(el, chain) {
    const i = refs.findIndex(r => r.el === el);
    if (i >= 0) return i;
    refs.push({ el, chain });
    return refs.length - 1;
  }
  function resolve({ ref, selector }) {
    if (selector) {
      let found = null, foundChain = [];
      walk(document.documentElement, [], (el, chain) => {
        if (el.matches(selector)) { found = el; foundChain = chain; return false; }
      });
      if (!found) throw new Error(`No element matches ${selector}`);
      return { el: found, chain: foundChain, ref: addRef(found, foundChain) };
    }
    const n = Number(String(ref ?? '').replace(/^e/, ''));
    const r = Number.isInteger(n) ? refs[n] : null;
    if (!r || !r.el.isConnected) throw new Error(`Element ${ref} is gone. Take a new snapshot.`);
    return { ...r, ref: n };
  }

  // Interactive elements, in reading order.
  function snapshot({ all = false, max = 250 } = {}) {
    refs = [];
    const elements = [], frames = [];
    let more = 0;
    walk(document.documentElement, [], (el, chain) => {
      if (!el.matches(INTERACTIVE) || !visible(el)) return;
      if (el.tagName === 'LABEL' && el.control) return; // its control is listed
      const d = describe(el, chain, refs.length);
      if (!all && !d.inView) return;
      if (elements.length >= max) { more++; return; }
      refs.push({ el, chain });
      elements.push(d);
    }, frames);
    return { url: location.href, title: document.title, elements, more, frames,
             scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight, viewport: innerHeight } };
  }

  function rectOf(target) {
    const { el, chain } = target;
    const off = frameOffset(chain);
    const r = el.getBoundingClientRect();
    return { x: r.left + off.x, y: r.top + off.y, width: r.width, height: r.height };
  }
  // Where to click, and what the element is, after scrolling it into view.
  function locate(args) {
    const t = resolve(args);
    if (args.scroll !== false) t.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = rectOf(t);
    const el = t.el;
    const type = (el.getAttribute('type') || '').toLowerCase();
    const submits = type === 'submit' || type === 'image' || (el.tagName === 'BUTTON' && !!el.form && (type || 'submit') === 'submit');
    return { ref: 'e' + t.ref, x: r.x + r.width / 2, y: r.y + r.height / 2, rect: r, label: labelOf(el), tag: el.tagName.toLowerCase(),
             sensitive: isSensitive(el), submits, disabled: !!el.disabled,
             editable: el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]),textarea,[contenteditable=""],[contenteditable=true]') || el.isContentEditable,
             inView: r.y < innerHeight && r.y + r.height > 0 };
  }
  // The element under a point (top-level viewport coordinates).
  function atPoint({ x, y }) {
    let doc = document, ox = 0, oy = 0, el = null;
    for (let depth = 0; depth < 8; depth++) {
      el = doc.elementFromPoint(x - ox, y - oy);
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x - ox, y - oy); if (!inner || inner === el) break; el = inner; }
      if (!el || !(el.tagName === 'IFRAME' || el.tagName === 'FRAME')) break;
      let inner = null; try { inner = el.contentDocument; } catch {}
      if (!inner) break;
      const r = el.getBoundingClientRect(); ox += r.left + el.clientLeft; oy += r.top + el.clientTop; doc = inner;
    }
    if (!el) return null;
    const target = el.closest('a,button,input,select,textarea,[role=button],[role=link]') || el;
    const type = (target.getAttribute('type') || '').toLowerCase();
    return { tag: target.tagName.toLowerCase(), label: labelOf(target), sensitive: isSensitive(target),
             submits: type === 'submit' || (target.tagName === 'BUTTON' && !!target.form && (type || 'submit') === 'submit'),
             editable: target.matches('input,textarea,[contenteditable=""],[contenteditable=true]') };
  }
  function focus(args) { const t = resolve(args); t.el.scrollIntoView({ block: 'center', behavior: 'instant' }); t.el.focus(); return { ok: t.el.ownerDocument.activeElement === t.el }; }
  function selectAllInFocused() {
    let el = document.activeElement;
    while (el && (el.tagName === 'IFRAME' || el.shadowRoot?.activeElement)) {
      if (el.shadowRoot?.activeElement) { el = el.shadowRoot.activeElement; continue; }
      try { el = el.contentDocument.activeElement; } catch { break; }
    }
    if (el?.select) el.select(); else el?.ownerDocument.execCommand('selectAll');
    return { sensitive: isSensitive(el) };
  }
  function focusedInfo() {
    let el = document.activeElement;
    while (el && (el.tagName === 'IFRAME' || el.shadowRoot?.activeElement)) {
      if (el.shadowRoot?.activeElement) { el = el.shadowRoot.activeElement; continue; }
      try { el = el.contentDocument.activeElement; } catch { return { crossOrigin: true }; }
    }
    if (!el || el === document.body) return { none: true };
    const form = el.form;
    // Searching is not a consequential submit: search fields, search forms, and
    // forms sent with GET (they only open a results address).
    const searchy = /search/i.test([el.type, el.getAttribute('role'), form?.getAttribute('role'), form?.action, el.getAttribute('aria-label'), el.placeholder].join(' '))
      || /^(q|query|search|s|k|keywords?|term|text)$/i.test(el.name || '')
      || (!!form && (form.getAttribute('method') || 'get').toLowerCase() === 'get');
    return { tag: el.tagName.toLowerCase(), label: labelOf(el), sensitive: isSensitive(el), inForm: !!form && !searchy,
             editable: el.matches('input,textarea,[contenteditable=""],[contenteditable=true]') || el.isContentEditable };
  }
  function scroll({ direction = 'down', amount, ref, selector }) {
    const dy = { down: 1, up: -1 }[direction] || 0, dx = { right: 1, left: -1 }[direction] || 0;
    const target = ref || selector ? resolve({ ref, selector }).el : null;
    const box = target || document.scrollingElement || document.documentElement;
    const h = target ? target.clientHeight : innerHeight, w = target ? target.clientWidth : innerWidth;
    const px = amount ? Number(amount) : Math.round((dy ? h : w) * 0.8);
    box.scrollBy({ top: dy * px, left: dx * px, behavior: 'instant' });
    return { y: Math.round(scrollY), height: document.documentElement.scrollHeight, viewport: innerHeight };
  }
  function scrollTo(args) { const t = resolve(args); t.el.scrollIntoView({ block: args.block || 'center', behavior: 'instant' }); return { ok: true }; }

  // ── Reading ───────────────────────────────────────────────────────────────
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS']);
  function root(selector) {
    if (!selector) return document.body || document.documentElement;
    const t = resolve({ selector }); return t.el;
  }
  function text({ selector, max = 20000 } = {}) {
    const parts = [];
    const r = root(selector);
    parts.push(r.innerText || '');
    if (!selector) walk(document.documentElement, [], (el, chain) => {
      if (chain.length && el.tagName === 'BODY') parts.push('\n[frame] ' + (el.innerText || ''));
    });
    const s = parts.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return { url: location.href, title: document.title, text: s.slice(0, max), truncated: s.length > max, length: s.length };
  }
  function markdown({ selector, max = 20000 } = {}) {
    const out = [];
    const inline = node => {
      let s = '';
      for (const c of node.childNodes) {
        if (c.nodeType === 3) s += c.textContent.replace(/\s+/g, ' ');
        else if (c.nodeType === 1 && !SKIP.has(c.tagName) && visibleNode(c)) {
          const t = c.tagName;
          if (t === 'A' && c.href) { const l = inline(c).trim(); s += l ? `[${l}](${c.href})` : ''; }
          else if (t === 'STRONG' || t === 'B') s += `**${inline(c).trim()}**`;
          else if (t === 'EM' || t === 'I') s += `*${inline(c).trim()}*`;
          else if (t === 'CODE') s += '`' + c.textContent + '`';
          else if (t === 'BR') s += '\n';
          else if (t === 'IMG') s += c.alt ? `![${clean(c.alt, 80)}]` : '';
          else if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') s += '';
          else s += inline(c);
        }
      }
      return s;
    };
    const visibleNode = el => { const cs = getComputedStyleOf(el); return cs.display !== 'none' && cs.visibility !== 'hidden'; };
    const block = (el, depth) => {
      if (SKIP.has(el.tagName) || !visibleNode(el)) return;
      const t = el.tagName;
      if (/^H[1-6]$/.test(t)) { out.push('#'.repeat(+t[1]) + ' ' + clean(inline(el), 300)); return; }
      if (t === 'P' || t === 'BLOCKQUOTE' || t === 'FIGCAPTION') { const s = inline(el).trim(); if (s) out.push((t === 'BLOCKQUOTE' ? '> ' : '') + s); return; }
      if (t === 'PRE') { out.push('```\n' + el.innerText + '\n```'); return; }
      if (t === 'UL' || t === 'OL') {
        let n = 1;
        for (const li of el.children) if (li.tagName === 'LI') out.push('  '.repeat(depth) + (t === 'OL' ? `${n++}. ` : '- ') + clean(inline(li), 400));
        return;
      }
      if (t === 'TABLE') { out.push(tableMarkdown(el)); return; }
      if (t === 'HR') { out.push('---'); return; }
      const hasBlock = [...el.children].some(c => /^(DIV|P|H[1-6]|UL|OL|TABLE|PRE|SECTION|ARTICLE|MAIN|HEADER|FOOTER|NAV|ASIDE|BLOCKQUOTE|FIGURE|FORM|DL)$/.test(c.tagName));
      if (!hasBlock) { const s = inline(el).trim(); if (s) out.push(s); return; }
      for (const c of el.children) block(c, depth + (t === 'LI' ? 1 : 0));
      if (el.shadowRoot) for (const c of el.shadowRoot.children) block(c, depth);
    };
    const tableMarkdown = table => {
      const rows = [...table.rows].map(r => [...r.cells].map(c => clean(c.innerText, 120).replace(/\|/g, '\\|')));
      if (!rows.length) return '';
      const w = Math.max(...rows.map(r => r.length));
      const line = r => '| ' + Array.from({ length: w }, (_, i) => r[i] || '').join(' | ') + ' |';
      return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n');
    };
    block(root(selector), 0);
    const s = out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    return { url: location.href, title: document.title, markdown: s.slice(0, max), truncated: s.length > max, length: s.length };
  }
  function html({ selector, max = 50000 } = {}) {
    const r = selector ? root(selector) : document.documentElement;
    const copy = r.cloneNode(true);
    copy.querySelectorAll?.('input').forEach(i => { if (isSensitive(i) || (i.getAttribute('type') || '').toLowerCase() === 'password') i.removeAttribute('value'); });
    copy.querySelectorAll?.('script').forEach(s => { s.textContent = ''; });
    const s = copy.outerHTML;
    return { url: location.href, html: s.slice(0, max), truncated: s.length > max, length: s.length };
  }
  function links({ max = 300 } = {}) {
    const list = [];
    walk(document.documentElement, [], el => {
      if (el.tagName === 'A' && el.href && list.length < max && visible(el)) list.push({ ref: 'e' + addRef(el, []), text: labelOf(el), href: el.href });
    });
    return { url: location.href, links: list };
  }
  function images({ max = 200 } = {}) {
    const list = [];
    walk(document.documentElement, [], el => {
      if (el.tagName === 'IMG' && list.length < max && visible(el)) list.push({ src: clean(el.currentSrc || el.src, 300), alt: clean(el.alt, 150), width: el.naturalWidth, height: el.naturalHeight });
    });
    return { url: location.href, images: list };
  }
  function forms() {
    const list = [];
    walk(document.documentElement, [], (el, chain) => {
      if (el.tagName !== 'FORM') return;
      const fields = [...el.elements].filter(f => f.type !== 'hidden' && (visible(f) || f.type === 'file')).map(f => {
        const d = describe(f, chain, addRef(f, chain));
        if (f.required) d.required = true;
        if (f.tagName === 'SELECT') d.options = [...f.options].slice(0, 50).map(o => clean(o.text, 60));
        return d;
      });
      list.push({ ref: 'e' + addRef(el, chain), name: clean(el.getAttribute('name') || el.id || el.getAttribute('aria-label'), 60), action: clean(el.action, 200), method: (el.method || 'get').toLowerCase(), search: isSearchForm(el), fields });
    });
    return { url: location.href, forms: list };
  }
  function tables({ max = 20 } = {}) {
    const list = [];
    walk(document.documentElement, [], el => {
      if (el.tagName !== 'TABLE' || list.length >= max || !visible(el)) return;
      const rows = [...el.rows].slice(0, 200).map(r => [...r.cells].map(c => clean(c.innerText, 200)));
      list.push({ caption: clean(el.caption?.innerText, 120), rows });
    });
    return { url: location.href, tables: list };
  }
  function metadata() {
    const meta = {};
    for (const m of document.querySelectorAll('meta[name],meta[property]')) {
      const k = m.getAttribute('name') || m.getAttribute('property');
      if (/^(description|keywords|author|og:|twitter:|robots|theme-color)/i.test(k)) meta[k] = clean(m.content, 300);
    }
    return { url: location.href, title: document.title, lang: document.documentElement.lang,
             canonical: document.querySelector('link[rel=canonical]')?.href || '', meta,
             headings: [...document.querySelectorAll('h1,h2')].slice(0, 30).map(h => `${h.tagName.toLowerCase()}: ${clean(h.innerText, 150)}`) };
  }
  function selection() { return { text: String(getSelection?.() || '').slice(0, 20000) }; }
  function element(args) {
    const t = resolve(args);
    const el = t.el;
    const attrs = {};
    for (const a of el.attributes) if (a.name !== 'value' || !isSensitive(el)) attrs[a.name] = clean(a.value, 200);
    return { ...describe(el, t.chain, t.ref), rect: rectOf(t), attributes: attrs, text: clean(el.innerText, 2000) };
  }
  function query({ selector, max = 50 }) {
    const list = [];
    walk(document.documentElement, [], (el, chain) => {
      if (list.length < max && el.matches(selector)) list.push(describe(el, chain, addRef(el, chain)));
    });
    return { selector, count: list.length, elements: list };
  }
  function has({ selector, text: needle, visibleOnly = true }) {
    let hit = false;
    if (selector) walk(document.documentElement, [], el => { if (el.matches(selector) && (!visibleOnly || visible(el))) { hit = true; return false; } });
    if (needle) hit = (document.body?.innerText || '').toLowerCase().includes(String(needle).toLowerCase());
    return hit;
  }
  function resources() { return performance.getEntriesByType('resource').length; }

  // ── Forms ─────────────────────────────────────────────────────────────────
  // Values are set with the element's own setter and announced with input and
  // change events, which frameworks (React, Vue…) listen to.
  function setProp(el, prop, value) {
    for (let p = el; p; p = Object.getPrototypeOf(p)) {
      const d = Object.getOwnPropertyDescriptor(p, prop);
      if (d?.set) { d.set.call(el, value); return; }
    }
    el[prop] = value;
  }
  function fire(el) {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function fieldKind(el) {
    if (el.tagName === 'SELECT') return 'select';
    if (el.tagName === 'TEXTAREA') return 'text';
    if (el.tagName !== 'INPUT') return el.isContentEditable ? 'editable' : null;
    const t = (el.type || 'text').toLowerCase();
    if (t === 'checkbox' || t === 'radio') return t;
    if (['date', 'time', 'datetime-local', 'month', 'week'].includes(t)) return 'date';
    if (t === 'range') return 'range';
    if (t === 'file') return 'file';
    if (['button', 'submit', 'reset', 'image', 'hidden'].includes(t)) return null;
    return 'text';
  }
  const FORMATS = { date: 'YYYY-MM-DD', time: 'HH:MM', 'datetime-local': 'YYYY-MM-DDTHH:MM', month: 'YYYY-MM', week: 'YYYY-W01' };
  function guard(t) {
    if (isSensitive(t.el)) throw new Error('Nova never lets AI apps fill password, payment or one-time-code fields. Use autofill_login for saved passwords, or request_user_takeover.');
    if (t.el.disabled || t.el.readOnly) throw new Error(`e${t.ref} is disabled or read-only`);
  }
  function pickOptions(el, wanted) {
    const want = (Array.isArray(wanted) ? wanted : [wanted]).map(v => String(v));
    const opts = [...el.options];
    const norm = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
    const found = want.map(w => opts.find(o => o.value === w) || opts.find(o => norm(o.text) === norm(w)) || opts.find(o => norm(o.text).includes(norm(w)) && norm(w)));
    const missing = want.filter((w, i) => !found[i]);
    if (missing.length) throw new Error(`No option "${missing[0]}". Options: ${opts.slice(0, 30).map(o => o.text.trim()).join(' | ')}`);
    if (found.length > 1 && !el.multiple) throw new Error('This list takes one choice');
    if (found.some(o => o.disabled)) throw new Error('That option is disabled');
    if (el.multiple) for (const o of opts) o.selected = found.includes(o);
    else setProp(el, 'value', found[0].value);
    fire(el);
    return [...el.selectedOptions].map(o => clean(o.text, 80));
  }
  function setField({ ref, selector, value, checked, kind: only }) {
    const t = resolve({ ref, selector });
    const el = t.el;
    const kind = fieldKind(el);
    const role = el.getAttribute('role');
    // ARIA checkboxes and switches: the tool clicks them like a person would.
    if (!kind && ['checkbox', 'switch', 'radio', 'menuitemcheckbox'].includes(role) && (only === 'check' || checked != null)) {
      const on = el.getAttribute('aria-checked') === 'true';
      return { ref: 'e' + t.ref, kind: role, checked: on, click: on !== !!checked ? locate({ ref: 'e' + t.ref }) : null };
    }
    if (!kind) throw new Error(`e${t.ref} is not a form field${role === 'combobox' || role === 'listbox' ? ' (a custom list: click it, then click the option)' : ''}`);
    guard(t);
    if (only === 'check' && kind !== 'checkbox' && kind !== 'radio') throw new Error(`e${t.ref} is not a checkbox or radio button`);
    if (only === 'select' && kind !== 'select') throw new Error(`e${t.ref} is not a list (select). For custom lists, click it, then click the option.`);
    if (only === 'date' && kind !== 'date') throw new Error(`e${t.ref} is not a date or time field`);
    if (only === 'range' && kind !== 'range') throw new Error(`e${t.ref} is not a slider${role === 'slider' ? ' input (an ARIA slider: focus it and press arrow keys)' : ''}`);
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (kind === 'file') throw new Error('Use upload_file for file fields');
    if (kind === 'checkbox' || kind === 'radio') {
      const want = checked != null ? !!checked : !(value === false || /^(false|off|no|0|)$/i.test(String(value ?? 'true')));
      if (kind === 'radio' && !want) throw new Error('A radio button is turned off by choosing another one');
      if (el.checked !== want) el.click();
      return { ref: 'e' + t.ref, kind, checked: el.checked };
    }
    if (kind === 'select') return { ref: 'e' + t.ref, kind, selected: pickOptions(el, value) };
    if (kind === 'editable') {
      el.focus();
      el.ownerDocument.execCommand('selectAll');
      el.ownerDocument.execCommand('insertText', false, String(value ?? ''));
      return { ref: 'e' + t.ref, kind, value: clean(el.innerText, 80) };
    }
    const v = String(value ?? '');
    el.focus?.();
    setProp(el, 'value', v);
    fire(el);
    if (kind === 'date' && v && el.value !== v) { setProp(el, 'value', ''); throw new Error(`Use the format ${FORMATS[el.type] || 'the field expects'} for this field`); }
    if (kind === 'range') return { ref: 'e' + t.ref, kind, value: el.value, min: el.min || '0', max: el.max || '100' };
    return { ref: 'e' + t.ref, kind, value: valueOf(el) };
  }
  function clearField({ ref, selector }) {
    const t = resolve({ ref, selector });
    const kind = fieldKind(t.el);
    if (!kind || kind === 'checkbox' || kind === 'radio' || kind === 'range') throw new Error(`e${t.ref} cannot be cleared${kind === 'checkbox' ? ' (use set_checkbox)' : ''}`);
    if (isSensitive(t.el)) throw new Error('Nova does not touch password, payment or one-time-code fields');
    if (t.el.disabled || t.el.readOnly) throw new Error(`e${t.ref} is disabled or read-only`);
    if (kind === 'file') { setProp(t.el, 'value', ''); fire(t.el); return { ref: 'e' + t.ref, kind }; }
    if (kind === 'select') { t.el.selectedIndex = t.el.multiple ? -1 : 0; fire(t.el); return { ref: 'e' + t.ref, kind, selected: [...t.el.selectedOptions].map(o => clean(o.text, 80)) }; }
    if (kind === 'editable') { t.el.focus(); t.el.ownerDocument.execCommand('selectAll'); t.el.ownerDocument.execCommand('delete'); return { ref: 'e' + t.ref, kind }; }
    setProp(t.el, 'value', ''); fire(t.el);
    return { ref: 'e' + t.ref, kind };
  }
  // Searching is not a consequential submit (same rule as Enter in focusedInfo).
  function isSearchForm(form) {
    const named = [...form.elements].some(f => /^(q|query|search|s|k|keywords?|term)$/i.test(f.name || '') || (f.type || '').toLowerCase() === 'search');
    return named || /search/i.test([form.getAttribute('role'), form.action, form.id, form.className].join(' ')) || (form.getAttribute('method') || 'get').toLowerCase() === 'get';
  }
  function formFor({ ref, selector }) {
    const t = resolve({ ref, selector });
    const form = t.el.tagName === 'FORM' ? t.el : t.el.form || t.el.closest('form');
    if (!form) throw new Error(`e${t.ref} is not in a form`);
    return { form, t };
  }
  function formInfo(args) {
    const { form } = formFor(args);
    return { action: clean(form.action, 200), method: (form.method || 'get').toLowerCase(), search: isSearchForm(form), label: labelOf(form) || clean(form.getAttribute('name') || form.id, 60) };
  }
  function submitForm(args) {
    const { form } = formFor(args);
    const submitter = args.submitter ? resolve({ ref: args.submitter }).el : null;
    const invalid = [...form.elements].filter(f => f.willValidate && !f.checkValidity());
    if (invalid.length) {
      invalid[0].reportValidity?.();
      return { submitted: false, invalid: invalid.slice(0, 10).map(f => ({ ref: 'e' + addRef(f, []), label: labelOf(f), message: f.validationMessage })) };
    }
    form.requestSubmit(submitter && (submitter.form === form) ? submitter : undefined);
    return { submitted: true };
  }
  // Fills a saved login into the page. The values come from Nova's vault and are never returned.
  function fillLogin({ username, password }) {
    let pw = null, chainOf = [];
    walk(document.documentElement, [], (el, chain) => {
      if (el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'password' && visible(el) && !el.disabled) { pw = el; chainOf = chain; return false; }
    });
    if (!pw) throw new Error('No visible password field on this page');
    const scope = pw.form || pw.ownerDocument;
    const candidates = [...scope.querySelectorAll('input')].filter(i => i !== pw && visible(i) && !i.disabled && /^(text|email|tel|)$/i.test(i.type || '')
      && (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING));
    const user = candidates.find(i => /username|email/i.test(i.autocomplete || '')) || candidates[candidates.length - 1] || null;
    if (user && username) { user.focus(); setProp(user, 'value', username); fire(user); }
    pw.focus(); setProp(pw, 'value', password); fire(pw);
    return { filled: true, username_field: !!user, ref: 'e' + addRef(pw, chainOf) };
  }
  // Tags a file field so the main process can find it through the DevTools protocol.
  function markUpload({ ref, selector, token }) {
    let el;
    if (ref || selector) el = resolve({ ref, selector }).el;
    else {
      const all = [];
      walk(document.documentElement, [], e => { if (e.tagName === 'INPUT' && (e.type || '').toLowerCase() === 'file') all.push(e); });
      if (all.length !== 1) throw new Error(all.length ? `The page has ${all.length} file fields: give a ref (get_forms lists them)` : 'No file field on this page');
      el = all[0];
    }
    if (el.tagName !== 'INPUT' || (el.type || '').toLowerCase() !== 'file') throw new Error('That element is not a file field');
    if (el.disabled) throw new Error('That file field is disabled');
    el.setAttribute('data-nova-upload', token);
    return { multiple: el.multiple, accept: el.accept || '', label: labelOf(el) };
  }

  return { snapshot, locate, atPoint, focus, selectAllInFocused, focusedInfo, scroll, scrollTo, text, markdown, html, links,
           images, forms, tables, metadata, selection, element, query, has, resources, rect: a => rectOf(resolve(a)),
           setField, clearField, formInfo, submitForm, fillLogin, markUpload };
}

const PAGE_WORLD = 1339;
// Builds the code for one call. The library is created once per page load.
// Errors come back as { error } (a thrown error would only reach main as
// "Script failed to execute"), so the AI app reads the real reason.
function pageCall(fn, args = {}) {
  return `(() => { try { return { value: (globalThis.__novaMcpLib ||= (${novaMcpLib.toString()})()).${fn}(${JSON.stringify(args)}) }; }
    catch (e) { return { error: String(e && e.message || e) }; } })()`;
}

module.exports = { pageCall, PAGE_WORLD, novaMcpLib };
