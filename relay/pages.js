// The few pages people see on the relay: sign in with a Nova account, then
// approve the AI app in Nova itself. They use Nova's own interface tokens
// (index.html: graphite surfaces, the blue accent, Segoe UI, the globe mark)
// and show a faithful copy of the bubble Nova will open. Plain HTML, no
// outside resources, strict CSP.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
:root{--bg:#202124;--surf:#35363a;--surf2:#292a2d;--bdr:#4a4c50;--txt:#e8eaed;--txtd:#9aa0a6;--txtm:#8e9297;
  --acc:#8ab4f8;--acc-a:rgba(138,180,248,.16);--on-acc:#202124;--ink:232,234,237;--red:#f28b82;
  --shadow:0 8px 28px rgba(0,0,0,.5);--ease:cubic-bezier(.2,.8,.2,1);color-scheme:dark}
@media (prefers-color-scheme:light){:root{--bg:#dee1e6;--surf:#fff;--surf2:#f8f9fa;--bdr:#dadce0;--txt:#1f1f1f;--txtd:#5f6368;--txtm:#70757a;
  --acc:#1a73e8;--acc-a:rgba(26,115,232,.12);--on-acc:#fff;--ink:60,64,67;--red:#d93025;--shadow:0 8px 28px rgba(0,0,0,.16);color-scheme:light}}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:32px 16px;
  background:var(--bg);color:var(--txt);font:13px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif}
main{width:min(360px,100%);background:var(--surf);border:1px solid var(--bdr);border-radius:16px;padding:24px;box-shadow:var(--shadow)}
.brand{display:flex;align-items:center;gap:8px;margin-bottom:20px}
.mark{width:32px;height:32px;border-radius:8px;background:var(--acc);color:var(--on-acc);display:grid;place-items:center;flex:none}
.mark svg{width:18px;height:18px}
.brand b{font-size:15px;font-weight:600}
.link{display:flex;align-items:center;gap:8px;margin-bottom:12px;color:var(--txtd);font-size:12px}
.link code{font:12px "Cascadia Code",Consolas,ui-monospace,monospace;color:var(--txt);background:rgba(var(--ink),.08);border-radius:4px;padding:2px 6px}
.link svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
h1{font-size:17px;font-weight:600;line-height:1.35;margin-bottom:8px}
p{color:var(--txtd)}
form{margin-top:20px}
label{display:block;font-size:12px;color:var(--txtd);margin-bottom:4px}
input{display:block;width:100%;margin-bottom:12px;padding:9px 12px;border-radius:8px;border:1px solid rgba(var(--ink),.12);
  background:rgba(var(--ink),.08);color:var(--txt);font:inherit;outline:none;transition:border-color 120ms var(--ease)}
input:focus{border-color:var(--acc)}
.btn{display:block;width:100%;margin-top:4px;padding:10px 12px;border-radius:8px;border:0;background:var(--acc);color:var(--on-acc);
  font-family:inherit;font-size:13px;font-weight:600;text-align:center;text-decoration:none;cursor:pointer;transition:opacity 120ms var(--ease),transform 120ms var(--ease)}
.btn:hover{opacity:.9}.btn:active{transform:scale(.98)}
.btn:focus-visible,input:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.btn.alt{margin-top:8px;background:rgba(var(--ink),.07);border:1px solid rgba(var(--ink),.12);color:var(--txt);font-weight:600}
.btn.alt:hover{opacity:1;background:rgba(var(--ink),.12)}
.or{display:flex;align-items:center;gap:8px;margin:12px 0 0;color:var(--txtm);font-size:11px}
.or::before,.or::after{content:"";flex:1;height:1px;background:rgba(var(--ink),.08)}
.err{margin-top:12px;padding:8px 12px;border-radius:8px;background:rgba(242,139,130,.12);color:var(--red);font-size:12px}
.note{margin-top:16px;padding-top:16px;border-top:1px solid rgba(var(--ink),.08);font-size:12px;color:var(--txtm)}
footer{font-size:11px;color:var(--txtm);text-align:center;max-width:360px}
/* The bubble Nova opens under the address bar (permission-prompt.html), shown so the person knows what to click */
.preview{margin-top:20px}
.preview-label{font-size:12px;color:var(--txtd);margin-bottom:8px;display:flex;align-items:center;gap:8px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--acc);flex:none;animation:wait 1.6s var(--ease) infinite}
@keyframes wait{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.dot{animation:none}}
.bubble{background:var(--surf2);border:1px solid var(--bdr);border-radius:12px;padding:16px 16px 12px;font-size:13px}
.bubble h2{font-size:14px;font-weight:600;margin-bottom:8px}
.bubble ul{list-style:none;padding:0;margin:0 0 12px}
.bubble li{display:flex;gap:12px;align-items:center;padding:4px 0}
.bubble li svg{width:18px;height:18px;flex:none;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.bubble li.detail{color:var(--txtd);font-size:12px;padding-left:30px}
.bubble .row{display:flex;justify-content:flex-end;gap:8px}
.bubble .row span{border-radius:8px;padding:6px 14px;background:rgba(var(--ink),.1);font-size:12px}
.bubble .row .allow{background:var(--acc);color:var(--on-acc);font-weight:600;box-shadow:0 0 0 2px var(--surf2),0 0 0 4px var(--acc)}
ol{margin:12px 0 0;padding-left:20px;color:var(--txtd)}ol li{margin-bottom:4px}
[hidden]{display:none!important}`;

const GLOBE = '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="11" cy="11" r="9" stroke-width="1.6"/><ellipse cx="11" cy="11" rx="3.5" ry="9" stroke-width="1.6"/><line x1="2" y1="11" x2="20" y2="11" stroke-width="1.3"/></svg>';
const LINK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h11M10 4.5L13.5 8 10 11.5"/></svg>';
const EXTERNAL = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11 3.5h5.5V9M16.5 3.5L9 11M14 12v3.5a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H8"/></svg>';
const FOOT = '<footer>Nova relay · Pages pass through it and are never stored</footer>';

function page(title, body, { nonce, script } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="color-scheme" content="dark light"><title>${esc(title)} · Nova</title><style>${STYLE}</style></head>
<body><main><div class="brand"><span class="mark">${GLOBE}</span><b>Nova</b></div>${body}</main>${FOOT}${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;
}
const appLink = client => `<div class="link"><code>${esc(client.host || client.name)}</code>${LINK}<span>Nova on your computer</span></div>`;

function signInPage({ request, client, email = '', error = '', google = false }) {
  return page('Sign in', `
${appLink(client)}
<h1>Connect ${esc(client.name)} to Nova</h1>
<p>${esc(client.name)} will use Nova on your computer, within the limits you set in Nova. Sign in with your Nova account.</p>
<form method="post" action="/authorize">
<input type="hidden" name="request" value="${esc(request)}">
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required value="${esc(email)}"${email ? '' : ' autofocus'}>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required${email ? ' autofocus' : ''}>
<button class="btn" type="submit">Sign in</button></form>
${google ? `<div class="or">or</div><a class="btn alt" href="/auth/google?request=${encodeURIComponent(request)}">Continue with Google</a>` : ''}
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<p class="note">Next, Nova asks you to approve ${esc(client.name)}. Nothing runs until you click Allow there.</p>`);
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
${appLink(client)}
<h1>Approve in Nova</h1>
<p>Signed in as ${esc(email)}.</p>
<div id="state">
<div data-state="waiting" class="preview">
<div class="preview-label"><span class="dot"></span>Nova shows this under its address bar. Click Allow</div>
<div class="bubble" aria-hidden="true">
<h2>${esc(client.name)} wants to</h2>
<ul><li>${EXTERNAL}<span>Use Nova on this computer from the web, through your Nova account</span></li>
<li class="detail">${esc(client.host)} · ${esc(email)}</li></ul>
<div class="row"><span>Block</span><span class="allow">Allow</span></div>
</div></div>
<div data-state="offline" hidden><p style="margin-top:16px">Nova isn't connected to your account yet</p><ol>
<li>Open Nova on your computer and sign in as ${esc(email)}</li>
<li>In Settings → AI Assistant → AI apps, turn on Let AI apps on the web use Nova</li></ol>
<button id="retry" class="btn" type="button" style="margin-top:16px">Try again</button></div>
<div data-state="denied" hidden><p class="err">Nova did not allow ${esc(client.name)}. Close this page, or connect again from ${esc(client.name)}.</p></div>
<div data-state="expired" hidden><p class="err">This request expired. Connect again from ${esc(client.name)}.</p></div>
</div>`, { nonce, script });
}

function messagePage(title, message) {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(message)}</p>`);
}

function homePage(publicUrl) {
  return page('Relay', `<h1>Nova relay</h1>
<p>Lets AI apps on the web, such as Claude, use Nova on your computer after you approve them in Nova.</p>
<label style="margin-top:20px">Connector address</label>
<div class="link" style="margin:0"><code>${esc(publicUrl)}/mcp</code></div>`);
}

module.exports = { signInPage, waitPage, messagePage, homePage, esc };
