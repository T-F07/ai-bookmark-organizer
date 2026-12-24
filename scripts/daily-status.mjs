import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const timeZone = 'America/Los_Angeles';
export function dailyStatus(cwd = process.cwd(), now = new Date()) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const root = git('rev-parse', '--show-toplevel');
  cwd = root;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(p => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const roadmap = readFileSync(resolve(root, 'docs/ROADMAP_15D.md'), 'utf8');
  const devlog = readFileSync(resolve(root, 'docs/DEVLOG.md'), 'utf8');
  const days = [...roadmap.matchAll(/^- \[([ xX])\] Day (\d+):/gm)].map(m => ({ day: Number(m[2]), done: m[1] !== ' ' }));
  const issues = [];
  if (days.length !== 15 || days.some((d, i) => d.day !== i + 1)) issues.push('Roadmap must contain Days 1–15 exactly once in order.');
  let gap = false;
  for (const d of days) {
    if (!d.done) gap = true;
    else if (gap) issues.push(`Day ${d.day} is checked after an unfinished Day.`);
  }
  const dirty = Boolean(git('status', '--porcelain', '--untracked-files=normal'));
  if (dirty) issues.push('Working tree has changes; preserve and review them.');
  const evidence = [];
  // Read complete messages: historical commits separate these footer fields with blank lines.
  for (const sha of git('rev-list', 'HEAD').split('\n').filter(Boolean)) {
    const message = git('show', '-s', '--format=%B', sha);
    const dayFields = [...message.matchAll(/^Roadmap-Day: (\d{1,2})\s*$/gm)];
    const dateFields = [...message.matchAll(/^Dev-Date: (\d{4}-\d{2}-\d{2})\s*$/gm)];
    if (!dayFields.length && !dateFields.length) continue;
    const files = git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', sha).split('\n');
    if (!files.some(f => /^(src\/.*\.(ts|js)|scripts\/.*\.mjs|tests\/.*\.(mjs|ts|js))$/.test(f))) continue;
    if (dayFields.length !== 1 || dateFields.length !== 1) {
      issues.push(`Invalid daily fields on ${sha}.`);
      continue;
    }
    const day = Number(dayFields[0][1]), devDate = dateFields[0][1];
    const d = days.find(d => d.day === day);
    if (!d?.done || !new RegExp(`^## ${devDate} .+ Day ${day}[：:]`, 'm').test(devlog)) {
      issues.push(`Day ${day} commit, checkbox and dated DEVLOG disagree.`);
    }
    evidence.push({ day, date: devDate, sha });
  }
  for (const d of days.filter(d => d.done)) {
    if (!evidence.some(e => e.day === d.day)) issues.push(`Day ${d.day} has no substantive daily commit.`);
  }
  for (const d of days) {
    if (evidence.filter(e => e.day === d.day).length > 1) issues.push(`Day ${d.day} has duplicate development commits.`);
  }
  const today = evidence.filter(e => e.date === date);
  if (today.length > 1) issues.push('Multiple daily development commits on the same date.');
  const head = git('rev-parse', 'HEAD');
  let originMain = null, ahead = [], behind = [];
  try {
    originMain = git('rev-parse', '--verify', 'refs/remotes/origin/main');
    ahead = git('rev-list', 'origin/main..HEAD').split('\n').filter(Boolean);
    behind = git('rev-list', 'HEAD..origin/main').split('\n').filter(Boolean);
    if (behind.length) issues.push('Local HEAD is behind or diverged from cached origin/main.');
  } catch {
    issues.push('Cached origin/main is missing; independently verify remote synchronization.');
  }
  const allComplete = days.length === 15 && days.every(d => d.done);
  const state = issues.length ? 'BLOCKED' : ahead.length ? 'SYNC_REQUIRED' : allComplete ? 'COMPLETE' : today.length ? 'DONE_TODAY' : Number(parts.hour) < 9 ? 'BEFORE_START' : 'READY';
  return { state, date, timeZone, nextDay: state === 'READY' ? days.find(d => !d.done)?.day : null,
    completed: days.filter(d => d.done).length, dirty, today, issues,
    synchronization: { head, originMain, ahead: ahead.length, behind: behind.length, cachedOnly: true } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = dailyStatus();
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.state === 'BLOCKED' ? 1 : 0;
  } catch (error) {
    console.error(JSON.stringify({ state: 'BLOCKED', error: error.message }));
    process.exitCode = 1;
  }
}
