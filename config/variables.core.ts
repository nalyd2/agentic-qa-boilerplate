/**
 * KATA Architecture — SYNCED CORE of the variables module.
 *
 * `bun sync` OVERWRITES this file. The project's own half is
 * `config/variables.ts`, which imports from here and is never overwritten.
 *
 * WHY THE SPLIT EXISTS. `config/variables.ts` is on the updater's protected
 * watchlist because every project adapts its environments, its URLs and its
 * credential map — correctly so. Everything with no project knowledge in it
 * lives here so it keeps receiving upstream fixes.
 *
 * WHAT LIVES HERE. The `.env` bootstrap, generic environment detection, and the
 * TMS / browser / reporting blocks, which are read by synced code
 * (`tests/utils/adoSync.ts`, `playwright.config.ts`, `ApiBase`) and describe
 * the framework rather than the product under test.
 *
 * WHAT DOES NOT. The environment names, the URL map, the credential map and
 * the auth endpoints. Those are the project's, and moving them into a file
 * that gets overwritten would be strictly worse than not splitting at all.
 */

// Load .env file into process.env (Playwright VSCode extension needs it).
// In CI, env vars come from GitHub Secrets, so .env doesn't exist — hence the
// try/catch. Runs at import time, exactly as it did before the split, so the
// project half sees a populated `process.env` however it is loaded.
try {
  process.loadEnvFile();
}
catch {
  // .env file doesn't exist (expected in CI environments)
}

const {
  // === Environment Detection ===
  TEST_ENV = 'local', // Used: env.current, selects URLs and credentials
  CI, // Used: env.isCI (global.setup, KataReporter)
  BUILD_ID, // Used: env.buildId (adoSync)

  // === TMS Configuration (Azure DevOps through the MCP server) ===
  // No token lives here: sign-in belongs to the MCP server (scripts/ado-mcp.ts).
  TMS_PROVIDER = 'azure-devops', // Used: config.tms.provider (adoSync) - 'azure-devops' | 'none'
  AUTO_SYNC = 'false', // Used: config.tms.autoSync (adoSync, global.teardown)
  AZURE_DEVOPS_ORG = '', // Used: config.tms.azureDevOps.org - organization NAME (dev.azure.com/<org>)
  AZURE_DEVOPS_PROJECT = '', // Used: config.tms.azureDevOps.project - project name
  AZURE_DEVOPS_AUTH = 'interactive', // Used: config.tms.azureDevOps.auth - 'interactive' | 'azcli'
  AZURE_DEVOPS_TEST_PLAN_ID = '', // Used: config.tms.azureDevOps.testPlanId - optional Test Plan work item id

  // === Browser Configuration ===
  HEADLESS = 'true', // Used: config.browser.headless (playwright.config)
  DEFAULT_TIMEOUT = '30000', // Used: config.browser.defaultTimeout (playwright.config, ApiBase)

  // === Reporting Configuration ===
  ALLURE_RESULTS_DIR = './allure-results', // Used: config.reporting.allureResultsDir (playwright.config)
  SCREENSHOT_ON_FAILURE = 'true', // Used: config.reporting.screenshotOnFailure (playwright.config)
  VIDEO_ON_FAILURE = 'true', // Used: config.reporting.videoOnFailure (playwright.config, CI only)
} = process.env;

/**
 * Environment detection that carries no project knowledge.
 *
 * `current` is the raw `TEST_ENV` string: which names are legal is the
 * project's call, so the project half narrows it to its own `Environment`
 * union and adds the per-environment booleans.
 */
export const CORE_ENV = {
  current: TEST_ENV,
  isCI: CI === 'true',
  buildId: BUILD_ID ?? 'local',
} as const;

/** Read by `tests/utils/adoSync.ts` and `global.teardown` — both synced. */
export const TMS_CONFIG = {
  provider: TMS_PROVIDER as 'azure-devops' | 'none',
  autoSync: AUTO_SYNC === 'true',
  azureDevOps: {
    org: AZURE_DEVOPS_ORG,
    project: AZURE_DEVOPS_PROJECT,
    auth: AZURE_DEVOPS_AUTH as 'interactive' | 'azcli',
    testPlanId: AZURE_DEVOPS_TEST_PLAN_ID,
  },
} as const;

/** Read by `playwright.config.ts` and `ApiBase` — both synced. */
export const BROWSER_CONFIG = {
  headless: HEADLESS !== 'false',
  defaultTimeout: Number.parseInt(DEFAULT_TIMEOUT, 10),
} as const;

/** Read by `playwright.config.ts` and the Allure reporter — both synced. */
export const REPORTING_CONFIG = {
  allureResultsDir: ALLURE_RESULTS_DIR,
  screenshotOnFailure: SCREENSHOT_ON_FAILURE !== 'false',
  videoOnFailure: VIDEO_ON_FAILURE !== 'false',
} as const;

export const TMS_PROVIDERS = ['azure-devops', 'none'] as const;
export const AZURE_DEVOPS_AUTH_METHODS = ['interactive', 'azcli'] as const;

/**
 * The TMS half of environment validation: what the Azure DevOps MCP launcher
 * (`scripts/ado-mcp.ts`) needs once `AUTO_SYNC=true`. There is no credential to
 * check: sign-in is the MCP server's job (interactive browser or `az login`).
 *
 * The credential half is NOT here. It names `LOCAL_USER_EMAIL` /
 * `STAGING_USER_PASSWORD` and the environment names themselves, which are the
 * project's own vocabulary — see `config/validateTestEnv.ts`.
 *
 * Returns messages rather than throwing so the project half can present its
 * own errors in the same list.
 */
export function validateTmsEnvironment(vars: {
  AUTO_SYNC: string
  TMS_PROVIDER?: string
  AZURE_DEVOPS_ORG?: string
  AZURE_DEVOPS_PROJECT?: string
  AZURE_DEVOPS_AUTH?: string
}): string[] {
  if (vars.AUTO_SYNC !== 'true') { return []; }

  const provider = vars.TMS_PROVIDER || 'azure-devops';
  if (provider === 'none') { return []; }
  if (provider !== 'azure-devops') {
    return [`Unknown TMS_PROVIDER: ${provider}. Valid values: ${TMS_PROVIDERS.join(', ')}`];
  }

  const errors: string[] = [];
  if (!vars.AZURE_DEVOPS_ORG) {
    errors.push('AZURE_DEVOPS_ORG is required when AUTO_SYNC=true and TMS_PROVIDER=azure-devops (the organization name, e.g. "contoso" for dev.azure.com/contoso)');
  }
  if (!vars.AZURE_DEVOPS_PROJECT) {
    errors.push('AZURE_DEVOPS_PROJECT is required when AUTO_SYNC=true and TMS_PROVIDER=azure-devops');
  }
  const auth = vars.AZURE_DEVOPS_AUTH || 'interactive';
  if (!(AZURE_DEVOPS_AUTH_METHODS as readonly string[]).includes(auth)) {
    errors.push(`AZURE_DEVOPS_AUTH must be one of ${AZURE_DEVOPS_AUTH_METHODS.join(' | ')}: got "${auth}". Token-based methods (pat, envvar) are not supported.`);
  }
  return errors;
}
