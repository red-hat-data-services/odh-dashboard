# Sync main (promote on green)

`sync-main.yml` is the per-component **promotion** step: after a gate
(Jenkins candidate-promotion pipeline, or a human) has proven a commit is
green, this workflow promotes that tested commit from a source branch into a
target branch.

It sits after the gate, not inside it:

```text
candidate build + tests (gate)  ->  sync-main (this workflow)  ->  release work
```

The workflow is self-contained and copyable. Other `red-hat-data-services`
repositories can adopt it by copying the file and changing only defaults and
secrets — not the job logic.

## Why a pull request instead of a push

The workflow never pushes to the target branch. It always:

1. validates that the candidate is a **fast-forward** of the target,
2. pushes a branch **pinned to the tested commit**, and
3. opens a PR into the target.

How that PR merges depends on the target's protection rules. If something is
required (for example a review), the workflow arms auto-merge and the PR waits.
If nothing is required, GitHub reports the PR as clean and the workflow merges
it directly. Either way there is an audit record and nothing is forced.

The merge method is `merge`, so the tested commit stays in history and is not
rewritten by a rebase or squash.

> **Approval gate:** the target's rules always apply. If it requires an
> approving review, promotion on green ends with an armed PR that needs a human
> approval; if it has no required reviews, the PR merges automatically. The
> workflow and Slack message say which happened; they never claim the commit is
> on the target before it is.

## Adopting it in a repository

1. **Copy the workflow**

   ```bash
   mkdir -p .github/workflows
   cp path/to/sync-main.yml .github/workflows/sync-main.yml
   ```

   The name encodes the pilot's target branch. If you promote into something
   other than `main`, rename the file, the `event_type`, and the concurrency
   prefix together (for example `sync-release.yml` / `sync-release`).

2. **Set the branch defaults** (or pass them per dispatch). Edit the two
   `default:` values under `workflow_dispatch.inputs`:

   | Input | Pilot default | Meaning |
   |---|---|---|
   | `source_branch` | `dev` | Branch the gate tested |
   | `target_branch` | `main` | Branch to promote into |

   Do not hardcode topology in the job logic.

3. **Create a GitHub App** installed on the repository with these
   repository permissions:

   | Permission | Access | Why |
   |---|---|---|
   | Contents | Write | Push the pinned promotion branch |
   | Pull requests | Write | Open/reopen the PR and arm auto-merge |
   | Workflows | Write | Candidate commits may touch `.github/workflows/` |

   Store the App's private key as a repository secret:

   - `PROMOTION_APP_PRIVATE_KEY`

   Put the App's public **Client ID** in the workflow's `client-id` input
   (`Iv23liImcJTf2WpbgI7C` for the dashboard App). The Client ID is
   not a secret. When copying the workflow into another repository, replace
   it with that repository's App Client ID.

   > **Why an App token and not `GITHUB_TOKEN`?** PRs opened with the default
   > token do not trigger further workflows, so the PR's checks never run and
   > auto-merge can never complete.

4. **Optional Slack audit.** Set `SLACK_WEBHOOK_URL_PROMOTION` to the webhook
   URL for this team's channel. The secret is per repository, so each team
   keeps its own channel. Without it the workflow runs normally and skips
   notifications.

## Dispatching

### From the gate pipeline (automatic)

Jenkins dispatches a `repository_dispatch` event when the candidate is green:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer ${GITHUB_TOKEN}" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/${OWNER}/${REPO}/dispatches" \
  --data @- <<'JSON'
{
  "event_type": "sync-main",
  "client_payload": {
    "commit_sha": "0123456789abcdef0123456789abcdef01234567",
    "source_branch": "dev",
    "target_branch": "main"
  }
}
JSON
```

`source_branch` and `target_branch` are optional and fall back to the
workflow defaults. `commit_sha` is required and must be the full 40-character
SHA the gate tested. The token used for the dispatch needs Contents: write on
the repository.

The workflow file must exist on the repository's **default branch** — both
`repository_dispatch` and `workflow_dispatch` only find a workflow there. In
the pilot repository the default branch is `dev`.

### Manually (re-dispatch after a human confirms a failure was unrelated)

Actions tab → **Sync main** → **Run workflow**. Keep **Use workflow from** on
the default branch (`dev`), then provide:

- `commit_sha` — the tested SHA
- `source_branch` / `target_branch`
- `confirm` — type `SYNC_MAIN`

Re-dispatching is intentional: a human can take responsibility for a failure
the gate reported as unrelated.

## Guards

Every guard fails the run; nothing is forced.

| Guard | Behaviour |
|---|---|
| Dispatch ref | Must be the repository default branch |
| Manual confirmation | `workflow_dispatch` requires `confirm=SYNC_MAIN` |
| SHA format | Exactly 40 lowercase hex characters |
| Branch names | Character-validated; source and target must differ |
| Branches exist | Both must exist in the repository |
| Tested commit | `commit_sha` must be **on** `source_branch` (an ancestor of its tip) |
| Fast-forward | `target_branch` must be an ancestor of `commit_sha` |
| Already promoted | No-op success if the target already contains the SHA |
| Idempotent re-run | Reuses the pinned branch and PR; reopens a closed PR |
| Concurrent runs | Serialized per target branch; never cancelled mid-flight |

## What the workflow creates

- **Branch** `promotion/<target>/<first 12 SHA chars>` — pinned to the tested
  commit, so later pushes to the source branch cannot change what merges.
- **PR** into the target, titled
  `Promote <source>@<short SHA> to <target>`, linking the tested commit and
  the gate run.
- **Auto-merge** armed with the `merge` method. If nothing blocks the PR
  (no required reviews or checks), GitHub refuses to arm auto-merge, so the
  workflow merges the PR directly instead.
- **Slack** lines for the dispatch result (armed / refused / no-op / failed)
  and for the PR outcome (merged / closed without merge).

## Topology note (pilot)

Dashboard's flow is `dev` → `main`. `dev` is the repository's default branch:
contributors land work there, L4 tests run there, and this workflow promotes a
green `dev` commit into `main`.

Because all work lands on `dev`, it normally contains `main` and the
fast-forward check passes automatically — there is no extra step. The check
only matters if `main` has a commit `dev` lacks (for example a hotfix landed
on `main` directly): the promotion is then refused rather than silently
dropping that commit. In that case, merge `main` into `dev`, re-run the gate,
then promote.

Because `dev` is the default branch, dispatch from `dev`; the workflow file
must exist there.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `not on '<source>'` | The source branch does not contain that commit. Re-run the gate on a commit from the source branch. |
| `is not an ancestor ... not a fast-forward` | Target moved ahead of the candidate. Rebase/sync the source onto the target first. |
| `Could not arm auto-merge` | Auto-merge disabled, merge method not allowed, or the PR is in an unexpected state. A clean PR is merged directly instead. |
| PR checks never run | The PR was opened with `GITHUB_TOKEN` instead of the App token. |
| `Permission ... Workflows` on push | The App lacks the Workflows permission and the candidate touches `.github/workflows/`. |
