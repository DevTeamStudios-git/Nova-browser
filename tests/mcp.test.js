const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('MCP connector end to end: local token access, tools, policy, bubble and pause', { timeout: 130000 }, () => {
  const env = { ...process.env, NOVA_UI_PORT: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'mcp-smoke.cjs')], { env, encoding: 'utf8', timeout: 120000, windowsHide: true });
  assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /MCP checks passed/);
  console.log(result.stdout.split('\n').filter(l => l.startsWith('PASS')).join('\n'));
});
