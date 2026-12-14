'use strict';

// Keeps a single receipt comment per (PR, head sha) so reruns and duplicate
// issue_comment events do not queue the same candidate promotion twice.

const MARKER = 'candidate-promotion-automation:jenkins';

function markerBody({ state, prNumber, sha, correlationId, odsBuildUrl, queueUrl }) {
  const heading = {
    pending: 'Candidate promotion trigger in progress',
    queued: 'Candidate promotion build queued',
    failed: 'Candidate promotion trigger failed',
  }[state];
  return [
    `<!-- ${MARKER} ${state} sha=${sha} -->`,
    `**${heading}** for \`${sha.slice(0, 12)}\``,
    '',
    `- Correlation ID: \`${correlationId}\``,
    `- FBC artifact: \`${odsBuildUrl}\``,
    `- PR: #${prNumber}`,
    queueUrl ? `- Jenkins queue: ${queueUrl}` : '',
    state === 'failed' ? '\nRerun the workflow after fixing the trigger; this comment is updated in place.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function findMarker(comments, sha) {
  return (
    comments.find(
      (comment) => typeof comment.body === 'string' && comment.body.includes(`${MARKER} `) && comment.body.includes(`sha=${sha} `),
    ) || null
  );
}

function markerState(body) {
  const match = String(body || '').match(new RegExp(`${MARKER} (pending|queued|failed) sha=([0-9a-f]{40})`));
  return match ? { state: match[1], sha: match[2] } : null;
}

async function recordMarker({ github, context, core, state }) {
  const { owner, repo } = context.repo;
  const prNumber = Number(process.env.PR_NUMBER);
  const sha = process.env.HEAD_SHA;
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: prNumber,
    per_page: 100,
  });
  const existing = findMarker(comments, sha);
  const body = markerBody({
    state,
    prNumber,
    sha,
    correlationId: process.env.CORRELATION_ID,
    odsBuildUrl: process.env.ODS_BUILD_URL,
    queueUrl: process.env.QUEUE_URL || '',
  });
  if (existing) {
    core.info(`updating receipt comment ${existing.id} -> ${state}`);
    await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  } else {
    core.info(`creating receipt comment -> ${state}`);
    await github.rest.issues.createComment({ owner, repo, issue_number: prNumber, body });
  }
}

/**
 * A `queued` receipt always blocks a retrigger. A `pending` receipt blocks only
 * while it is fresh, so a crashed run cannot wedge the PR forever.
 */
function hasActiveMarker(comments, sha, nowMs = Date.now()) {
  const existing = findMarker(comments, sha);
  if (!existing) return { active: false };
  const parsed = markerState(existing.body);
  if (!parsed) return { active: false };
  if (parsed.state === 'queued') return { active: true, reason: 'candidate promotion already queued for this head sha' };
  if (parsed.state === 'pending') {
    const ageMs = nowMs - new Date(existing.created_at).getTime();
    if (ageMs < 30 * 60 * 1000) return { active: true, reason: 'candidate promotion trigger is already running' };
  }
  return { active: false };
}

module.exports = { MARKER, findMarker, hasActiveMarker, markerBody, markerState, recordMarker };
