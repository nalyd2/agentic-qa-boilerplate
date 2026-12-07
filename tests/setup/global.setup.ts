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
 * The settings `AUTO_SYNC=true` needs for the SELECTED tracker, and only that
 * one: a project that picks Azure DevOps is never told an `XRAY_*` value is
 * missing, and one that picks Xray is never told an `AZURE_DEVOPS_*` one is.
 *
 * The same rules live in `validateTmsEnvironment` (`config/variables.core`),
 * which this project runs through `bun run test:env:check`; a test-side import
 * of that module is not allowed, so the two lists are kept in step by the
 * variable names they share.
 */
function validateTmsConfig(): void {
  if (!config.tms.autoSync) {
    return;
  }

  const { provider } = config.tms;
  const problems: string[] = [];
  let remedy: string;

  if (provider === 'xray') {
    const { clientId, clientSecret } = config.tms.xray;
    if (!clientId) { problems.push('XRAY_CLIENT_ID is not set (Xray Cloud -> API keys)'); }
    if (!clientSecret) { problems.push('XRAY_CLIENT_SECRET is not set (Xray Cloud -> API keys)'); }
    remedy = 'Add the missing values as repository Secrets and reference them in the workflow env block.';
  }
  else if (provider === 'jira') {
    const { url, user, apiToken } = config.tms.jira;
    if (!url) {
      problems.push('the Atlassian host is not set (issue_tracker.atlassian_url in .agents/project.yaml, `bun run agents:setup`)');
    }
    if (!user) { problems.push('ATLASSIAN_EMAIL is not set'); }
    if (!apiToken) { problems.push('ATLASSIAN_API_TOKEN is not set'); }
    remedy = 'Add the missing secrets to the workflow env block and set the host in .agents/project.yaml.';
  }
  else if (provider === 'azure-devops') {
    const { org, project, auth } = config.tms.azureDevOps;
    if (!org) { problems.push('AZURE_DEVOPS_ORG is not set (the organization name in dev.azure.com/<org>)'); }
    if (!project) { problems.push('AZURE_DEVOPS_PROJECT is not set (the Azure DevOps project name)'); }
    if (!(AZURE_DEVOPS_AUTH_METHODS as readonly string[]).includes(auth)) {
      problems.push(`AZURE_DEVOPS_AUTH is "${auth}", not one of ${AZURE_DEVOPS_AUTH_METHODS.join(' | ')} (token-based methods are not supported: sign-in belongs to the MCP server)`);
    }
    remedy = 'Add the missing values as repository variables or Secrets and reference them in the workflow env block. The sign-in itself belongs to the MCP server: AZURE_DEVOPS_AUTH=azcli needs an `az login` step before the test run.';
  }
  else {
    return;
  }

  if (problems.length === 0) {
    return;
  }

  if (env.isCI) {
    console.error(
      `[ERROR] AUTO_SYNC=true in CI but the ${provider} configuration is incomplete: `
      + `${problems.join('; ')}. ${remedy}`,
    );
    process.exitCode = 1;
    return;
  }

  console.warn(`[WARN] ${provider} configuration incomplete: ${problems.join('; ')}`);
  console.warn('   TMS sync will be skipped during test execution.');
}
