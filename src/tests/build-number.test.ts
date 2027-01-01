import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { nextBuild } = require('../../scripts/build-number') as {
  nextBuild(root: string, now?: Date, wantedDate?: string): { build: number; ymd: string };
};

delete process.env.RSL_KEEP_BUILD; // the build machines set it
const day = (d: string) => new Date(`${d}T10:00:00Z`);
const folder = (json?: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-build-'));
  if (json !== undefined) fs.writeFileSync(path.join(dir, 'build.json'), json);
  return dir;
};

test('build number: two builds on one day get different, rising numbers', () => {
  const dir = folder('{"build":46}');
  const a = nextBuild(dir, day('2026-12-26'), '');
  const b = nextBuild(dir, day('2026-12-26'), '');
  assert.deepEqual([a.build, b.build, a.ymd, b.ymd], [47, 48, '20261226', '20261226']);
});

test('build number: a clock set back does not take the date back', () => {
  const dir = folder('{"build":47,"date":"20261226"}');
  assert.equal(nextBuild(dir, day('2025-01-01'), '').ymd, '20261226');
  assert.throws(() => nextBuild(dir, day('2026-12-27'), '20261201'), /before the last build/);
});

test('build number: a missing or damaged build.json stops the build', () => {
  assert.throws(() => nextBuild(folder(), day('2026-12-26'), ''), /does not hold a build number/);
  assert.throws(() => nextBuild(folder('{}'), day('2026-12-26'), ''), /does not hold a build number/);
  assert.throws(() => nextBuild(folder('oops'), day('2026-12-26'), ''), /does not hold a build number/);
});

test('build number: a higher number on another branch is not reused', () => {
  const dir = folder('{"build":60,"date":"20261230"}');
  const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore' });
  git('init', '-b', 'other');
  git('add', '.');
  git('commit', '-m', 'x');
  git('checkout', '-b', 'mine');
  fs.writeFileSync(path.join(dir, 'build.json'), '{"build":47,"date":"20261226"}');
  const n = nextBuild(dir, day('2026-12-26'), '');
  assert.deepEqual([n.build, n.ymd], [61, '20261230']);
});
