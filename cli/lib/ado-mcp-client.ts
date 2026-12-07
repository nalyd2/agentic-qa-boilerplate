/**
 * Shared stdio client for the Azure DevOps MCP server (`@azure-devops/mcp`).
 *
 * Starts the launcher `scripts/ado-mcp.ts` as a child process (a spawned path, not an import:
 * cli/ stays import-closed), which resolves the organization and the sign-in method
 * (interactive | azcli) and runs the server. This file adds no authentication, holds no token
 * and makes no REST call: every operation is an MCP tool call.
 */
import { resolve } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export interface AdoMcpCommand {
  command: string
  args: string[]
}

const LAUNCHER = resolve(import.meta.dir, '../../scripts/ado-mcp.ts');
const STDERR_TAIL = 2000;

export type AdoToolCaller = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

export interface AdoMcpSession {
  call: AdoToolCaller
  close: () => Promise<void>
}

export interface ConnectAdoMcpOptions {
  env?: Record<string, string | undefined>
  timeoutMs?: number
}

/** Per request. The first call can wait on an interactive browser sign-in. */
const DEFAULT_TIMEOUT_MS = 120_000;

interface ToolContent {
  type?: string
  text?: unknown
}

function toolText(content: unknown): string {
  if (!Array.isArray(content)) { return ''; }
  return (content as ToolContent[])
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text as string)
    .join('\n');
}

/**
 * Turns an MCP `tools/call` result into data: JSON-parses the text content (plain text that is
 * not JSON is returned as the string) and throws with the server's own text on `isError`.
 */
export function parseToolResult(result: unknown): unknown {
  const record = (result ?? {}) as { isError?: boolean, content?: unknown, structuredContent?: unknown };
  const text = toolText(record.content);

  if (record.isError === true) {
    throw new Error(text === '' ? 'Azure DevOps MCP tool returned an error without a message.' : text);
  }
  if (text === '') {
    return record.structuredContent ?? null;
  }
  try {
    return JSON.parse(text) as unknown;
  }
  catch {
    return text;
  }
}

function cleanEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) { out[key] = value; }
  }
  return out;
}

/** @internal Connects to any stdio command; exported so tests can use a fake server. */
export async function connectStdio(
  launch: AdoMcpCommand,
  env: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<AdoMcpSession> {
  const client = new Client({ name: 'kata-ado-sync', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: launch.command,
    args: launch.args,
    env: cleanEnv(env),
    stderr: 'pipe',
  });

  // stderr carries the launcher's config errors and the server's sign-in prompts: show it live and keep a tail for failures.
  let stderrTail = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk);
    stderrTail = `${stderrTail}${chunk.toString()}`.slice(-STDERR_TAIL);
  });

  try {
    await client.connect(transport, { timeout: timeoutMs });
  }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const detail = stderrTail.trim();
    throw new Error(`Could not connect to the Azure DevOps MCP server: ${reason}${detail === '' ? '' : `\n${detail}`}`);
  }

  return {
    async call(tool, args) {
      const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: timeoutMs });
      return parseToolResult(result);
    },
    async close() {
      await client.close();
    },
  };
}

/**
 * Starts the Azure DevOps MCP server through the launcher and connects to it.
 * Rejects with the launcher's own message (e.g. "AZURE_DEVOPS_ORG is not set") when the env is incomplete.
 */
export function connectAdoMcp(options: ConnectAdoMcpOptions = {}): Promise<AdoMcpSession> {
  const env = options.env ?? process.env;
  return connectStdio({ command: 'bun', args: [LAUNCHER] }, env, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
}
