# L4 early-gate pilot — `dev` topology

Temporary marker for the downstream early-gate pilot (RHAI-50780 / RHAI-50219).

**Do not merge.** This PR exists to be a *leader PR*: label `early-gate`, comment
`/early-gate-build`, and the downstream gate builds an operator/bundle/FBC catalog
from the group it resolves, then reports digests back on this PR.

Supersedes the `integration → main` pilot (odh-dashboard#2935) now that `dev` is the
agreed "before main" branch. Same mechanism, different base branch: the launchers in
`.tekton/early-gate-ci-{build,test}.yaml` are base-branch agnostic and PaC resolves
them from the PR head.

Delete this file and branch once the `dev` workflow is settled.

(2026-12-23) Added `operator-output-image` to the launcher — required by konflux-central #4940.
