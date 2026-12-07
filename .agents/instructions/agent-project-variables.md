---
id: project-variables
title: 'Project variables and the Azure DevOps identity'
load_when: 'a {{VAR}} or <<VAR>>, an environment, the Azure DevOps organization or project, .agents/project.yaml, any project value'
triggers: ['\{\{[^}]+\}\}', '<<[A-Z_]+>>', 'project\.yaml', '\benvironment', '\bstaging\b', '\bproduction\b', '\bAZURE_DEVOPS', '\bazure ?devops (?:org|organization|project|identity|tenant)\b', '\bactive_env\b', '\bvariab']
paths: ['.agents/project.yaml', 'config/variables.ts', 'config/variables.core.ts', '.env.example']
---

# Project variables

## 7. PROJECT VARIABLES: POINTER

> Every variable syntax is documented in `.agents/README.md`. Read it once per session and cache the values.

Project values live in `.agents/project.yaml`: load it once per session and cache it. NEVER hardcode identity, env URLs, org/project names, MCP names.

### Variable syntaxes

Full reference in `.agents/README.md`.

- `{{VAR_NAME}}` is a static project variable, flat or env-scoped through `environments[active_env].<var>`. Examples: `{{PROJECT_NAME}}`, `{{WEB_URL}}`, `{{environments.<env>.web_url}}`.
- `<<VAR_NAME>>` is a session variable computed at runtime (for example `<<ISSUE_KEY>>` from the git branch). It is never persisted.

### Active environment

`active_env` defaults to `testing.default_env` in `.agents/project.yaml`. When the person says "test against production", switch `active_env` to `production` for that session and ignore `default_env` until it ends.

### Azure DevOps identity

The tracker settings are non-secret names that live in `.env`, never in the yaml and never as a token:

| Variable | Meaning |
| --- | --- |
| `AZURE_DEVOPS_ORG` | organization NAME (the `contoso` in `dev.azure.com/contoso`), not a URL |
| `AZURE_DEVOPS_PROJECT` | project name, passed as `project` on every MCP call |
| `AZURE_DEVOPS_AUTH` | `interactive` (default, browser sign-in on first use) or `azcli` (an `az login` session, for CI) |
| `AZURE_DEVOPS_TEST_PLAN_ID` | optional id of the Test Plan the suites live in |

`issue_tracker: azure-devops` in `.agents/project.yaml` selects the integration. Credentials do not exist here: the `azure-devops` MCP server signs in by itself, `scripts/ado-mcp.ts` only turns the two names it needs into launch arguments, and a personal access token, a client secret or any REST login is not accepted anywhere in this repo. To learn whether a variable is set, run `bunx varlock load --agent`; never print a value.

| Aspect | Rule |
| --- | --- |
| Test runtime | `config/variables.ts` exposes the names as `config.tms.azureDevOps` by way of `config/variables.core.ts`, which is synced, so a project that adapted its environment map still receives fixes. |
| Validation | `validateTmsEnvironment` (run by `bun run test:env:check`) requires `AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PROJECT` and a valid `AZURE_DEVOPS_AUTH` only when `AUTO_SYNC=true`; `pat`, `envvar` and any other token method are refused. |
| Class-wide guard | `bun run vars:env:check` fails on any `.env`-sourced manifest variable whose process value differs from `.env`: a stale organization name inherited from a parent shell shadows a corrected file without a message. |

(enforced: `bun run vars:env:check`)
