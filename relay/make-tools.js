// Writes relay/tools.json: Nova's tool list as MCP clients see it. The relay
// answers tools/list with it while the person's Nova is offline, so AI apps
// keep their tools and get a clear "Nova is offline" when they call one.
// Run from the repository root after changing mcp/tools.js:  node relay/make-tools.js
// (tests/relay.test.js fails when the file is out of date).
const fs = require('fs');
const path = require('path');

async function listTools() {
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const { defineTools } = require('../mcp/tools');
  const server = new McpServer({ name: 'nova', version: '0' });
  const none = () => { throw new Error('not available'); };
  for (const tool of defineTools({ browser: {}, gate: none, control: {}, log: {}, shots: {}, client: {}, settings: {}, version: '0', uiCommand: none, goBack: none, takeover: none, extra: {} }))
    server.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: tool.annotations }, none);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'make-tools', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

module.exports = { listTools, file: path.join(__dirname, 'tools.json') };

if (require.main === module) {
  listTools().then(tools => {
    fs.writeFileSync(module.exports.file, JSON.stringify(tools, null, 1) + '\n');
    console.log(`Wrote ${tools.length} tools to relay/tools.json`);
  }).catch(e => { console.error(e); process.exit(1); });
}
