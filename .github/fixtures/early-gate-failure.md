<!-- early-gate-build-complete
GAP_PR_COMMIT=2a6d34076ce92f2bb76c7b7e606120b73fba8e1c
-->
:x: **Early Gate Build Failed**

| Field | Value |
|-------|-------|
| **Status** | :x: FAILED |
| **Ephemeral branch** | `eg-2935-c997d933-1095-482d-9fd5-6b32826dd3f8` _(deleted when the run finished)_ |
| **PipelineRun** | [`early-gate-ci-build-sg2wm`](https://konflux-ui.apps.stone-prod-p02.hjvn.p1.openshiftapps.com/ns/rhoai-tenant/pipelinerun/early-gate-ci-build-sg2wm) |

**Blocks**

| Block | Build | DR-6 verification |
|-------|-------|-------------------|
| 1 · Operator | — did not run | n/a |
| 2 · Bundle | — did not run | — did not run |
| 3 · FBC | — did not run | — did not run |

Digests are not reported on a failed run: Tekton skips a `finally`
task that references a result of a task that failed, so this comment
is built from task statuses alone.  Open the PipelineRun for the
images the blocks that did pass produced.

<details><summary>Pipeline Diagnostics</summary>

#### TaskRun Summary

| Task | Status | Duration | Failed Step | Exit Code |
|------|--------|----------|-------------|-----------|
| init | Succeeded | 15s | — | — |
| clear-eg-build-labels | Succeeded | 9s | — | — |
| clone-build-config | Succeeded | 18s | — | — |
| resolve-group-configuration | Succeeded | 33s | — | — |
| generate-snapshot | StepFailed | 2m45s | — | — |
| comment-on-leader-pr-failure | Running | — | — | — |
| label-build-failed | Running | — | — | — |
| cleanup-bundle-ephemeral-branch | Running | — | — | — |
| cleanup-ephemeral-branch | Running | — | — | — |
| cleanup-fbc-ephemeral-branch | Running | — | — | — |

#### KubeArchive Recovery Commands

```bash
kubectl ka get taskrun -n rhoai-tenant -l tekton.dev/pipelineRun=early-gate-ci-build-sg2wm
# For a specific pod's logs:
kubectl ka logs pod/<pod-name> -c <step-container> -n rhoai-tenant
```

</details>

### Required collaborator PR images blocked

Source: snapshot admission checks for this Early Gate run.

> [!WARNING]
> The Early Gate pipeline failed **before** component builds could be verified.
> The table below shows the pre-trigger state from the PR Monitor, which may not reflect current build status.
>
> The failure occurred in the **generate-snapshot** task. This typically indicates
> a PR image readiness timeout or stale state data, not a component build failure.

| Collaborator PR | Failing/Pending Build Pipelines | Blocked Images |
|---|---|---|
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | [odh-mod-arch-notebooks-v3-7](https://github.com/red-hat-data-services/odh-dashboard/runs/143256639763) | All images from this PR |

No release-image substitution was permitted for these components.

---

## ⚠️ Group Testing Format Issue

Found `earlygate` mentioned in your PR description, but it's not in the correct format for group testing.

**To enable group testing, use this format:**

```markdown
## Early Gate Testing
https://github.com/red-hat-data-services/REPO/pull/NUMBER
```

**Requirements:**
- Must be a markdown heading (# or ##) containing "earlygate"
- Only PRs from `red-hat-data-services` organization

See [Group Testing](https://github.com/red-hat-data-services/konflux-central/tree/main/early-gate) for details.

---
Posted by Early Gate

