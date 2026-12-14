<!-- early-gate-build-complete
GAP_PR_COMMIT=631c27e41f21953a888d9dbfab878e5539cb8176
OPERATOR_IMAGE_REF_BY_DIGEST=quay.io/rhoai/odh-rhel9-operator@sha256:217dd04ba925e210c78d214943b1166684cb8e70820058085c80466ba8d1eed0
BUNDLE_IMAGE_REF_BY_DIGEST=quay.io/rhoai/odh-operator-bundle@sha256:e847c2fed63241387c8563638dcc1229c471f894fc9e46b1d8d8dddf72d34afb
FBC_IMAGE_REF_BY_DIGEST=quay.io/rhoai/rhoai-fbc-fragment@sha256:62eb1800304d335139fc32f5e08b12020e72a67323152f83b5e4778bf29426c8
-->
:white_check_mark: **Early Gate Build Passed**

| Field | Value |
|-------|-------|
| **Status** | :white_check_mark: SUCCESS |
| **RHOAI Version** | `3.7-ea.1` |
| **Ephemeral branch** | `eg-2935-5786bee2-f409-44b0-ae36-5a21481dbe6a` _(deleted when the run finished)_ |
| **PipelineRun** | [`early-gate-ci-build-2gq54`](https://konflux-ui.apps.stone-prod-p02.hjvn.p1.openshiftapps.com/ns/rhoai-tenant/pipelinerun/early-gate-ci-build-2gq54) |

**Artifacts**

| Block | Repository | Tag | Digest | Verified |
|-------|------------|-----|--------|----------|
| 1 · Operator | `quay.io/rhoai/odh-rhel9-operator` | [`eg-2935-5786bee2`](https://github.com/red-hat-data-services/rhods-operator/tree/eg-2935-5786bee2-f409-44b0-ae36-5a21481dbe6a) | `sha256:217dd04ba925e210c78d214943b1166684cb8e70820058085c80466ba8d1eed0` | :white_check_mark: |
| 2 · Bundle | `quay.io/rhoai/odh-operator-bundle` | [`eg-bundle-2935-5786bee2`](https://github.com/red-hat-data-services/RHOAI-Build-Config/tree/eg-bundle-2935-5786bee2-f409-44b0-ae36-5a21481dbe6a) | `sha256:e847c2fed63241387c8563638dcc1229c471f894fc9e46b1d8d8dddf72d34afb` | :white_check_mark: |
| 3 · FBC | `quay.io/rhoai/rhoai-fbc-fragment` | [`eg-fbc-2935-5786bee2`](https://github.com/red-hat-data-services/RHOAI-Build-Config/tree/eg-fbc-2935-5786bee2-f409-44b0-ae36-5a21481dbe6a) | `sha256:62eb1800304d335139fc32f5e08b12020e72a67323152f83b5e4778bf29426c8` | :white_check_mark: |

A passing operator verdict means the bundle CSV contains the operator digest produced by Block 1; it does not validate the operator image itself.

<details><summary>Full pull refs</summary>

```
quay.io/rhoai/odh-rhel9-operator@sha256:217dd04ba925e210c78d214943b1166684cb8e70820058085c80466ba8d1eed0
quay.io/rhoai/odh-operator-bundle@sha256:e847c2fed63241387c8563638dcc1229c471f894fc9e46b1d8d8dddf72d34afb
quay.io/rhoai/rhoai-fbc-fragment@sha256:62eb1800304d335139fc32f5e08b12020e72a67323152f83b5e4778bf29426c8
```

</details>

Install the catalog from the Block 3 image (regenerated from `catalog/v4.19/rhods-operator/catalog.yaml`).

[Operator build](https://konflux-ui.apps.stone-prod-p02.hjvn.p1.openshiftapps.com/ns/rhoai-tenant/pipelinerun/rhods-operator-eg-on-push-lxgrk) · [Bundle build](https://konflux-ui.apps.stone-prod-p02.hjvn.p1.openshiftapps.com/ns/rhoai-tenant/pipelinerun/rhods-operator-bundle-eg-on-push-757w8) · [FBC build](https://konflux-ui.apps.stone-prod-p02.hjvn.p1.openshiftapps.com/ns/rhoai-tenant/pipelinerun/rhoai-fbc-fragment-eg-on-push-5v7g9)

---

**Group Testing Summary** — 1 repositories in group

| PR | Component | Tag | Status | Digest |
|---|---|---|---|---|
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-core-bff | `on-pr-2935` | PR build ready | `sha256:bfc30` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-dashboard-operator | `on-pr-2935` | PR build ready | `sha256:33a35` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-dashboard | `on-pr-2935` | PR build ready | `sha256:97cd5` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-agent-ops | `on-pr-2935` | PR build ready | `sha256:822f5` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-automl | `on-pr-2935` | PR build ready | `sha256:20791` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-autorag | `on-pr-2935` | PR build ready | `sha256:2b490` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-eval-hub | `on-pr-2935` | PR build ready | `sha256:42583` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-gen-ai | `on-pr-2935` | PR build ready | `sha256:6463e` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-maas | `on-pr-2935` | PR build ready | `sha256:28142` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-mlflow | `on-pr-2935` | PR build ready | `sha256:aaad3` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-model-registry | `on-pr-2935` | PR build ready | `sha256:fe0f5` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-data-connect-hub | `on-pr-2935` | PR build ready | `sha256:350b0` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-data-registry | `on-pr-2935` | PR build ready | `sha256:490da` |
| [#2935](https://github.com/red-hat-data-services/odh-dashboard/pull/2935) | odh-mod-arch-notebooks | `on-pr-2935` | PR build ready | `sha256:a67bf` |

PR links identify verified PR images. Rows marked **Using release** use the release baseline and do not test the requested PR's code; collaborator links and diagnostic details appear below.

---
Posted by Early Gate

