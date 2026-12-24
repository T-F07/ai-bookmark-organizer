import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dailyStatus } from '../scripts/daily-status.mjs';

const now = new Date('2026-12-24T17:00:00Z');
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'bookmark-daily-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Synthetic Test');
  git('config', 'user.email', 'synthetic@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', join(cwd, 'no-hooks'));
  mkdirSync(join(cwd, 'docs')); mkdirSync(join(cwd, 'src'));
  let done = 0, log = '# Log\n';
  const records = () => {
    writeFileSync(join(cwd, 'docs/ROADMAP_15D.md'), Array.from({ length: 15 }, (_, i) => `- [${i < done ? 'x' : ' '}] Day ${i + 1}: Work`).join('\n'));
    writeFileSync(join(cwd, 'docs/DEVLOG.md'), log);
  };
  records(); git('add', 'docs'); git('commit', '-m', 'docs: baseline');
  const sync = () => git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  sync();
  const complete = (day, date = '2026-12-24', { source = true, checked = true, logged = true, synced = true } = {}) => {
    if (checked) done = day;
    if (logged) log += `\n## ${date} — Day ${day}：Work\n`;
    records();
    if (source) writeFileSync(join(cwd, 'src/example.ts'), `export const day = ${day};\n`);
    git('add', 'docs', 'src');
    git('commit', '-m', `test: day ${day}`, '-m', `Roadmap-Day: ${String(day).padStart(2, '0')}\n\nDev-Date: ${date}`);
    if (synced) sync();
  };
  return { cwd, git, complete, sync };
}

