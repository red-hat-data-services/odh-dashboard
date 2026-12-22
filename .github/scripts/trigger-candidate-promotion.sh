#!/usr/bin/env bash
#
# Trigger components/dashboard/candidate-promotion through buildWithParameters.
#
# Inputs (environment):
#   ODS_BUILD_URL            required, digest-pinned FBC image ref
#   JENKINS_URL              required, Jenkins base URL (repository secret so the
#                            host stays out of the Actions log)
#   JENKINS_JOB              default components/dashboard/candidate-promotion
#   JENKINS_TRIGGER_TOKEN    job authenticationToken (stored as a secret)
#   JENKINS_USER             optional, provide with JENKINS_API_TOKEN for basic auth
#   JENKINS_API_TOKEN        optional
#   CORRELATION_ID           optional build description / trace id (encode the PR and sha here)
#   COMPONENT, TEST_SUITE, CLUSTER_NAME, UPDATE_CHANNEL, TEST_ENVIRONMENT,
#   OPENSHIFT_VERSION, CLEAN_CLUSTER, TESTS_FAIL_BUILD are defaulted on the
#   Jenkins job; export any of them to override the job default explicitly.
#   DRY_RUN=1                print the request without sending it
#   ALLOW_TAG_REF=1          accept a tag instead of a digest (not recommended)
#   JENKINS_CA_BUNDLE        path to a PEM bundle used to verify the Jenkins
#                            certificate (preferred when the internal CA is not
#                            in the runner trust store)
#   JENKINS_CURL_INSECURE=1  skip certificate verification (internal endpoints
#                            only; the itup runners cannot validate the internal
#                            CA, same trade-off cypress-e2e-test.yml makes)
#
# Outputs (when GITHUB_OUTPUT is set): http_code
#
# Logging policy: never print the Jenkins response body, queue URL, build
# numbers, user names or tokens. Only the HTTP status and correlation id are
# written to stdout/stderr so Actions logs stay free of Jenkins detail.

set -euo pipefail
umask 077

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

: "${ODS_BUILD_URL:?ODS_BUILD_URL (candidate FBC image reference) is required}"

: "${JENKINS_URL:?JENKINS_URL (Jenkins base URL repository variable) is required}"
JENKINS_JOB="${JENKINS_JOB:-components/dashboard/candidate-promotion}"
DRY_RUN="${DRY_RUN:-0}"

DIGEST_REF_RE='^[a-z0-9][a-z0-9._-]*(:[0-9]+)?(/[a-z0-9][a-z0-9._-]*)+@sha256:[0-9a-f]{64}$'
TAG_REF_RE='^[a-z0-9][a-z0-9._-]*(:[0-9]+)?(/[a-z0-9][a-z0-9._-]*)+(:[A-Za-z0-9._-]+)?$'

if ! printf '%s' "${ODS_BUILD_URL}" | grep -Eq "${DIGEST_REF_RE}"; then
  if [ "${ALLOW_TAG_REF:-0}" = "1" ] && printf '%s' "${ODS_BUILD_URL}" | grep -Eq "${TAG_REF_RE}"; then
    printf 'warning: ODS_BUILD_URL is not digest-pinned: %s\n' "${ODS_BUILD_URL}" >&2
  else
    die "ODS_BUILD_URL must be a digest-pinned image reference (repo@sha256:<64 hex>)"
  fi
fi

job_path="/job/$(printf '%s' "${JENKINS_JOB}" | sed 's#/#/job/#g')/buildWithParameters"
endpoint="${JENKINS_URL%/}${job_path}"

# The artifact is the only parameter this pipeline must supply. Everything else
# is defaulted on the Jenkins job so the trigger stays free of job policy.
data_args=(--data-urlencode "ODS_BUILD_URL=${ODS_BUILD_URL}")
if [ -n "${CORRELATION_ID:-}" ]; then
  data_args+=(--data-urlencode "CORRELATION_ID=${CORRELATION_ID}")
fi
for param in COMPONENT TEST_SUITE CLUSTER_NAME UPDATE_CHANNEL TEST_ENVIRONMENT OPENSHIFT_VERSION CLEAN_CLUSTER TESTS_FAIL_BUILD; do
  value="${!param:-}"
  if [ -n "${value}" ]; then
    data_args+=(--data-urlencode "${param}=${value}")
  fi
