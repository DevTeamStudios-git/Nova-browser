// End to end check of the phase 2 tools: forms and files, dialogs and site
// permissions, downloads and documents. Real Nova, real MCP client over HTTP.
// Downloads go to a temporary folder, never the user's own.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'nova-mcp2-test-')));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-mcp2-downloads-'));
app.setPath('downloads', downloads);
app.commandLine.appendSwitch('disable-gpu');
// A scaled display (125%), where screenshots once came back larger than the
// page coordinates click_at uses.
app.commandLine.appendSwitch('force-device-scale-factor', '1.25');
const timer = setTimeout(() => { console.error('Phase 2 smoke test timed out'); app.exit(1); }, 150000);
const delay = ms => new Promise(r => setTimeout(r, ms));
async function until(predicate, what = 'browser state') {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await delay(100); }
  throw Error('Timed out waiting for ' + what);
}
const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const main = new Module(path.join(root, 'main.js'), module);
main.filename = path.join(root, 'main.js');
main.paths = Module._nodeModulePaths(root);
main._compile(source + '\nmodule.exports = { windowContexts, createWindow, getMcp: () => mcp, vault };', main.filename);
const api = main.exports;
const { Client } = require(path.join(root, 'node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js'));
const { StreamableHTTPClientTransport } = require(path.join(root, 'node_modules/@modelcontextprotocol/sdk/dist/cjs/client/streamableHttp.js'));

const FORM = `<!doctype html><title>Form fixture</title>
<form id="f" action="/done" method="post">
<label>Full name <input name="name" required></label>
<label>Email <input name="email" type="email"></label>
<label>Country <select name="country"><option value="">Choose</option><option value="fr">France</option><option value="jp">Japan</option></select></label>
<label>Toppings <select name="toppings" multiple><option>Cheese</option><option>Olives</option><option>Basil</option></select></label>
<label><input type="checkbox" name="news" checked> Newsletter</label>
<label><input type="radio" name="size" value="s"> Small</label><label><input type="radio" name="size" value="l"> Large</label>
<label>Arrival <input type="date" name="arrival"></label>
<label>Volume <input type="range" name="volume" min="0" max="10"></label>
<label>Notes <textarea name="notes"></textarea></label>
<label>Card number <input name="cardnumber" autocomplete="cc-number"></label>
<label>Attachment <input type="file" name="doc" id="doc"></label>
<button type="submit">Send order</button></form>
<form id="s" action="/search"><input name="q" aria-label="Search"></form>
<script>window.inputs = 0; document.addEventListener('input', () => window.inputs++, true);</script>`;
const LOGIN = `<!doctype html><title>Login fixture</title><form action="/in" method="post"><label>User <input name="user" autocomplete="username"></label>
<label>Password <input type="password" name="pw" id="pw"></label><button>Sign in</button></form>`;
const DIALOGS = `<!doctype html><title>Dialogs</title>
<button onclick="document.title='confirm:'+confirm('Keep going?')">Ask me</button>
<button onclick="alert('Saved!'); document.title='alerted'">Alert</button>
<button onclick="document.title='prompt:'+prompt('Your name?','Ana')">Prompt</button>
<button onclick="document.title='risky:'+confirm('Delete everything?')">Wipe</button>`;
const LEAVE = `<!doctype html><title>Unsaved</title><input aria-label="Draft"><script>addEventListener('beforeunload', e => { e.preventDefault(); e.returnValue = ''; });</script>`;
// A canvas board that logs pointer events, like a chess game drawn on a canvas.
const BOARD = `<!doctype html><title>Board</title><style>body{margin:0}#w{padding:137px 0 0 211px}canvas{width:448px;height:448px;display:block}</style>
<div id="w"><canvas id="c" width="896" height="896"></canvas></div><script>
const c = document.getElementById('c'), g = c.getContext('2d'); window.events = []; let down = 0;
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { g.fillStyle = (r + f) % 2 ? '#769656' : '#eeeed2'; g.fillRect(f * 112, r * 112, 112, 112); }
const sq = e => { const b = c.getBoundingClientRect(); return 'abcdefgh'[Math.floor((e.clientX - b.left) / 56)] + (8 - Math.floor((e.clientY - b.top) / 56)); };
for (const t of ['pointerdown', 'pointermove', 'pointerup']) c.addEventListener(t, e => {
  if (t === 'pointerdown') down = performance.now();
  if (t !== 'pointermove' || e.buttons) window.events.push({ t, sq: sq(e), held: t === 'pointerup' ? performance.now() - down : 0 });
});
</script>`;
const PERM = `<!doctype html><title>Perm</title><button onclick="Notification.requestPermission().then(p => document.title = 'perm:' + p)">Notify me</button>`;

