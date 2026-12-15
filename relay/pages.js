// The few pages people see on the relay: sign in with a Nova account, then
// approve the AI app in Nova itself. Plain HTML, no outside resources, strict CSP.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
:root{color-scheme:dark light;--bg:#0f1115;--card:#171a21;--txt:#e8eaf0;--dim:#9aa1b2;--bdr:#2a2f3a;--acc:#7c8cff;--acc-a:rgba(124,140,255,.14);--red:#ff6b6b}
@media (prefers-color-scheme:light){:root{--bg:#f4f5f8;--card:#fff;--txt:#171a21;--dim:#5b6272;--bdr:#dfe2ea;--acc:#4b5cf0;--acc-a:rgba(75,92,240,.1)}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--txt);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:min(400px,92vw);background:var(--card);border:1px solid var(--bdr);border-radius:18px;padding:28px 28px 24px;box-shadow:0 18px 50px rgba(0,0,0,.25)}
.logo{display:flex;align-items:center;gap:10px;font-weight:650;font-size:15px;margin-bottom:18px}
.logo i{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,var(--acc),#b48cff);display:inline-block}
h1{font-size:19px;margin:0 0 6px}p{margin:0 0 14px;color:var(--dim)}.app{color:var(--txt);font-weight:600}
label{display:block;font-size:12px;color:var(--dim);margin:10px 0 4px}
input{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--bdr);background:transparent;color:var(--txt);font:inherit}
input:focus{outline:2px solid var(--acc-a);border-color:var(--acc)}
button,.btn{display:block;width:100%;margin-top:16px;padding:10px 12px;border-radius:10px;border:0;background:var(--acc);color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer;text-align:center;text-decoration:none}
.btn.alt{background:transparent;color:var(--txt);border:1px solid var(--bdr);margin-top:10px}
.err{color:var(--red);margin:12px 0 0;font-size:13px}.small{font-size:12px;margin-top:16px}
.wait{display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:12px;background:var(--acc-a);margin:6px 0 4px}
.dot{flex:none;width:10px;height:10px;margin-top:6px;border-radius:50%;background:var(--acc);animation:p 1.2s ease-in-out infinite}
@keyframes p{50%{opacity:.3}}ol{color:var(--dim);padding-left:20px;margin:0 0 6px}`;

function page(title, body, { nonce, script } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${esc(title)} · Nova</title><style>${STYLE}</style></head>
<body><main><div class="logo"><i></i>Nova Browser</div>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;
}

function signInPage({ request, client, email = '', error = '', google = false }) {
  return page('Sign in', `
<h1>Connect <span class="app">${esc(client.name)}</span> to Nova</h1>
<p>${esc(client.name)} (${esc(client.host)}) will be able to use Nova on your computer, within the limits you set in Nova. Sign in with your Nova account.</p>
<form method="post" action="/authorize">
<input type="hidden" name="request" value="${esc(request)}">
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required value="${esc(email)}">
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button></form>
${google ? `<a class="btn alt" href="/auth/google?request=${encodeURIComponent(request)}">Continue with Google</a>` : ''}
${error ? `<p class="err">${esc(error)}</p>` : ''}
<p class="small">Next, Nova on your computer asks you to approve ${esc(client.name)}. Nothing runs until you do.</p>`);
}

function waitPage({ pid, client, email, nonce }) {
  const script = `
const box=document.getElementById('state');
async function check(retry){
  try{
    const r=await fetch('/authorize/status?p=${encodeURIComponent(pid)}'+(retry?'&retry=1':''),{cache:'no-store'});
    const s=await r.json();
    if(s.redirect){location.replace(s.redirect);return;}
    for(const el of box.children) el.hidden = el.dataset.state !== s.state;
    if(s.state==='waiting'||s.state==='offline') setTimeout(()=>check(false), s.state==='offline'?3000:1200);
  }catch(e){setTimeout(()=>check(false),3000);}
}
document.getElementById('retry').addEventListener('click',()=>check(true));
check(false);`;
  return page('Approve in Nova', `
<h1>Approve in Nova</h1>
<p>Signed in as <span class="app">${esc(email)}</span>.</p>
<div id="state">
<div data-state="waiting"><div class="wait"><span class="dot"></span><div>Nova on your computer is asking whether <b>${esc(client.name)}</b> may use it. Click <b>Allow</b> there.</div></div></div>
<div data-state="offline" hidden><p>Nova isn't connected to your account yet:</p><ol>
<li>Open Nova on your computer and sign in as ${esc(email)}.</li>
<li>In Settings → AI Assistant → AI apps, turn on <b>Let AI apps on the web use Nova</b>.</li></ol>
<button id="retry" type="button">Try again</button></div>
<div data-state="denied" hidden><p class="err">Nova did not allow ${esc(client.name)}. Close this page, or connect again from ${esc(client.name)}.</p></div>
<div data-state="expired" hidden><p class="err">This request expired. Connect again from ${esc(client.name)}.</p></div>
</div>`, { nonce, script });
}

function messagePage(title, message) {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(message)}</p>`);
}

function homePage(publicUrl) {
  return page('Relay', `<h1>Nova relay</h1>
<p>Lets AI apps on the web, such as Claude, use Nova on your computer. Your pages are passed between them and never stored here.</p>
<p>Connector address: <span class="app">${esc(publicUrl)}/mcp</span></p>`);
}

module.exports = { signInPage, waitPage, messagePage, homePage, esc };
