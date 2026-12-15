const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('MCP phase 2 tools end to end: forms and files, dialogs and permissions, downloads and documents', { timeout: 170000 }, () => {
  const env = { ...process.env, NOVA_UI_PORT: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'mcp-phase2-smoke.cjs')], { env, encoding: 'utf8', timeout: 160000, windowsHide: true });
  assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Phase 2 checks passed/);
  console.log(result.stdout.split('\n').filter(l => l.startsWith('PASS')).join('\n'));
});
