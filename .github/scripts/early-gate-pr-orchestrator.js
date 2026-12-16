'use strict';

// Orchestrates the RHDS promotion PR (dev -> main) and the early-gate trigger.
// Called from .github/workflows/early-gate-dev-main.yml through actions/github-script.

const {
  GATE_BOT_LOGIN,
  GATE_TRIGGER_COMMENT,
  isGateTriggerComment,
  parseEarlyGateComment,
} = require('./early-gate-artifact');

const PR_MARKER = '<!-- candidate-promotion-automation:dev-main-pr -->';
const TRIGGER_MARKER_PREFIX = '<!-- candidate-promotion-automation:gate-trigger';

function boolEnv(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return String(raw).toLowerCase() === 'true';
}

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Pure decision function so the branch/gate rules stay readable and testable.
 * Returns { action, reason } where action is one of:
 *   refuse | noop | trigger | create-and-trigger
 */
/**
 * The compare API counts commits, not content. A branch that receives
 * cherry-picked copies of commits already on the target reports ahead_by > 0
 * with an identical tree, and files is [] in that case. A large diff is
 * truncated rather than emptied, so only an empty array means "identical".
 */
function compareHasContent(compare) {
  return !Array.isArray(compare.data.files) || compare.data.files.length > 0;
}

function decide(state) {
  const {
    aheadBy = 0,
    behindBy = 0,
    contentChanged = true,
    prExists = false,
    successForHead = false,
    failureForHead = false,
    gateInFlight = false,
    force = false,
    dryRun = false,
    syncDevFromMain = false,
    source = 'dev',
    target = 'main',
  } = state;

  if (!contentChanged) {
    return {
      action: 'noop',
      reason:
        aheadBy > 0
          ? `${source} is ${aheadBy} commit(s) ahead of ${target} but the trees are identical; ` +
            'the same changes are already on the target under different commits'
          : `${source} and ${target} have identical trees`,
    };
  }
  if (behindBy > 0 && !syncDevFromMain) {
    return {
      action: 'refuse',
      reason:
        `${source} is ${behindBy} commit(s) behind ${target}; merge ${target} into ${source} first ` +
        'or rerun with sync_dev_from_main=true',
    };
  }
  if (aheadBy === 0) {
    return { action: 'noop', reason: `${source} has no commits that are not already on ${target}` };
  }
  if (successForHead && !force) {
    return { action: 'noop', reason: 'early gate already passed for the current head sha' };
  }
  if (gateInFlight && !force) {
    return { action: 'noop', reason: 'an early-gate run is already in progress for this PR' };
  }
  if (dryRun) {
    return {
      action: 'noop',
      reason: prExists
        ? 'dry run: would wait for Konflux PR builds and post the gate trigger'
        : 'dry run: would create the promotion PR, wait for Konflux PR builds and post the gate trigger',
    };
  }
  if (!prExists) return { action: 'create-and-trigger', reason: 'creating the promotion PR and triggering the gate' };
  if (failureForHead) return { action: 'trigger', reason: 'previous gate run failed for this head; retrying' };
  return { action: 'trigger', reason: 'promotion PR exists; triggering the gate' };
}

function isBotGateComment(comment) {
  return Boolean(comment.user && comment.user.login === GATE_BOT_LOGIN);
}

async function listAllComments(github, owner, repo, issueNumber) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  return comments.slice(-400);
}

function summarizeGate(comments, headSha) {
  const botComments = comments.filter(isBotGateComment);
  const completed = botComments
    .map((comment) => ({ comment, parsed: parseEarlyGateComment(comment.body) }))
    .filter((entry) => entry.parsed.present);
  const latest = completed.length > 0 ? completed[completed.length - 1] : null;
  const successForHead = completed.some(
    (entry) => entry.parsed.kind === 'success' && entry.parsed.gateCommit === headSha,
  );
  const failureForHead = completed.some(
    (entry) => entry.parsed.kind === 'failure' && entry.parsed.gateCommit === headSha,
  );
  const triggers = comments.filter((comment) => isGateTriggerComment(comment.body));
  const lastTrigger = triggers.length > 0 ? triggers[triggers.length - 1] : null;
  const gateInFlight = Boolean(
    lastTrigger && (!latest || new Date(lastTrigger.created_at) > new Date(latest.comment.created_at)),
  );
  return { successForHead, failureForHead, gateInFlight, lastTrigger, latest };
}

