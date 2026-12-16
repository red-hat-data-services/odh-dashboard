# Early gate to candidate promotion automation

Tracks RHAI-151893 (automated `dev` → `main` promotion PR + early gate) and RHAI-151895 (candidate promotion from the early-gate artifact). Dashboard is the pilot.

Two workflows split the flow at the gate's completion comment, so no GitHub Action waits for the 10-hour Tekton run:

| Workflow | Trigger | Job |
|---|---|---|
| `early-gate-dev-main.yml` | `workflow_dispatch`, `schedule` (Mon-Fri 01:00 UTC), `pull_request` (same-repo dry run) | Upsert the `dev` → `main` PR, add `early-gate`, wait for Konflux PR builds, post `/early-gate-build` |
| `candidate-promotion-from-early-gate.yml` | `issue_comment` from `rhods-ci-bot` | Parse the gate artifact and trigger `components/dashboard/candidate-promotion` |

## Why the label is not enough

`.tekton/early-gate-ci-build.yaml` uses `on-event: [issue_comment]` with `on-comment: "(?m)^/early-gate(-build)?$"`. Pipelines-as-Code short-circuits on a comment match, so the `early-gate` label is not enforced and does not start a run. The workflow therefore applies the label for policy visibility **and** posts `/early-gate-build`.

## Gate artifact contract

The gate posts a hidden block in its completion comment:

```
<!-- early-gate-build-complete
GAP_PR_COMMIT=<sha>
OPERATOR_IMAGE_REF_BY_DIGEST=...
BUNDLE_IMAGE_REF_BY_DIGEST=...
FBC_IMAGE_REF_BY_DIGEST=quay.io/rhoai/rhoai-fbc-fragment@sha256:<digest>
-->
```

Failed runs only carry `GAP_PR_COMMIT`. The listener applies four rules before calling Jenkins. None of them depend on which process opened the PR: any open `dev` -> `main` PR in this repository is eligible, including one opened by hand.

1. The PR is open, targets `main`, has head branch `dev`, and that `dev` lives in this repository. A fork PR whose branch is also called `dev` is ignored.
2. `GAP_PR_COMMIT` equals the PR's current head sha. An older success is stale and is ignored.
3. The visible group-testing table has an `odh-dashboard` row whose status is `PR build ready`. An overall pass can still contain components on release images.
4. No `queued` receipt exists for this `(PR, sha)` pair. The listener writes a receipt comment and updates it from `pending` to `queued` or `failed`, so a rerun after a failure is allowed but a duplicate queue is not.

## Jenkins contract

`POST /job/components/job/dashboard/job/candidate-promotion/buildWithParameters`

| Parameter | Value |
|---|---|
| `ODS_BUILD_URL` | `FBC_IMAGE_REF_BY_DIGEST` from the gate comment (digest pinned) |
| `CORRELATION_ID` | `rhai-151895-pr<number>-<sha12>` |

Every other parameter (`COMPONENT`, `TEST_SUITE`, `CLUSTER_NAME`, `UPDATE_CHANNEL`, `TEST_ENVIRONMENT`, `OPENSHIFT_VERSION`, `CLEAN_CLUSTER`, `TESTS_FAIL_BUILD`) is defaulted on the Jenkins job. The script only sends an override when the matching environment variable is exported.

The job path only exists once the candidate-promotion Jenkins MR is merged and the Job DSL is re-seeded.

## Configuration

| Name | Kind | Required | Purpose |
|---|---|---|---|
| `JENKINS_URL` | secret | yes | Jenkins base URL. Stored as a secret, not a variable: the runner prints every variable passed to a step, so a variable would put the internal host in the log. No default is compiled in; the job fails fast when unset. |
| `JENKINS_CURL_INSECURE` | variable | no | `1` skips certificate verification. Defaults to `1` because the itup runners do not trust the internal CA (`curl` exit 60); set `0` once `JENKINS_CA_BUNDLE` is available. |
| `JENKINS_CA_BUNDLE` | variable | no | Path to a PEM bundle on the runner used to verify the Jenkins certificate. Takes precedence over `JENKINS_CURL_INSECURE`. |
| `JENKINS_USER` | secret | with API token | Basic-auth user for the promotion job. |
| `JENKINS_API_TOKEN` | secret | with user | Basic-auth token. Set both or neither. |
| `JENKINS_TRIGGER_TOKEN` | secret | alternative | Job `authenticationToken`; use only if the job is configured for token auth instead of basic auth. |
| `PROMOTION_APP_PRIVATE_KEY` | secret | yes | Private key for the `rhoai-dashboard-sync-main` GitHub App (RHAI-152046). Canonical copy lives in Vault. All writes run as this App. |
| `PROMOTION_GATE_TOKEN` | secret | no | Only if Pipelines-as-Code ignores `/early-gate-build` from the App bot. A collaborator identity used for that one comment. |

