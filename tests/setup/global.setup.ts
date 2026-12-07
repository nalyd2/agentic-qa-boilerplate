import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as setup } from '@playwright/test';
import { config, env } from '@variables';

setup('Global Setup: prepare environment', async () => {
  console.log(`\n${'='.repeat(60)}`);
  console.log('KATA Architecture - Global Setup');
  console.log('='.repeat(60));
  console.log(`Environment: ${env.current}`);
  console.log(`CI Mode: ${env.isCI ? 'Yes' : 'No'}`);
  console.log(`${'='.repeat(60)}\n`);

  const directories = [
    'test-results',
    'test-results/screenshots',
    'playwright-report',
    'allure-results',
    'reports',
    '.auth',
  ];

  for (const dir of directories) {
    const fullPath = join(process.cwd(), dir);
    if (!existsSync(fullPath)) {
      mkdirSync(fullPath, { recursive: true });
      console.log(`[CREATED] ${dir}`);
    }
  }

  validateTmsConfig();

  console.log('[OK] Global setup complete\n');
});

/** The two sign-in methods the Azure DevOps MCP server accepts; a token is never one of them. */
const AZURE_DEVOPS_AUTH_METHODS = ['interactive', 'azcli'];

/**
 * The Azure DevOps MCP settings `AUTO_SYNC=true` needs. Nothing here checks a
 * credential: sign-in is the MCP server's own (interactive browser locally,
 * `az login` in CI), so there is no token to read or paste.
 *
 * The same rules live in `validateTmsEnvironment` (`config/variables.core`),
 * which this project runs through `bun run test:env:check`; a test-side import
 * of that module is not allowed, so the two lists are kept in step by the
 * variable names they share.
 */
function validateTmsConfig(): void {
  if (!config.tms.autoSync || config.tms.provider !== 'azure-devops') {
    return;
  }

  const { org, project, auth } = config.tms.azureDevOps;
  const problems = [
    ...(org ? [] : ['AZURE_DEVOPS_ORG is not set (the organization name in dev.azure.com/<org>)']),
    ...(project ? [] : ['AZURE_DEVOPS_PROJECT is not set (the Azure DevOps project name)']),
    ...(AZURE_DEVOPS_AUTH_METHODS.includes(auth)
      ? []
      : [`AZURE_DEVOPS_AUTH is "${auth}", not one of ${AZURE_DEVOPS_AUTH_METHODS.join(' | ')} (token-based methods are not supported: sign-in belongs to the MCP server)`]),
  ];

  if (problems.length === 0) {
    return;
  }

  if (env.isCI) {
    console.error(
      '[ERROR] AUTO_SYNC=true in CI but the Azure DevOps MCP configuration is incomplete: '
      + `${problems.join('; ')}. `
      + 'Add the missing values as repository variables or Secrets and reference them '
      + 'in the workflow env block. The sign-in itself belongs to the MCP server: '
      + 'AZURE_DEVOPS_AUTH=azcli needs an `az login` step before the test run.',
    );
    process.exitCode = 1;
    return;
  }

  console.warn(`[WARN] Azure DevOps MCP configuration incomplete: ${problems.join('; ')}`);
  console.warn('   TMS sync will be skipped during test execution. No token is stored in this repo: the MCP server signs in.');
}