async function ensureLabel(github, owner, repo, name, color, description) {
  try {
    await github.rest.issues.getLabel({ owner, repo, name });
  } catch (error) {
    if (error.status !== 404) throw error;
    await github.rest.issues.createLabel({ owner, repo, name, color, description });
  }
}

async function waitForKonfluxChecks({ github, owner, repo, sha, core }) {
  const pattern = process.env.KONFLUX_CHECK_PATTERN || 'konflux';
  const timeoutMs = intEnv('KONFLUX_WAIT_MINUTES', 60) * 60 * 1000;
  const graceMs = intEnv('KONFLUX_GRACE_MINUTES', 15) * 60 * 1000;
  const regex = new RegExp(pattern, 'i');
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  let lastSignature = '';

  while (Date.now() < deadline) {
    const checks = await github.paginate(github.rest.checks.listForRef, {
      owner,
      repo,
      ref: sha,
      filter: 'latest',
      per_page: 100,
    });
    const matching = checks.filter((check) => regex.test(check.name));

    if (matching.length === 0) {
      if (Date.now() - started > graceMs) {
        return {
          ok: false,
          reason:
            `no check runs matching /${pattern}/i appeared within ` +
            `${Math.round(graceMs / 60000)}m; set the KONFLUX_CHECK_PATTERN repository variable`,
        };
      }
      core.info(`waiting for Konflux checks on ${sha.slice(0, 12)} (none yet)`);
    } else {
      const pending = matching.filter((check) => check.status !== 'completed');
      const failed = matching.filter(
        (check) =>
          check.status === 'completed' && !['success', 'neutral', 'skipped'].includes(check.conclusion),
      );
      const signature = `${matching.length}/${pending.length}/${failed.length}`;
      if (signature !== lastSignature) {
        core.info(
          `Konflux checks on ${sha.slice(0, 12)}: ${matching.length} total, ` +
            `${pending.length} pending, ${failed.length} not successful`,
        );
        lastSignature = signature;
      }
      if (failed.length > 0) {
        return {
          ok: false,
          reason: `Konflux PR builds failed: ${failed.map((check) => check.name).join(', ')}`,
        };
      }
      if (pending.length === 0) return { ok: true, reason: `${matching.length} Konflux checks green` };
    }
    await new Promise((resolve) => setTimeout(resolve, 60000));
  }
  return { ok: false, reason: `timed out after ${Math.round(timeoutMs / 60000)}m waiting for Konflux PR builds` };
}

// PaC may ignore comments from actors it does not consider collaborators. When
// it accepts the comment it creates a PipelineRun check run for the head sha, so
// a short poll gives a definitive answer without waiting for the whole gate.
async function verifyGateAccepted({ github, owner, repo, sha, notBefore, core }) {
  const deadline = Date.now() + 5 * 60 * 1000;
  const threshold = new Date(new Date(notBefore).getTime() - 2 * 60 * 1000);
  while (Date.now() < deadline) {
    const checks = await github.paginate(github.rest.checks.listForRef, {
      owner,
      repo,
      ref: sha,
      filter: 'latest',
      per_page: 100,
    });
    const gate = checks.find(
      (check) =>
        /early-gate/i.test(check.name) &&
        (!check.started_at || new Date(check.started_at) >= threshold),
    );
    if (gate) return { ok: true, name: gate.name, url: gate.html_url || '' };
    await new Promise((resolve) => setTimeout(resolve, 30000));
  }
  return { ok: false };
}

