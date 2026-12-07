import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { connectAdoMcp, connectStdio, parseToolResult } from './ado-mcp-client.ts';

/**
 * A dependency-free MCP server: it speaks the newline-delimited JSON-RPC framing on stdin/stdout
 * by hand, so it needs NOTHING from the repo's node_modules and runs from any temp directory.
 */
const FAKE_SERVER = `
import { createInterface } from 'node:readline';

const TOOLS = [
  {
    name: 'echo',
    description: 'Echoes the value back with the organization the server was started with.',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
  },
  { name: 'boom', description: 'Always fails.', inputSchema: { type: 'object', properties: {} } },
];

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\\n');
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id: id, result: result });
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id: id, error: { code: code, message: message } });
}

function callTool(id, params) {
  const name = params && params.name;
  const args = (params && params.arguments) || {};
  if (name === 'echo') {
    reply(id, {
      content: [{ type: 'text', text: JSON.stringify({ echoed: args.value, org: process.env.AZURE_DEVOPS_ORG || null }) }],
    });
    return;
  }
  if (name === 'boom') {
    reply(id, { isError: true, content: [{ type: 'text', text: 'denied' }] });
    return;
  }
  fail(id, -32602, 'Unknown tool: ' + name);
}

function handle(line) {
  let message;
  try {
    message = JSON.parse(line);
  }
  catch {
    return;
  }
  if (!message || message.id === undefined) {
    return;
  }
  if (message.method === 'initialize') {
    reply(message.id, {
      protocolVersion: (message.params && message.params.protocolVersion) || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'fake-ado', version: '1.0.0' },
    });
    return;
  }
  if (message.method === 'tools/list') {
    reply(message.id, { tools: TOOLS });
    return;
  }
  if (message.method === 'tools/call') {
    callTool(message.id, message.params);
    return;
  }
  if (message.method === 'ping') {
    reply(message.id, {});
    return;
  }
  fail(message.id, -32601, 'Method not found: ' + message.method);
}

const lines = createInterface({ input: process.stdin });
lines.on('line', handle);
lines.on('close', () => process.exit(0));
`;

const scratch = mkdtempSync(join(tmpdir(), 'ado-mcp-client-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function text(value: string, isError = false) {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

describe('parseToolResult', () => {
  it('parses the JSON text content', () => {
    expect(parseToolResult(text('{"id":7,"fields":{"System.Title":"T"}}'))).toEqual({ id: 7, fields: { 'System.Title': 'T' } });
  });

  it('joins several text parts before parsing', () => {
    const result = { content: [{ type: 'text', text: '[1,' }, { type: 'text', text: '2]' }] };
    expect(parseToolResult(result)).toEqual([1, 2]);
  });

  it('returns plain text that is not JSON as the string', () => {
    expect(parseToolResult(text('Comment added'))).toBe('Comment added');
  });

  it('falls back to structuredContent, then null, when there is no text', () => {
    expect(parseToolResult({ content: [], structuredContent: { ok: true } })).toEqual({ ok: true });
    expect(parseToolResult({ content: [] })).toBeNull();
  });

  it('throws the server text on isError', () => {
    expect(() => parseToolResult(text('TF401232: Work item 9 does not exist', true))).toThrow('TF401232: Work item 9 does not exist');
  });

  it('throws a generic message on isError without text', () => {
    expect(() => parseToolResult({ isError: true, content: [] })).toThrow('without a message');
  });
});

describe('connectAdoMcp', () => {
  it('rejects with the launcher message when AZURE_DEVOPS_ORG is missing', async () => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME };
    const error = await connectAdoMcp({ env, timeoutMs: 15_000 }).then(() => null, (err: unknown) => err as Error);
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain('AZURE_DEVOPS_ORG is not set');
  });

  it('rejects a token-based auth method, naming the variable', async () => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_AUTH: 'pat' };
    const error = await connectAdoMcp({ env, timeoutMs: 15_000 }).then(() => null, (err: unknown) => err as Error);
    expect(error?.message).toContain('AZURE_DEVOPS_AUTH must be one of');
  });
});

describe('connectStdio (real stdio round trip against a fake server)', () => {
  const server = join(scratch, 'fake-server.mjs');
  writeFileSync(server, FAKE_SERVER);

  // The fake lives OUTSIDE the repo, so a bare import would not resolve there.
  it('the fake server imports node: built-ins only', () => {
    const specifiers = [...FAKE_SERVER.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
    expect(specifiers).not.toEqual([]);
    expect(specifiers.every(specifier => specifier.startsWith('node:'))).toBe(true);
  });

  it('calls a tool, receives parsed JSON and closes cleanly', async () => {
    const session = await connectStdio({ command: 'bun', args: [server] }, { ...process.env, AZURE_DEVOPS_ORG: 'contoso' }, 15_000);
    try {
      expect(await session.call('echo', { value: 'hi' })).toEqual({ echoed: 'hi', org: 'contoso' });
      const refused = await session.call('boom', {}).then(() => null, (err: unknown) => err as Error);
      expect(refused?.message).toContain('denied');
    }
    finally {
      await session.close();
    }
  });
});