done

tls_args=()
if [ -n "${JENKINS_CA_BUNDLE:-}" ]; then
  [ -r "${JENKINS_CA_BUNDLE}" ] || die "JENKINS_CA_BUNDLE is set but not readable"
  tls_args=(--cacert "${JENKINS_CA_BUNDLE}")
elif [ "${JENKINS_CURL_INSECURE:-0}" = "1" ]; then
  tls_args=(-k)
fi

curl_failed() {
  case "${1:-0}" in
    60) die "Jenkins TLS certificate could not be verified; provide JENKINS_CA_BUNDLE or set JENKINS_CURL_INSECURE=1" ;;
    *) die "curl failed to reach the Jenkins endpoint (curl exit ${1:-unknown})" ;;
  esac
}

auth_args=()
if [ -n "${JENKINS_USER:-}" ] && [ -n "${JENKINS_API_TOKEN:-}" ]; then
  auth_args=(--user "${JENKINS_USER}:${JENKINS_API_TOKEN}")
elif [ -n "${JENKINS_USER:-}" ] || [ -n "${JENKINS_API_TOKEN:-}" ]; then
  die "JENKINS_USER and JENKINS_API_TOKEN must be set together"
elif [ -n "${JENKINS_TRIGGER_TOKEN:-}" ]; then
  data_args+=(--data-urlencode "token=${JENKINS_TRIGGER_TOKEN}")
else
  die "provide JENKINS_USER + JENKINS_API_TOKEN, or JENKINS_TRIGGER_TOKEN"
fi

if [ "${DRY_RUN}" = "1" ]; then
  # Print the job path only: the Jenkins host stays out of the log even in dry runs.
  printf 'DRY_RUN: POST %s\n' "${job_path}"
  printf 'DRY_RUN params:\n'
  for ((i = 0; i < ${#data_args[@]}; i += 2)); do
    entry="${data_args[i + 1]}"
    case "${entry}" in
      token=*) printf '  token=***\n' ;;
      *) printf '  %s\n' "${entry}" ;;
    esac
  done
  printf 'DRY_RUN auth: %s\n' "$([ ${#auth_args[@]} -gt 0 ] && echo 'basic auth (redacted)' || echo 'token parameter')"
  printf 'DRY_RUN correlation: %s\n' "${CORRELATION_ID:-<none>}"
  exit 0
fi

body_file="$(mktemp)"
header_file="$(mktemp)"
cleanup() { rm -f "${body_file}" "${header_file}"; }
trap cleanup EXIT

http_code="$(curl -s ${tls_args[@]+"${tls_args[@]}"} -o "${body_file}" -D "${header_file}" -w '%{http_code}' -X POST \
  ${auth_args[@]+"${auth_args[@]}"} "${data_args[@]}" "${endpoint}")" || curl_failed "$?"

if [ "${http_code}" = "403" ] && grep -qi 'No valid crumb' "${body_file}" && [ ${#auth_args[@]} -gt 0 ]; then
  crumb="$(curl -s ${tls_args[@]+"${tls_args[@]}"} ${auth_args[@]+"${auth_args[@]}"} "${JENKINS_URL%/}/crumbIssuer/api/json" 2>/dev/null |
    sed -n 's/.*"crumb":"\([^"]*\)".*/\1/p')"
  if [ -n "${crumb}" ]; then
    http_code="$(curl -s ${tls_args[@]+"${tls_args[@]}"} -o "${body_file}" -D "${header_file}" -w '%{http_code}' -X POST \
      ${auth_args[@]+"${auth_args[@]}"} -H "Jenkins-Crumb: ${crumb}" \
      "${data_args[@]}" "${endpoint}")"
  fi
fi

case "${http_code}" in
  200|201|302) ;;
  *)
    printf 'Jenkins rejected the trigger (HTTP %s); response body withheld\n' "${http_code}" >&2
    exit 1
    ;;
esac

printf 'candidate promotion queued (HTTP %s)\n' "${http_code}"
[ -n "${CORRELATION_ID:-}" ] && printf 'correlation_id=%s\n' "${CORRELATION_ID}"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf 'http_code=%s\n' "${http_code}" >> "${GITHUB_OUTPUT}"
fi