Repository variable `PROMOTION_APP_CLIENT_ID` holds the App's public client ID. It is not secret, so it is a variable rather than a secret; GitHub is deprecating `APP_ID` in favour of `CLIENT_ID` for App auth.

The App needs `Contents: read/write`, `Pull requests: read/write`, `Issues: read/write` and `Checks: read`. The last two are not in the original RHAI-152046 permission list but are required for labels, receipt comments and `checks.listForRef`.

Writing as the App matters for more than tidiness: a PR opened with `GITHUB_TOKEN` does not start checks, so the Konflux wait would never see builds. The App token is minted per run and expires within the hour.

Optional repository variables: `PROMOTION_SOURCE_BRANCH` (`dev`), `PROMOTION_TARGET_BRANCH` (`main`), `EARLY_GATE_LABEL` (`early-gate`), `CANDIDATE_PROMOTION_LABEL` (empty), `KONFLUX_CHECK_PATTERN` (`konflux`), `KONFLUX_WAIT_MINUTES`, `KONFLUX_GRACE_MINUTES`, `JENKINS_CANDIDATE_PROMOTION_JOB` (`components/dashboard/candidate-promotion`).

`candidate-promotion-from-early-gate.yml` runs on `[self-hosted, itup]`; Jenkins is internal-only and unreachable from GitHub-hosted runners.

The consumer workflow starts by referencing `ITUP_PROXY_URL`. That reference makes the runner mask the corporate proxy address it prints in the job setup banner. `actions/checkout` is not usable on these runners — its workspace cleanup fails and reports a misleading `git` "Removing auth" error — so the scripts are downloaded through the contents API from the default branch instead.

## Logging policy

Actions logs are treated as public. The trigger script writes only the HTTP status code and the correlation id. It never prints the Jenkins URL, HTTP headers, response body, queue URL, build number, or credentials, and `curl` runs without `-S` so libcurl cannot echo the endpoint on failure. A dry run prints the job path only, never the host. `GITHUB_OUTPUT` carries `http_code` only.

Prefer basic auth (`JENKINS_USER` + `JENKINS_API_TOKEN`): a job token ends up in the POST body, whereas basic auth stays in the `Authorization` header.

## Running it

Dispatch `early-gate-dev-main` with `dry_run=true` first. The summary reports the `dev`/`main` divergence, any open PR, and the decision. A run refuses when `dev` is behind `main`; pass `sync_dev_from_main=true` to merge `main` into `dev` first, or sync through a PR when `dev` is protected.

A live run creates or reuses the PR, waits for every check run matching `KONFLUX_CHECK_PATTERN` on the head sha, posts `/early-gate-build`, then polls for the gate's check run for five minutes and reports `PaC accepted`. If that row says `not observed`, Pipelines-as-Code ignored the comment — an App bot is not a repository collaborator. Set `PROMOTION_GATE_TOKEN` to a maintainer or service-account PAT so that one comment comes from a collaborator; every other write still uses the App.

Scheduled runs are live: the weekday cron has no inputs, so it promotes whenever `dev` is ahead and the gate has not already passed for the head sha. Manual dispatches still default to `dry_run=true`.

A same-repo pull request that changes this workflow or its scripts runs the planner with `dry_run=true`. That exercises the App credentials and branch rules before the workflow reaches the default branch; the job is skipped for fork PRs because repository secrets are not passed to them. The dry run also performs read-only probes against contents, pull requests, issues and checks, so a missing App permission fails the pull request instead of the first live promotion.

## Tests

```bash
actionlint -config-file actionlint.yaml .github/workflows/*.yml
shellcheck .github/scripts/trigger-candidate-promotion.sh
```