test('ready returns first unfinished Day and Pacific date, including DST', t => {
  const { cwd } = fixture(t);
  assert.equal(dailyStatus(cwd, now).nextDay, 1);
  assert.equal(dailyStatus(cwd, new Date('2026-12-25T07:30:00Z')).date, '2026-12-24');
  assert.equal(dailyStatus(cwd, new Date('2026-07-01T15:59:00Z')).state, 'BEFORE_START');
  assert.equal(dailyStatus(cwd, new Date('2026-07-01T16:00:00Z')).state, 'READY');
});
test('completed today is idempotent and does not change files or Git state', t => {
  const { cwd, git, complete } = fixture(t); complete(1);
  const head = git('rev-parse', 'HEAD'), status = git('status', '--porcelain');
  const log = readFileSync(join(cwd, 'docs/DEVLOG.md'), 'utf8');
  const first = dailyStatus(cwd, now);
  assert.equal(first.state, 'DONE_TODAY'); assert.equal(first.nextDay, null);
  assert.deepEqual(dailyStatus(cwd, now), first);
  assert.equal(git('rev-parse', 'HEAD'), head); assert.equal(git('status', '--porcelain'), status);
  assert.equal(readFileSync(join(cwd, 'docs/DEVLOG.md'), 'utf8'), log);
});
test('a documentation commit with daily fields does not count as development', t => {
  const { cwd, complete } = fixture(t); complete(1, undefined, { source: false, checked: false });
  const result = dailyStatus(cwd, now);
  assert.equal(result.state, 'READY'); assert.equal(result.completed, 0); assert.deepEqual(result.today, []);
});
for (const options of [{ checked: false }, { logged: false }, { source: false }]) {
  test(`inconsistent records block development: ${JSON.stringify(options)}`, t => {
    const { cwd, complete } = fixture(t); complete(1, undefined, options);
    assert.equal(dailyStatus(cwd, now).state, 'BLOCKED');
  });
}
test('untracked and tracked changes are preserved and block advancement', t => {
  const { cwd } = fixture(t);
  writeFileSync(join(cwd, 'user.txt'), 'preserve me');
  assert.equal(dailyStatus(cwd, now).state, 'BLOCKED');
  assert.equal(readFileSync(join(cwd, 'user.txt'), 'utf8'), 'preserve me');
  rmSync(join(cwd, 'user.txt'));
  writeFileSync(join(cwd, 'docs/DEVLOG.md'), 'user edit');
  assert.equal(dailyStatus(cwd, now).dirty, true);
  assert.equal(readFileSync(join(cwd, 'docs/DEVLOG.md'), 'utf8'), 'user edit');
});
test('unpublished valid work requires synchronization before further development', t => {
  const { cwd, complete, sync } = fixture(t); complete(1, '2026-12-23', { synced: false });
  assert.equal(dailyStatus(cwd, now).state, 'SYNC_REQUIRED');
  assert.equal(dailyStatus(cwd, now).nextDay, null);
  sync(); assert.equal(dailyStatus(cwd, now).nextDay, 2);
});
test('missing or divergent cached remote blocks and never fetches or pushes', t => {
  const { cwd, git, complete } = fixture(t);
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(dailyStatus(cwd, now).state, 'BLOCKED');
  complete(1); const remote = git('rev-parse', 'HEAD');
  git('checkout', '-b', 'local', 'HEAD~1');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src/local.ts'), 'export {};'); git('add', 'src'); git('commit', '-m', 'test: local');
  assert.equal(dailyStatus(cwd, now).state, 'BLOCKED');
  assert.equal(git('rev-parse', 'origin/main'), remote);
});
test('15 complete Days stop even when the last Day is today', t => {
  const { cwd, complete } = fixture(t);
  for (let day = 1; day <= 15; day++) complete(day, `2026-12-${String(day + 9).padStart(2, '0')}`);
  const result = dailyStatus(cwd, now);
  assert.equal(result.state, 'COMPLETE'); assert.equal(result.completed, 15); assert.equal(result.nextDay, null);
});
test('non-repository execution fails without creating a project', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'bookmark-missing-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.throws(() => dailyStatus(cwd, now));
});
test('duplicate development for a Day is blocked', t => {
  const { cwd, complete, git, sync } = fixture(t); complete(1);
  writeFileSync(join(cwd, 'src/duplicate.ts'), 'export {};');
  git('add', 'src'); git('commit', '-m', 'test: duplicate', '-m', 'Roadmap-Day: 01\nDev-Date: 2026-12-24'); sync();
  const result = dailyStatus(cwd, now);
  assert.equal(result.state, 'BLOCKED');
  assert.ok(result.issues.some(issue => issue.includes('duplicate')));
});
test('skipped and malformed roadmap Days block even with clean files', t => {
  const { cwd, git, sync } = fixture(t);
  const path = join(cwd, 'docs/ROADMAP_15D.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace('[ ] Day 2', '[x] Day 2').replace('Day 15:', 'Day 16:'));
  git('add', 'docs'); git('commit', '-m', 'docs: inconsistent roadmap'); sync();
  const result = dailyStatus(cwd, now);
  assert.equal(result.state, 'BLOCKED');
  assert.ok(result.issues.some(issue => issue.includes('order')));
  assert.ok(result.issues.some(issue => issue.includes('unfinished')));
});
test('missing daily field on a substantive commit blocks', t => {
  const { cwd, git, sync } = fixture(t);
  writeFileSync(join(cwd, 'src/partial.ts'), 'export {};'); git('add', 'src');
  git('commit', '-m', 'test: partial fields', '-m', 'Roadmap-Day: 01'); sync();
  assert.ok(dailyStatus(cwd, now).issues.some(issue => issue.includes('Invalid daily fields')));
});
test('Dev-Date must agree with the DEVLOG date', t => {
  const { cwd, complete, git, sync } = fixture(t); complete(1);
  git('commit', '--amend', '-m', 'test: wrong date', '-m', 'Roadmap-Day: 01\nDev-Date: 2026-12-23'); sync();
  assert.equal(dailyStatus(cwd, now).state, 'BLOCKED');
});
test('CLI and nested directory invocation report status without writing', t => {
  const { cwd, git } = fixture(t);
  const script = fileURLToPath(new URL('../scripts/daily-status.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [script], { cwd: join(cwd, 'docs'), encoding: 'utf8' });
  assert.ok(['READY', 'BEFORE_START'].includes(JSON.parse(output).state));
  assert.equal(git('status', '--porcelain'), '');
});
