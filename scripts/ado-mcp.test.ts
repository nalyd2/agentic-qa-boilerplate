/**
 * Regression tests for `scripts/ado-mcp.ts`, the launcher every MCP host starts the
 * Azure DevOps server through. What they guard:
 *   1. The exact command: the pinned package, the organization as a POSITIONAL argument,
 *      `--authentication` with the chosen method, and the three tool domains.
 *   2. The auth methods that may not be used here — `pat`, `envvar` and `env` all mean a
 *      stored secret, which this repo never keeps.
 *   3. The two config errors a person actually hits: no organization, and a URL pasted
 *      where the organization NAME belongs.
 */
import { describe, expect, test } from 'bun:test';

import { ADO_AUTH_METHODS, ADO_MCP_DOMAINS, ADO_MCP_PACKAGE, AdoMcpConfigError, buildAdoMcpCommand } from './ado-mcp.ts';

describe('buildAdoMcpCommand', () => {
  test('starts the pinned server on the organization, with the chosen sign-in and the three domains', () => {
    expect(buildAdoMcpCommand({ AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_AUTH: 'azcli' })).toEqual({
      command: 'bun',
      args: ['x', '-y', ADO_MCP_PACKAGE, 'contoso', '--authentication', 'azcli', '-d', ...ADO_MCP_DOMAINS],
    });
    expect(ADO_MCP_PACKAGE).toBe('@azure-devops/mcp@2.11.1');
    expect(ADO_MCP_DOMAINS).toEqual(['core', 'work-items', 'test-plans']);
  });

  test('signs in interactively when no method is set, and trims the organization', () => {
    expect(buildAdoMcpCommand({ AZURE_DEVOPS_ORG: '  contoso  ' }).args.slice(3, 7)).toEqual(['contoso', '--authentication', 'interactive', '-d']);
    expect(buildAdoMcpCommand({ AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_AUTH: '' }).args[5]).toBe('interactive');
  });

  test('refuses every auth method that would mean a stored secret', () => {
    for (const method of ['pat', 'envvar', 'env']) {
      expect(() => buildAdoMcpCommand({ AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_AUTH: method })).toThrow(AdoMcpConfigError);
    }
    expect(ADO_AUTH_METHODS).toEqual(['interactive', 'azcli']);
  });

  test('names the variable to fix when the organization is missing or is a URL', () => {
    expect(() => buildAdoMcpCommand({})).toThrow(/AZURE_DEVOPS_ORG is not set/);
    expect(() => buildAdoMcpCommand({ AZURE_DEVOPS_ORG: '   ' })).toThrow(/AZURE_DEVOPS_ORG is not set/);
    expect(() => buildAdoMcpCommand({ AZURE_DEVOPS_ORG: 'https://dev.azure.com/contoso' })).toThrow(/organization NAME, not a URL/);
    expect(() => buildAdoMcpCommand({ AZURE_DEVOPS_ORG: 'contoso/project' })).toThrow(/organization NAME, not a URL/);
  });
});
