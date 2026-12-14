# Early gate to candidate promotion automation

Tracks RHAI-151893 (automated `dev` → `main` promotion PR + early gate) and RHAI-151895 (candidate promotion from the early-gate artifact). Dashboard is the pilot.

Two workflows split the flow at the gate's completion comment, so no GitHub Action waits for the 10-hour Tekton run:

| Workflow | Trigger | Job |
|---|---|---|
| `early-gate-dev-main.yml` | `workflow_dispatch` | Upsert the `dev` → `main` PR, add `early-gate`, wait for Konflux PR builds, post `/early-gate-build` |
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

Failed runs only carry `GAP_PR_COMMIT`. The listener enforces three rules before calling Jenkins:

1. `GAP_PR_COMMIT` equals the PR's current head sha. An older success is stale and is ignored.
2. The visible group-testing table has an `odh-dashboard` row whose status is `PR build ready`. An overall pass can still contain components on release images.
3. No `queued` receipt exists for this `(PR, sha)` pair. The listener writes a receipt comment and updates it from `pending` to `queued` or `failed`, so a rerun after a failure is allowed but a duplicate queue is not.

## Jenkins contract

`POST /job/components/job/dashboard/job/candidate-promotion/buildWithParameters`

| Parameter | Value |
|---|---|
| `ODS_BUILD_URL` | `FBC_IMAGE_REF_BY_DIGEST` from the gate comment (digest pinned) |
| `COMPONENT` | `odh-dashboard` |
| `TEST_SUITE` | `cypress` |
| `CLUSTER_NAME` | `candidate-prom` |
| `UPDATE_CHANNEL` | `beta` |
| `CORRELATION_ID` | `rhai-151895-pr<number>-<sha12>` |

The job path only exists once the candidate-promotion Jenkins MR is merged and the Job DSL is re-seeded.

## Configuration

Secrets: `PROMOTION_TOKEN` (recommended; a user PAT with write access, used for PR creation and the gate comment), `JENKINS_USER` and `JENKINS_API_TOKEN` (basic auth), or `JENKINS_TRIGGER_TOKEN` (job token).

Repository variables: `PROMOTION_SOURCE_BRANCH`, `PROMOTION_TARGET_BRANCH`, `EARLY_GATE_LABEL`, `CANDIDATE_PROMOTION_LABEL`, `KONFLUX_CHECK_PATTERN`, `KONFLUX_WAIT_MINUTES`, `KONFLUX_GRACE_MINUTES`, `JENKINS_URL`, `JENKINS_CANDIDATE_PROMOTION_JOB`.

`candidate-promotion-from-early-gate.yml` runs on `[self-hosted, itup]` because `jenkins.rh-ods.com` is not reachable from GitHub-hosted runners.

## Running it

Dispatch `early-gate-dev-main` with `dry_run=true` first. The summary reports the `dev`/`main` divergence, any open PR, and the decision. A run refuses when `dev` is behind `main`; pass `sync_dev_from_main=true` to merge `main` into `dev` first, or sync through a PR when `dev` is protected.

A live run creates or reuses the PR, waits for every check run matching `KONFLUX_CHECK_PATTERN` on the head sha, posts `/early-gate-build`, then polls for the gate's check run for five minutes and reports `PaC accepted`. If that row says `not observed`, Pipelines-as-Code ignored the comment: set `PROMOTION_TOKEN` to a maintainer PAT so the comment comes from a collaborator.

## Tests

```bash
node --test .github/scripts/__tests__/*.test.js
actionlint -config-file actionlint.yaml .github/workflows/*.yml
```

The parser tests use real success and failure comments in `.github/fixtures/`.
