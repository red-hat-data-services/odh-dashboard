'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const SCRIPT = path.join(__dirname, '..', 'trigger-candidate-promotion.sh');
const SCRIPT_TEXT = fs.readFileSync(SCRIPT, 'utf8');
const FBC =
  'quay.io/rhoai/rhoai-fbc-fragment@sha256:62eb1800304d335139fc32f5e08b12020e72a67323152f83b5e4778bf29426c8';
const JENKINS_HOST = 'jenkins.internal.example';
const JENKINS_URL = `https://${JENKINS_HOST}`;
const USER = 'ci-bot';
const TOKEN = 'supersecret-token-value';
const BODY_SENTINEL = 'SENSITIVE_BODY_SENTINEL';
const QUEUE_SENTINEL = 'queue/item/4242';

// Mimics libcurl: prints -w output on stdout, writes response body/headers,
// and (like real curl) echoes the URL on stderr only when -S is supplied.
const STUB_CURL = `#!/usr/bin/env bash
out=""; hdr=""; url=""
args=("$@")
loud=0
for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in
    -o) out="\${args[i + 1]}" ;;
    -D) hdr="\${args[i + 1]}" ;;
    -S|-sS) loud=1 ;;
  esac
done
url="\${args[\${#args[@]} - 1]}"
printf '%s\\n' "\${url}" >> "\${STUB_URL_LOG}"
[ -n "\${out}" ] && printf '%s %s\\n' "\${BODY_SENTINEL}" "\${QUEUE_SENTINEL}" > "\${out}"
[ -n "\${hdr}" ] && printf 'Location: %s/%s/\\n' "\${url}" "\${QUEUE_SENTINEL}" > "\${hdr}"
if [ "\${STUB_FAIL}" = "1" ]; then
  [ "\${loud}" = "1" ] && printf 'curl: (7) Failed to connect to %s\\n' "\${url}" >&2
  exit 7
fi
printf '%s' "\${STUB_HTTP_CODE:-201}"
`;

function runScript(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promotion-log-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'curl'), STUB_CURL, { mode: 0o755 });
  const urlLog = path.join(dir, 'urls.log');
  const githubOutput = path.join(dir, 'github-output');
  fs.writeFileSync(urlLog, '');
  fs.writeFileSync(githubOutput, '');

  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      ODS_BUILD_URL: FBC,
      JENKINS_URL,
      JENKINS_USER: USER,
      JENKINS_API_TOKEN: TOKEN,
      CORRELATION_ID: 'https://github.com/org/repo/pull/1@abc123',
      GITHUB_OUTPUT: githubOutput,
      STUB_URL_LOG: urlLog,
      STUB_FAIL: '0',
      STUB_HTTP_CODE: '201',
      ...extraEnv,
    },
  });

  return {
    ...result,
    combined: `${result.stdout || ''}${result.stderr || ''}`,
    githubOutput: fs.readFileSync(githubOutput, 'utf8'),
    urlLog: fs.readFileSync(urlLog, 'utf8'),
  };
}

test('successful trigger logs no endpoint, credentials, body or queue URL', () => {
  const run = runScript();
  assert.equal(run.status, 0, run.stderr);
  for (const secret of [JENKINS_HOST, USER, TOKEN, BODY_SENTINEL, QUEUE_SENTINEL, 'Location']) {
    assert.ok(!run.combined.includes(secret), `stdout/stderr leaked: ${secret}`);
  }
  assert.match(run.combined, /candidate promotion queued \(HTTP 201\)/);
  assert.equal(run.githubOutput.trim(), 'http_code=201');
});

test('curl failure does not echo the endpoint or the URL', () => {
  const run = runScript({ STUB_FAIL: '1' });
  assert.notEqual(run.status, 0);
  assert.match(run.combined, /curl failed to reach the Jenkins endpoint/);
  for (const secret of [JENKINS_HOST, USER, TOKEN, QUEUE_SENTINEL]) {
    assert.ok(!run.combined.includes(secret), `stdout/stderr leaked: ${secret}`);
  }
  assert.equal(run.githubOutput.trim(), '');
});

test('HTTP rejection withholds the response body', () => {
  const run = runScript({ STUB_HTTP_CODE: '500' });
  assert.notEqual(run.status, 0);
  assert.match(run.combined, /Jenkins rejected the trigger \(HTTP 500\); response body withheld/);
  for (const secret of [JENKINS_HOST, BODY_SENTINEL, QUEUE_SENTINEL]) {
    assert.ok(!run.combined.includes(secret), `stdout/stderr leaked: ${secret}`);
  }
});

test('script requires JENKINS_URL instead of embedding a default', () => {
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ODS_BUILD_URL: FBC },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /JENKINS_URL/);
});

test('script never prints the endpoint outside dry run and never hardcodes a host', () => {
  assert.doesNotMatch(SCRIPT_TEXT, /rh-ods\.com|jenkins\.[a-z0-9.-]+/);
  assert.doesNotMatch(SCRIPT_TEXT, /curl\s+-sS/);
  const endpointPrints = SCRIPT_TEXT.split('\n').filter((line) => /printf.*\$\{endpoint\}/.test(line));
  assert.equal(endpointPrints.length, 1);
  assert.match(endpointPrints[0], /DRY_RUN: POST/);
});
