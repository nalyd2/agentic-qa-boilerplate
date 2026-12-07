#!/usr/bin/env bun
/**
 * Launcher for the official Azure DevOps MCP server (`@azure-devops/mcp`).
 *
 * Every host (.mcp.json, .pi/mcp.json, opencode.jsonc, .codex/config.toml) starts the
 * `azure-devops` server through this one file, behind the `.env` loader:
 *
 *   varlock run --filter AZURE_DEVOPS_ORG,AZURE_DEVOPS_AUTH -- bun scripts/ado-mcp.ts
 *
 * Why a launcher at all: the server takes the organization as a POSITIONAL argument, and
 * host config files cannot interpolate `.env` values into `args`. This file only turns two
 * non-secret variables into that argument list. It holds no credentials and implements no
 * authentication: sign-in, tokens and refresh belong to the MCP server itself.
 *
 * Allowed sign-in methods are the two that need no stored secret:
 *   - interactive (default): browser sign-in with a Microsoft account, on first tool use.
 *   - azcli: reuses an active `az login` session (CI, headless machines).
 * `pat`, `envvar` and `env` are rejected on purpose: this boilerplate never keeps a token.
 */
import { spawn } from 'node:child_process';

/** Pinned like every other MCP server in this repo (see cli/lib/agent-compatibility-contracts.ts). */
export const ADO_MCP_PACKAGE = '@azure-devops/mcp@2.11.1';

/** Tool domains loaded: projects, work items (stories, bugs, test cases) and test plans. */
export const ADO_MCP_DOMAINS = ['core', 'work-items', 'test-plans'] as const;

export const ADO_AUTH_METHODS = ['interactive', 'azcli'] as const;
export type AdoAuthMethod = (typeof ADO_AUTH_METHODS)[number];

export interface AdoMcpCommand {
  command: string
  args: string[]
}

export class AdoMcpConfigError extends Error {}

/** Azure DevOps organization names: letters, digits, hyphen; no URL, no slash. */
const ORG_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * Builds the `bun x` command that starts the MCP server. Pure: reads only `env`.
 * Throws `AdoMcpConfigError` with a message that names the variable to fix.
 */
export function buildAdoMcpCommand(env: Record<string, string | undefined>): AdoMcpCommand {
  const org = (env.AZURE_DEVOPS_ORG ?? '').trim();
  if (org === '') {
    throw new AdoMcpConfigError('AZURE_DEVOPS_ORG is not set. Put your organization name in .env (for https://dev.azure.com/contoso it is "contoso").');
  }
  if (!ORG_NAME.test(org)) {
    throw new AdoMcpConfigError(`AZURE_DEVOPS_ORG must be the organization NAME, not a URL: got "${org}".`);
  }

  const auth = (env.AZURE_DEVOPS_AUTH ?? '').trim() || 'interactive';
  if (!(ADO_AUTH_METHODS as readonly string[]).includes(auth)) {
    throw new AdoMcpConfigError(`AZURE_DEVOPS_AUTH must be one of ${ADO_AUTH_METHODS.join(' | ')}: got "${auth}". Token-based methods (pat, envvar) are not supported here.`);
  }

  return {
    command: 'bun',
    args: ['x', '-y', ADO_MCP_PACKAGE, org, '--authentication', auth, '-d', ...ADO_MCP_DOMAINS],
  };
}

function main(): void {
  let launch: AdoMcpCommand;
  try {
    launch = buildAdoMcpCommand(process.env);
  }
  catch (error) {
    // stdout belongs to the JSON-RPC stream: diagnostics go to stderr only.
    process.stderr.write(`[ado-mcp] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  const child = spawn(launch.command, launch.args, { stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('error', (error) => {
    process.stderr.write(`[ado-mcp] could not start the server: ${error.message}\n`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

if (import.meta.main) { main(); }
