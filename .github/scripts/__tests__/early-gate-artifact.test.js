'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  DASHBOARD_COMPONENT,
  isGateTriggerComment,
  isPromotable,
  parseEarlyGateComment,
  parseGroupTesting,
} = require('../early-gate-artifact');
const { decide, summarizeGate } = require('../early-gate-pr-orchestrator');
const { findMarker, hasActiveMarker, markerBody, markerState } = require('../candidate-promotion-marker');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', name), 'utf8');
const success = fixture('early-gate-success.md');
const failure = fixture('early-gate-failure.md');
const GATE_SHA = '631c27e41f21953a888d9dbfab878e5539cb8176';
const FBC = 'quay.io/rhoai/rhoai-fbc-fragment@sha256:62eb1800304d335139fc32f5e08b12020e72a67323152f83b5e4778bf29426c8';

test('parses the success handoff block and the dashboard row', () => {
  const parsed = parseEarlyGateComment(success);
  assert.equal(parsed.present, true);
  assert.equal(parsed.kind, 'success');
  assert.equal(parsed.gateCommit, GATE_SHA);
  assert.equal(parsed.fbcImage, FBC);
  assert.match(parsed.operatorImage, /odh-rhel9-operator@sha256:[0-9a-f]{64}$/);
  assert.match(parsed.bundleImage, /odh-operator-bundle@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.components.length, 14);
  assert.equal(parsed.components[0].component, 'odh-core-bff');
  assert.equal(parsed.dashboard.component, DASHBOARD_COMPONENT);
  assert.equal(parsed.dashboard.ready, true);
  assert.equal(parsed.dashboard.digest, 'sha256:97cd5');
});

test('success is promotable only for the same head sha', () => {
  const parsed = parseEarlyGateComment(success);
  assert.equal(isPromotable(parsed, GATE_SHA).ok, true);

  const stale = isPromotable(parsed, 'f'.repeat(40));
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /stale gate artifact/);
});

test('failed runs expose the commit but no artifact', () => {
  const parsed = parseEarlyGateComment(failure);
  assert.equal(parsed.kind, 'failure');
  assert.equal(parsed.gateCommit, '2a6d34076ce92f2bb76c7b7e606120b73fba8e1c');
  assert.equal(parsed.fbcImage, null);
  assert.equal(parsed.dashboard, null);
  const verdict = isPromotable(parsed, parsed.gateCommit);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /did not pass/);
});

test('ignores comments without the hidden block', () => {
  const parsed = parseEarlyGateComment('lgtm, ship it');
  assert.equal(parsed.present, false);
  assert.equal(parsed.kind, 'none');
  assert.equal(isPromotable(parsed, GATE_SHA).ok, false);
});

test('rejects malformed image refs instead of passing them to Jenkins', () => {
  const broken = success.replace(
    /FBC_IMAGE_REF_BY_DIGEST=.*/,
    'FBC_IMAGE_REF_BY_DIGEST=quay.io/rhoai/rhoai-fbc-fragment:latest',
  );
  const parsed = parseEarlyGateComment(broken);
  assert.equal(parsed.fbcImage, null);
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /FBC_IMAGE_REF_BY_DIGEST/);
  assert.equal(isPromotable(parsed, GATE_SHA).ok, false);
});

