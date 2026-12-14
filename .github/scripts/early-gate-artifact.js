'use strict';

// Parses the completion comment posted by the Early Gate pipeline
// (konflux-central early-gate/tasks/post-build-complete-comment.yaml).
//
// The machine-readable handoff is a hidden HTML block:
//
//   <!-- early-gate-build-complete
//   GAP_PR_COMMIT=<sha>
//   OPERATOR_IMAGE_REF_BY_DIGEST=...
//   BUNDLE_IMAGE_REF_BY_DIGEST=...
//   FBC_IMAGE_REF_BY_DIGEST=...
//   -->
//
// Failed runs only carry GAP_PR_COMMIT. Stale successes are common: the gate
// runs against the PR head SHA recorded in GAP_PR_COMMIT, so callers must
// compare it with the current head before using any image.

const BLOCK_RE = /<!--\s*early-gate-build-complete\s*\r?\n([\s\S]*?)-->/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
// registry[:port]/repo[/subrepo]@sha256:<64 hex>
const IMAGE_REF_RE =
  /^[a-z0-9][a-z0-9._-]*(?::[0-9]+)?(?:\/[a-z0-9][a-z0-9._-]*)+@sha256:[0-9a-f]{64}$/;

const DASHBOARD_COMPONENT = 'odh-dashboard';
const DASHBOARD_READY_STATUS = 'PR build ready';
const GATE_BOT_LOGIN = 'rhods-ci-bot';
const SUCCESS_LABEL = 'early-gate-build-successful';
const FAILURE_LABEL = 'early-gate-build-failed';
const GATE_TRIGGER_COMMENT = '/early-gate-build';

function parseFields(block) {
  const fields = {};
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (!/^[A-Z0-9_]+$/.test(key)) continue;
    fields[key] = value;
  }
  return fields;
}

function splitRow(line) {
  const inner = line.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function stripMarkup(value) {
  return String(value || '')
    .replace(/`/g, '')
    .replace(/\*\*/g, '')
    .replace(/\\\|/g, '|')
    .trim();
}

function normalizeStatus(value) {
  return stripMarkup(value)
    .replace(/:[a-z0-9_+-]+:/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseGroupTesting(comment) {
  const lines = comment.split(/\r?\n/);
  const start = lines.findIndex((line) => /group testing summary/i.test(line));
  if (start === -1) return [];

  const rows = [];
  let inTable = false;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('|')) {
      if (inTable && rows.length > 0) break;
      continue;
    }
    const cells = splitRow(line);
    if (!inTable) {
      if (cells[0] && cells[1] && cells[0].toLowerCase() === 'pr' && cells[1].toLowerCase() === 'component') {
        inTable = true;
      }
      continue;
    }
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    if (cells.length < 4) continue;
    rows.push({
      pr: cells[0],
      component: stripMarkup(cells[1]),
      tag: stripMarkup(cells[2]),
      status: normalizeStatus(cells[3]),
      digest: stripMarkup(cells[4] || ''),
    });
  }
  return rows;
}

function parseEarlyGateComment(body) {
  const text = String(body || '');
  const match = text.match(BLOCK_RE);
  const result = {
    present: Boolean(match),
    kind: 'none',
    gateCommit: null,
    operatorImage: null,
    bundleImage: null,
    fbcImage: null,
    components: [],
    dashboard: null,
    errors: [],
  };
  if (!match) return result;

  if (/Early Gate Build Passed/i.test(text)) result.kind = 'success';
  else if (/Early Gate Build Failed/i.test(text)) result.kind = 'failure';
  else result.kind = 'unknown';

  const fields = parseFields(match[1]);

  if (fields.GAP_PR_COMMIT) {
    if (COMMIT_RE.test(fields.GAP_PR_COMMIT)) result.gateCommit = fields.GAP_PR_COMMIT;
    else result.errors.push(`GAP_PR_COMMIT is not a 40-character sha: ${fields.GAP_PR_COMMIT}`);
  }

  for (const [key, prop] of [
    ['OPERATOR_IMAGE_REF_BY_DIGEST', 'operatorImage'],
    ['BUNDLE_IMAGE_REF_BY_DIGEST', 'bundleImage'],
    ['FBC_IMAGE_REF_BY_DIGEST', 'fbcImage'],
  ]) {
    const value = fields[key];
    if (!value) continue;
    if (!IMAGE_REF_RE.test(value)) {
      result.errors.push(`${key} is not a digest-pinned image reference: ${value}`);
      continue;
    }
    result[prop] = value;
  }

  result.components = parseGroupTesting(text);
  const dashboard = result.components.find((row) => row.component === DASHBOARD_COMPONENT) || null;
  if (dashboard) {
    result.dashboard = {
      ...dashboard,
      ready: dashboard.status.toLowerCase() === DASHBOARD_READY_STATUS.toLowerCase(),
    };
  }
  return result;
}

function isGateTriggerComment(body) {
  // PaC matches (?m)^/early-gate(-build)?$ — no leading whitespace allowed.
  const firstLine = String(body || '').split(/\r?\n/, 1)[0];
  return firstLine === GATE_TRIGGER_COMMENT;
}

/**
 * Decide whether a parsed gate comment can feed the candidate promotion job.
 * `expectedSha` is the current PR head; anything else is a stale artifact.
 */
function isPromotable(parsed, expectedSha, options = {}) {
  const requireDashboardReady = options.requireDashboardReady !== false;
  if (!parsed || !parsed.present) return { ok: false, reason: 'no early-gate completion block' };
  if (parsed.errors.length > 0) return { ok: false, reason: `invalid handoff: ${parsed.errors.join('; ')}` };
  if (parsed.kind !== 'success') return { ok: false, reason: `early-gate run did not pass (kind=${parsed.kind})` };
  if (!parsed.gateCommit) return { ok: false, reason: 'handoff has no GAP_PR_COMMIT' };
  if (expectedSha && parsed.gateCommit !== expectedSha) {
    return {
      ok: false,
      reason: `stale gate artifact: built ${parsed.gateCommit.slice(0, 12)}, PR head is ${expectedSha.slice(0, 12)}`,
    };
  }
  if (!parsed.fbcImage) return { ok: false, reason: 'success comment has no FBC image digest' };
  if (!DIGEST_RE.test(parsed.fbcImage.split('@').pop() || '')) {
    return { ok: false, reason: 'FBC image is not digest-pinned' };
  }
  if (requireDashboardReady) {
    if (!parsed.dashboard) return { ok: false, reason: 'group testing summary has no odh-dashboard row' };
    if (!parsed.dashboard.ready) {
      return { ok: false, reason: `odh-dashboard row is "${parsed.dashboard.status}", not "${DASHBOARD_READY_STATUS}"` };
    }
  }
  return { ok: true, reason: 'gate artifact is current and promotable' };
}

module.exports = {
  DASHBOARD_COMPONENT,
  DASHBOARD_READY_STATUS,
  FAILURE_LABEL,
  GATE_BOT_LOGIN,
  GATE_TRIGGER_COMMENT,
  SUCCESS_LABEL,
  isGateTriggerComment,
  isPromotable,
  parseEarlyGateComment,
  parseGroupTesting,
};

if (require.main === module) {
  const fs = require('fs');
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node early-gate-artifact.js <comment.md> [expected-sha]');
    process.exit(2);
  }
  const parsed = parseEarlyGateComment(fs.readFileSync(file, 'utf8'));
  const verdict = isPromotable(parsed, process.argv[3] || null);
  console.log(JSON.stringify({ parsed, verdict }, null, 2));
}