async function run({ github, context, core, commentGithub }) {
  const { owner, repo } = context.repo;
  const source = process.env.PROMOTION_SOURCE_BRANCH || 'dev';
  const target = process.env.PROMOTION_TARGET_BRANCH || 'main';
  const label = process.env.EARLY_GATE_LABEL || 'early-gate';
  // Scheduled runs have no inputs and must promote for real; manual dispatches
  // default to a dry run, and pull-request runs are always dry so a PR test
  // cannot create a promotion PR or comment.
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  // PROMOTION_ALLOW_PR_WRITES is a smoke-test switch. It lets a pull_request
  // run perform real writes so the PR-creation path can be exercised before the
  // workflow reaches the default branch. It must stay unset in normal use; the
  // repository variable is expected to be removed once the smoke test passes.
  const allowPrWrites = eventName === 'pull_request' && boolEnv('PROMOTION_ALLOW_PR_WRITES', false);
  const dryRun =
    eventName === 'schedule' ? false : eventName === 'pull_request' ? !allowPrWrites : boolEnv('INPUT_DRY_RUN', true);
  if (allowPrWrites) {
    core.warning('PROMOTION_ALLOW_PR_WRITES is set: this pull_request run will create and comment on real PRs');
  }
  const force = boolEnv('INPUT_FORCE', false);
  const syncDevFromMain = boolEnv('INPUT_SYNC_DEV_FROM_MAIN', false);

  const compare = await github.rest.repos.compareCommits({ owner, repo, base: target, head: source });
  let aheadBy = compare.data.ahead_by;
  let behindBy = compare.data.behind_by;
  let contentChanged = compareHasContent(compare);
  core.info(
    `${source} vs ${target}: ahead_by=${aheadBy} behind_by=${behindBy} content_changed=${contentChanged}`,
  );

  const openPrs = await github.paginate(github.rest.pulls.list, {
    owner,
    repo,
    state: 'open',
    base: target,
    head: `${owner}:${source}`,
    per_page: 100,
  });
  let pr = openPrs.find((candidate) => candidate.head.ref === source) || null;

  if (behindBy > 0 && syncDevFromMain && !dryRun) {
    core.info(`merging ${target} into ${source} before promoting`);
    const merge = await github.rest.repos.merge({
      owner,
      repo,
      base: source,
      head: target,
      commit_message: `Merge ${target} into ${source} before promotion`,
    });
    if (![200, 201].includes(merge.status)) {
      throw new Error(`merge ${target} -> ${source} did not apply cleanly (status ${merge.status})`);
    }
    const refreshed = await github.rest.repos.compareCommits({ owner, repo, base: target, head: source });
    aheadBy = refreshed.data.ahead_by;
    behindBy = refreshed.data.behind_by;
    contentChanged = compareHasContent(refreshed);
  }

  const ref = await github.rest.git.getRef({ owner, repo, ref: `heads/${source}` });
  const headSha = ref.data.object.sha;

  // A dry run still proves the App installation can read every resource the
  // live path needs: contents (compare and ref above), pull requests (list
  // above), issues (labels) and checks. A missing permission fails here rather
  // than on the first live promotion.
  if (dryRun) {
    await github.rest.issues.listLabelsForRepo({ owner, repo, per_page: 1 });
    await github.rest.checks.listForRef({ owner, repo, ref: headSha, per_page: 1 });
    core.info('dry-run probe: contents, pull requests, issues and checks are readable');
  }

  const comments = pr ? await listAllComments(github, owner, repo, pr.number) : [];
  const gate = summarizeGate(comments, headSha);
  const verdict = decide({
    aheadBy,
    behindBy,
    contentChanged,
    prExists: Boolean(pr),
    successForHead: gate.successForHead,
    failureForHead: gate.failureForHead,
    gateInFlight: gate.gateInFlight,
    force,
    dryRun,
    syncDevFromMain,
    source,
    target,
  });
  core.info(`decision: ${verdict.action} — ${verdict.reason}`);
  core.setOutput('action', verdict.action);
  core.setOutput('head_sha', headSha);

  if (verdict.action === 'refuse') {
    // A pull-request smoke test cannot fix repository state the PR author does
    // not control (for example dev lagging main), so it reports the refusal
    // without failing the check. Live schedule and dispatch runs still fail.
    if (eventName !== 'pull_request') {
      core.setFailed(verdict.reason);
      return { verdict, headSha, pr };
    }
    core.warning(verdict.reason);
  }
  if (verdict.action === 'refuse' || verdict.action === 'noop') {
    if (pr) {
      core.setOutput('pr_number', String(pr.number));
      core.setOutput('pr_url', pr.html_url);
    }
    await core.summary
      .addHeading('Early gate — dev → main', 2)
      .addRaw(`**Action:** ${verdict.action}\n\n**Reason:** ${verdict.reason}\n`, true)
      .write();
    return { verdict, headSha, pr };
  }

  if (!pr) {
    const created = await github.rest.pulls.create({
      owner,
      repo,
      base: target,
      head: source,
      title: process.env.PR_TITLE || `Promote ${source} to ${target}`,
      body: [
        PR_MARKER,
        `Automated promotion PR: \`${source}\` → \`${target}\`.`,
        '',
        'Tracking: RHAI-151893 · RHAI-151895',
        '',
        'The promoter workflow waits for this PR’s Konflux builds, then posts `/early-gate-build`.',
        'The resulting FBC fragment digest feeds `components/dashboard/candidate-promotion`.',
      ].join('\n'),
    });
    pr = created.data;
    core.info(`created PR #${pr.number}`);
  }

  await ensureLabel(github, owner, repo, label, '1D76DB', 'Early-gate build required before promotion');
  await github.rest.issues.addLabels({ owner, repo, issue_number: pr.number, labels: [label] });

  const konflux = await waitForKonfluxChecks({ github, owner, repo, sha: headSha, core });
  if (!konflux.ok) {
    core.setFailed(konflux.reason);
    return { verdict, headSha, pr };
  }
  core.info(konflux.reason);

  const body = [
    GATE_TRIGGER_COMMENT,
    '',
    `${TRIGGER_MARKER_PREFIX} pr=${pr.number} sha=${headSha} -->`,
  ].join('\n');
  // The app bot is not a repository collaborator, so Pipelines-as-Code may
  // ignore its slash command. PROMOTION_GATE_TOKEN lets the comment come from
  // a collaborator identity while every other write uses the App token.
  const gateClient = commentGithub || github;
  const comment = await gateClient.rest.issues.createComment({ owner, repo, issue_number: pr.number, body });

  const accepted = await verifyGateAccepted({
    github,
    owner,
    repo,
    sha: headSha,
    notBefore: comment.data.created_at,
    core,
  });
  if (!accepted.ok) {
    core.warning(
      'No early-gate check run appeared within 5m. PaC may have ignored the comment because ' +
        'the token is not a collaborator. Set the PROMOTION_GATE_TOKEN secret to a user PAT with write access.',
    );
  }

  core.setOutput('pr_number', String(pr.number));
  core.setOutput('pr_url', pr.html_url);
  core.setOutput('trigger_comment_url', comment.data.html_url);
  await core.summary
    .addHeading('Early gate triggered — dev → main', 2)
    .addTable([
      [
        { data: 'Field', header: true },
        { data: 'Value', header: true },
      ],
      ['PR', `[#${pr.number}](${pr.html_url})`],
      ['Head sha', `\`${headSha}\``],
      ['Konflux', konflux.reason],
      ['Trigger', `[comment](${comment.data.html_url})`],
      ['PaC accepted', accepted.ok ? `yes (${accepted.name})` : 'not observed — verify PipelinesAsCode'],
    ])
    .write();

  return { verdict, headSha, pr, comment };
}

module.exports = { PR_MARKER, TRIGGER_MARKER_PREFIX, decide, run, summarizeGate };
