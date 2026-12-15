const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('Relay end to end: linking, OAuth with approval in Nova, tools through the relay, sign-out', { timeout: 130000 }, () => {
  const env = { ...process.env, NOVA_UI_PORT: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NOVA_RELAY_URL;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'relay-smoke.cjs')], { env, encoding: 'utf8', timeout: 120000, windowsHide: true });
  assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Relay checks passed/);
  console.log(result.stdout.split('\n').filter(l => l.startsWith('PASS')).join('\n'));
});