test('requires the odh-dashboard row to be PR build ready', () => {
  const missing = success.replace(/^\| \[#2935\].*odh-dashboard.*$/gm, '');
  const parsed = parseEarlyGateComment(missing);
  assert.equal(parsed.dashboard, null);
  assert.match(isPromotable(parsed, GATE_SHA).reason, /no odh-dashboard row/);

  const usingRelease = success.replace(
    /^(\| \[#2935\].*\| odh-dashboard \|.*\| )PR build ready( \|)/gm,
    '$1**Using release**$2',
  );
  const fallback = parseEarlyGateComment(usingRelease);
  assert.equal(fallback.dashboard.ready, false);
  assert.match(isPromotable(fallback, GATE_SHA).reason, /Using release/);
});

test('group table parsing ignores the artifacts table above it', () => {
  const rows = parseGroupTesting(success);
  assert.equal(rows.length, 14);
  assert.ok(rows.every((row) => row.component !== 'Operator'));
  assert.ok(rows.every((row) => row.status === 'PR build ready'));
});

test('recognises only an exact gate trigger comment', () => {
  assert.equal(isGateTriggerComment('/early-gate-build'), true);
  assert.equal(isGateTriggerComment('/early-gate-build\n\n<!-- x -->'), true);
  assert.equal(isGateTriggerComment(' /early-gate-build'), false);
  assert.equal(isGateTriggerComment('/early-gate-build please'), false);
});

test('summarizeGate detects an in-flight run and per-sha outcomes', () => {
  const comments = [
    { body: '/early-gate-build', created_at: '2026-12-14T10:00:00Z', user: { login: 'github-actions[bot]' } },
    { body: success, created_at: '2026-12-14T11:00:00Z', user: { login: 'rhods-ci-bot' } },
  ];
  const green = summarizeGate(comments, GATE_SHA);
  assert.equal(green.successForHead, true);
  assert.equal(green.gateInFlight, false);

  const running = summarizeGate(
    [
      { body: success, created_at: '2026-12-14T11:00:00Z', user: { login: 'rhods-ci-bot' } },
      { body: '/early-gate-build', created_at: '2026-12-14T12:00:00Z', user: { login: 'github-actions[bot]' } },
    ],
    GATE_SHA,
  );
  assert.equal(running.gateInFlight, true);
});

test('decide refuses a stale dev branch unless syncing is requested', () => {
  assert.equal(decide({ aheadBy: 5, behindBy: 90 }).action, 'refuse');
  assert.match(decide({ aheadBy: 5, behindBy: 90, source: 'dev', target: 'main' }).reason, /dev is 90 commit/);
  assert.equal(decide({ aheadBy: 5, behindBy: 90, syncDevFromMain: true }).action, 'create-and-trigger');
});

test('decide stays idempotent for green and in-flight gates', () => {
  assert.equal(decide({ aheadBy: 5, prExists: true }).action, 'trigger');
  assert.equal(decide({ aheadBy: 5, prExists: true, successForHead: true }).action, 'noop');
  assert.equal(
    decide({ aheadBy: 5, prExists: true, successForHead: true, force: true }).action,
    'trigger',
  );
  assert.equal(decide({ aheadBy: 5, prExists: true, gateInFlight: true }).action, 'noop');
  assert.equal(decide({ aheadBy: 5, prExists: true, dryRun: true }).action, 'noop');
  assert.equal(decide({ aheadBy: 0 }).action, 'noop');
  assert.equal(decide({ aheadBy: 5, prExists: true, failureForHead: true }).reason, 'previous gate run failed for this head; retrying');
});

test('receipt markers block duplicates without wedging on failures', () => {
  const sha = GATE_SHA;
  const queued = {
    body: markerBody({ state: 'queued', prNumber: 42, sha, correlationId: 'c', odsBuildUrl: FBC, queueUrl: 'https://q' }),
    created_at: new Date().toISOString(),
  };
  const comments = [queued];
  assert.equal(markerState(queued.body).state, 'queued');
  assert.notEqual(findMarker(comments, sha), null);
  assert.equal(hasActiveMarker(comments, sha).active, true);

  const failed = { ...queued, body: markerBody({ state: 'failed', prNumber: 42, sha, correlationId: 'c', odsBuildUrl: FBC }) };
  assert.equal(hasActiveMarker([failed], sha).active, false);

  const pending = { ...queued, body: markerBody({ state: 'pending', prNumber: 42, sha, correlationId: 'c', odsBuildUrl: FBC }) };
  assert.equal(hasActiveMarker([pending], sha).active, true);
  const old = { ...pending, created_at: new Date(Date.now() - 31 * 60 * 1000).toISOString() };
  assert.equal(hasActiveMarker([old], sha).active, false);

  assert.equal(hasActiveMarker([queued], 'a'.repeat(40)).active, false);
});