app.whenReady().then(async () => {
  // A small PDF made by Chromium itself.
  const maker = new BrowserWindow({ show: false });
  await maker.loadURL('data:text/html,<h1>Hello PDF world</h1><p>Second line</p>');
  const pdf = await maker.webContents.printToPDF({});
  maker.destroy();

  const posted = [];
  const servers = [];
  const site = http.createServer((req, res) => {
    const send = (body, type = 'text/html', extra = {}) => { res.writeHead(200, { 'Content-Type': type, ...extra }); res.end(body); };
    if (req.method === 'POST') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { posted.push({ url: req.url, body: b }); send(`<!doctype html><title>Done</title><p>${b.replace(/</g, '&lt;')}</p>`); }); return; }
    if (req.url === '/form') return send(FORM);
    if (req.url === '/login') return send(LOGIN);
    if (req.url === '/dialogs') return send(DIALOGS);
    if (req.url === '/leave') return send(LEAVE);
    if (req.url === '/perm') return send(PERM);
    if (req.url.startsWith('/search')) return send('<!doctype html><title>Results</title>results');
    if (req.url === '/board') return send(BOARD);
    if (req.url === '/notes.txt') return send('Line one\nLine two from a download', 'text/plain', { 'Content-Disposition': 'attachment; filename="notes.txt"' });
    if (req.url === '/doc.pdf') return send(pdf, 'application/pdf', { 'Content-Disposition': 'attachment; filename="doc.pdf"' });
    if (req.url === '/view.pdf') return send(pdf, 'application/pdf');
    if (req.url === '/slow.bin') { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slow.bin"', 'Content-Length': '10000000' }); const t = setInterval(() => res.write(Buffer.alloc(1000)), 100); res.on('close', () => clearInterval(t)); return; }
    send('<!doctype html><title>Home</title>home');
  });
  servers.push(site);
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${site.address().port}`;

  await until(() => api.windowContexts.size > 0);
  const ctx = [...api.windowContexts.values()][0];
  const win = ctx.mainWindow;
  await until(() => !win.webContents.isLoading());
  await until(() => win.webContents.executeJavaScript('typeof addTab === "function" && !!window.NovaMcp'));
  const ui = code => win.webContents.executeJavaScript(code);
  const mcpPort = 47900 + Math.floor(Math.random() * 1000);
  await ui(`novaBridge.mcp('mcp-set-port', { port: ${mcpPort} })`);
  assert.equal((await ui(`novaBridge.mcp('mcp-set-enabled', { enabled: true })`)).running, true);
  const added = await ui(`novaBridge.mcp('mcp-add-client', { name: 'Test app' })`);
  const client = new Client({ name: 'nova-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${added.token}` } } }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 86);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
    return { ...r, text: (r.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n') };
  };
  const json = r => JSON.parse(r.text.replace(/^[^[{]*/, '').replace(/\n\n(The page|A page)[\s\S]*$/, ''));
  const view = () => ctx.views.get(ctx.activeViewId);
  const page = code => view().webContents.executeJavaScript(code);
  const bubble = async () => {
    await until(() => ctx.promptView && win.contentView.children.at(-1) === ctx.promptView && ctx.prompt, 'the bubble');
    const pv = ctx.promptView.webContents;
    await until(() => pv.executeJavaScript("document.querySelector('.bubble').classList.contains('in')"), 'the bubble to show');
    return pv;
  };
  const open = async (url, title) => {
    const r = await call('navigate', { url });
    assert.ok(!r.isError, r.text);
    await until(() => view()?.webContents.getTitle() === title, title);
  };

  // ── Forms ────────────────────────────────────────────────────────────────
  assert.ok(!(await call('new_tab', { url: base + '/form' })).isError);
  await until(() => view()?.webContents.getTitle() === 'Form fixture', 'the form');
  const forms = json(await call('get_forms')).forms;
  const f = forms[0];
  const field = label => f.fields.find(x => x.label.startsWith(label))?.ref;
  assert.equal(f.search, false);
  assert.equal(forms[1].search, true, 'a GET form with a q field is a search');
  assert.ok(field('Attachment'), 'file fields are listed');
  let r = await call('fill_form', { fields: [
    { ref: field('Full name'), value: 'Ada Lovelace' }, { ref: field('Email'), value: 'ada@example.com' }, { ref: field('Country'), value: 'Japan' },
    { ref: field('Toppings'), value: ['Cheese', 'basil'] }, { ref: field('Newsletter'), value: false }, { ref: field('Large'), value: true },
    { ref: field('Arrival'), value: '2027-03-14' }, { ref: field('Volume'), value: 7 }, { ref: field('Notes'), value: 'Ring twice' },
    { ref: field('Card number'), value: '4111111111111111' }] });
  const filled = json(r);
  assert.equal(filled.filled, 9, r.text);
  assert.match(filled.results.find(x => !x.ok).error, /never lets AI apps fill password, payment/);
  const values = await page(`(() => { const e = document.forms.f.elements; return { name: e.name.value, email: e.email.value, country: e.country.value,
    toppings: [...e.toppings.selectedOptions].map(o => o.text), news: e.news.checked, size: e.size.value, arrival: e.arrival.value, volume: e.volume.value,
    notes: e.notes.value, card: e.cardnumber.value, inputs: window.inputs }; })()`);
  assert.deepEqual({ ...values, inputs: values.inputs > 5 }, { name: 'Ada Lovelace', email: 'ada@example.com', country: 'jp', toppings: ['Cheese', 'Basil'], news: false,
    size: 'l', arrival: '2027-03-14', volume: '7', notes: 'Ring twice', card: '', inputs: true });
  r = await call('set_date', { ref: field('Arrival'), value: '14/03/2027' });
  assert.ok(r.isError && /YYYY-MM-DD/.test(r.text), r.text);
  r = await call('select_option', { ref: field('Country'), value: 'Narnia' });
  assert.ok(r.isError && /France \| Japan/.test(r.text), 'lists the options when one is missing');
  assert.ok(!(await call('set_checkbox', { ref: field('Newsletter'), checked: true })).isError);
  assert.equal(await page('document.forms.f.elements.news.checked'), true);
  assert.ok(!(await call('clear_field', { ref: field('Notes') })).isError);
  assert.equal(await page('document.forms.f.elements.notes.value'), '');
  assert.ok(!(await call('set_slider', { ref: field('Volume'), value: 3 })).isError);
  console.log('PASS: fill_form, select_option, set_checkbox, set_date, set_slider, clear_field; payment fields refused');

  // Files come only from the Downloads folder, and the user is asked first.
  fs.writeFileSync(path.join(downloads, 'upload-me.txt'), 'hello');
  r = await call('upload_file', { ref: field('Attachment'), files: [path.join(os.tmpdir(), 'elsewhere.txt')] });
  assert.ok(r.isError && /Only files in the Downloads folder|No file/.test(r.text), r.text);
  let pending = call('upload_file', { ref: field('Attachment'), files: ['upload-me.txt'] });
  let pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /Upload upload-me\.txt to 127\.0\.0\.1/);
  await pv.executeJavaScript("document.getElementById('allow').click()");
  r = await pending;
  assert.ok(!r.isError, r.text);
  assert.equal(await page(`document.getElementById('doc').files[0]?.name`), 'upload-me.txt');

  // Submitting asks first (not a search), and checks required fields.
  await call('clear_field', { ref: field('Full name') });
  pending = call('submit_form', { ref: f.ref });
  pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /Submit the form/);
  await pv.executeJavaScript("document.getElementById('allow').click()");
  r = await pending;
  assert.equal(json(r).submitted, false);
  assert.equal(json(r).invalid[0].label, 'Full name');
  await call('fill_form', { fields: [{ ref: field('Full name'), value: 'Ada' }] });
  pending = call('submit_form', { ref: field('Email') });
  pv = await bubble();
  await pv.executeJavaScript("document.getElementById('allow').click()");
  r = await pending;
  assert.ok(!r.isError, r.text);
  await until(() => view().webContents.getTitle() === 'Done', 'the submitted page');
  assert.match(posted.at(-1).body, /name=Ada&email=ada%40example\.com&country=jp/);
  await open(base + '/form', 'Form fixture');
  r = await call('submit_form', { selector: '#s input' });
  assert.ok(!r.isError, r.text);
  await until(() => view().webContents.getTitle() === 'Results', 'search forms submit without asking');
  console.log('PASS: upload_file from Downloads after asking, submit_form asks and checks required fields, searches submit freely');

  // Saved logins are filled without the AI app seeing the password.
  await open(base + '/login', 'Login fixture');
  r = await call('autofill_login');
  assert.ok(r.isError && /no saved passwords/i.test(r.text), r.text);
  await api.vault.create('master-pass-123');
  api.vault.add({ origin: base, username: 'ada', password: 'S3cret-pass!' });
  r = await call('autofill_login');
  assert.ok(!r.isError, r.text);
  assert.ok(!r.text.includes('S3cret'), 'the password is never returned');
  assert.deepEqual(await page(`[document.forms[0].user.value, document.getElementById('pw').value]`), ['ada', 'S3cret-pass!']);
  assert.ok(!JSON.stringify(api.getMcp().log.recent({})).includes('S3cret'), 'nor logged');
  api.vault.lock();
  r = await call('autofill_login');
  assert.ok(r.isError && /locked/.test(r.text));
  console.log('PASS: autofill_login fills the saved login without returning it; locked vault refused');

  // ── Dialogs ──────────────────────────────────────────────────────────────
  await open(base + '/dialogs', 'Dialogs');
  const snap = (await call('snapshot')).text;
  const ref = label => new RegExp(`\\[(e\\d+)\\] [^\\n]*"${label}"`).exec(snap)?.[1];
  r = await call('click', { ref: ref('Ask me') });
  assert.match(r.text, /The page shows a dialog \(confirm\): "Keep going\?"/, r.text);
  pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /127\.0\.0\.1 says[\s\S]*Keep going\?/, 'the user sees it in Nova\'s bubble');
  r = await call('snapshot');
  assert.ok(r.isError && /respond_dialog/.test(r.text), 'page tools explain the open dialog instead of hanging');
  assert.equal(json(await call('get_pending_dialog')).type, 'confirm');
  r = await call('respond_dialog', { accept: true });
  assert.ok(!r.isError, r.text);
  await until(() => view().webContents.getTitle() === 'confirm:true', 'the confirmed dialog');
  await until(() => !ctx.prompt, 'the bubble to close');
  await call('click', { ref: ref('Prompt') });
  await bubble();
  assert.ok(!(await call('respond_dialog', { accept: true, text: 'Grace' })).isError);
  await until(() => view().webContents.getTitle() === 'prompt:Grace', 'the prompt answer');
  // The user answers in the bubble.
  await call('click', { ref: ref('Alert') });
  pv = await bubble();
  assert.equal(await pv.executeJavaScript("document.getElementById('block').hidden"), true, 'alerts only have OK');
  await pv.executeJavaScript("document.getElementById('allow').click()");
  await until(() => view().webContents.getTitle() === 'alerted', 'the alert');
  await call('click', { ref: ref('Prompt') });
  pv = await bubble();
  await pv.executeJavaScript("document.getElementById('field').value = 'Typed by user'; document.getElementById('allow').click()");
  await until(() => view().webContents.getTitle() === 'prompt:Typed by user', 'the user\'s prompt answer');
  // A risky confirm with risky=Ask is left to the user.
  await call('click', { ref: ref('Wipe') });
  pv = await bubble();
  r = await call('respond_dialog', { accept: true });
  assert.ok(r.isError && /answers it there/.test(r.text), r.text);
  await pv.executeJavaScript("document.getElementById('block').click()");
  await until(() => view().webContents.getTitle() === 'risky:false', 'the user\'s Cancel');
  console.log('PASS: page dialogs in Nova\'s bubble; get_pending_dialog and respond_dialog; risky confirms left to the user');

  // "Leave site?" while the AI navigates: nothing blocks, the AI decides with the user's consent.
  await open(base + '/leave', 'Unsaved');
  const leaveSnap = (await call('snapshot')).text;
  await call('click', { ref: /\[(e\d+)\]/.exec(leaveSnap)[1] }); // user activation, needed for beforeunload
  r = await call('navigate', { url: base + '/form' });
  assert.match(r.text, /Leave site\?/, r.text);
  assert.equal(view().webContents.getTitle(), 'Unsaved');
  pending = call('respond_dialog', { accept: true });
  pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /Leave 127\.0\.0\.1 without saving/);
  await pv.executeJavaScript("document.getElementById('allow').click()");
  r = await pending;
  assert.ok(!r.isError, r.text);
  await until(() => view().webContents.getTitle() === 'Form fixture', 'leaving after consent');
  console.log('PASS: "Leave site?" during AI navigation stays non-blocking and leaves only after consent');

  // ── Site permissions ─────────────────────────────────────────────────────
  await open(base + '/perm', 'Perm');
  const permRef = /\[(e\d+)\]/.exec((await call('snapshot')).text)[1];
  await call('click', { ref: permRef });
  await bubble();
  const req = json(await call('get_permission_request'));
  assert.deepEqual(req, { site: '127.0.0.1', permissions: ['notifications'] });
  r = await call('respond_permission', { allow: true });
  assert.ok(r.isError && /shows this request to the user/.test(r.text), 'with Ask, the user decides');
  await ui(`novaBridge.mcp('mcp-set-policy', { type: 'upload', value: 'allow' })`);
  r = await call('respond_permission', { allow: true });
  assert.ok(!r.isError, r.text);
  await until(() => view().webContents.getTitle() === 'perm:granted', 'the granted permission');
  await ui(`novaBridge.mcp('mcp-set-policy', { type: 'private', value: 'allow' })`);
  assert.deepEqual(json(await call('list_site_permissions', { host: '127.0.0.1' })), { '127.0.0.1': { notifications: 'granted' } });
  assert.ok(!(await call('set_site_permission', { host: '127.0.0.1', permission: 'camera', state: 'block' })).isError);
  assert.deepEqual(json(await call('list_site_permissions', { host: '127.0.0.1' }))['127.0.0.1'], { notifications: 'granted', camera: 'denied' });
  assert.ok(!(await call('reset_site_permissions', { host: '127.0.0.1' })).isError);
  assert.deepEqual(json(await call('list_site_permissions', { host: '127.0.0.1' }))['127.0.0.1'], {});
  console.log('PASS: permission requests read and answered within the user\'s settings; list, set and reset site permissions');

  // ── Downloads and documents ──────────────────────────────────────────────
  await call('navigate', { url: base + '/notes.txt', wait: false });
  const notes = json(await call('wait_for_download'));
  assert.equal(notes.state, 'completed');
  assert.equal(notes.file, 'notes.txt');
  assert.match((await call('read_download', { id: notes.id })).text, /^Page content from the downloaded file notes\.txt[\s\S]*Line two from a download/);
  await call('navigate', { url: base + '/doc.pdf', wait: false });
  const doc = json(await call('wait_for_download'));
  assert.equal(doc.file, 'doc.pdf');
  assert.match((await call('read_pdf', { id: doc.id })).text, /\(1 pages\)[\s\S]*Hello PDF world/);
  r = await call('open_document', { id: doc.id });
  assert.ok(!r.isError, r.text);
  assert.match((await call('read_pdf')).text, /Hello PDF world/, 'the PDF shown in a tab');
  await call('navigate', { url: base + '/view.pdf' });
  assert.match((await call('read_pdf')).text, /Hello PDF world/, 'a PDF on the web');
  const listed = json(await call('list_downloads'));
  assert.deepEqual(listed.map(d => d.file), ['doc.pdf', 'notes.txt']);
  assert.ok(!JSON.stringify(listed).includes(downloads), 'full paths are not shown');
  await call('navigate', { url: base + '/slow.bin', wait: false });
  let slow;
  await until(async () => (slow = json(await call('list_downloads')).find(d => d.file === 'slow.bin')), 'the slow download');
  assert.ok(!(await call('cancel_download', { id: slow.id })).isError);
  assert.equal(json(await call('wait_for_download', { id: slow.id })).state, 'cancelled');
  await open(base + '/form', 'Form fixture');
  const printed = json(await call('print_to_pdf'));
  assert.ok(fs.statSync(path.join(downloads, printed.saved)).size > 1000);
  const saved = json(await call('save_page', { format: 'mhtml' }));
  assert.match(fs.readFileSync(path.join(downloads, saved.saved), 'utf8'), /Form fixture/);
  console.log('PASS: wait_for_download, list/read/cancel downloads, read_pdf (download, viewer tab, web), open_document, print_to_pdf, save_page');

  // Canvas boards: clicks held like a person's, screenshots in page CSS pixels, drag by coordinates.
  await open(base + '/board', 'Board');
  const rect = json(await call('get_element', { selector: 'canvas' })).rect;
  const at = (sqName) => ({ x: rect.x + ('abcdefgh'.indexOf(sqName[0]) + 0.5) * 56, y: rect.y + (8 - Number(sqName[1]) + 0.5) * 56 });
  const clicked = json(await call('click_at', at('e2')));
  assert.equal(clicked.clicked, 'canvas');
  let ev = await page('window.events.splice(0)');
  assert.deepEqual(ev.filter(e => e.t !== 'pointermove').map(e => e.t + ' ' + e.sq), ['pointerdown e2', 'pointerup e2']);
  assert.ok(ev.at(-1).held >= 50, 'click held ' + ev.at(-1).held + ' ms');
  const shot = await call('screenshot_page');
  const img = require('electron').nativeImage.createFromBuffer(Buffer.from(shot.content.find(c => c.type === 'image').data, 'base64'));
  assert.ok(Math.abs(img.getSize().width - await page('innerWidth')) <= 1, 'screenshot width = page CSS width (rounding aside)');
  assert.match(shot.text, /One image pixel is one page CSS pixel/);
  const dragged = json(await call('drag_and_drop', { from_x: at('g1').x, from_y: at('g1').y, to_x: at('f3').x, to_y: at('f3').y }));
  assert.equal(dragged.started_on, 'canvas');
  ev = (await page('window.events.splice(0)')).filter(e => e.t !== 'pointermove');
  assert.deepEqual(ev.map(e => e.t + ' ' + e.sq), ['pointerdown g1', 'pointerup f3']);
  assert.ok((await call('drag_and_drop', { from_x: 1, from_y: 1 })).isError);
  console.log('PASS: canvas board at 125% scale: click_at held and reported, screenshot_page in CSS pixels, drag_and_drop by coordinates');

  console.log('Phase 2 checks passed');
  clearTimeout(timer);
  await client.close().catch(() => {});
  servers.forEach(s => s.close());
  BrowserWindow.getAllWindows().forEach(w => w.destroy());
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
