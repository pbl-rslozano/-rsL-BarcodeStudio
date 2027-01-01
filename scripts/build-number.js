/**
 * The build number only ever goes up.
 *
 * build.json holds the last build: { "build": 47, "date": "20261226" }.
 *  - Every build takes the next number, even when an earlier one failed.
 *  - In a git checkout, the numbers on all known branches count too, so two
 *    branches cannot hand out the same number (run "git fetch" first).
 *  - A missing or damaged build.json stops the build instead of restarting at 1.
 *  - The date never goes back, even when the computer's clock is wrong.
 *  - RSL_KEEP_BUILD=1 rebuilds the committed number, so that the build machines
 *    for each platform make the same build. Nothing else may use it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function parse(text, where) {
  let raw;
  try { raw = JSON.parse(text); } catch { raw = null; }
  if (!raw || !Number.isSafeInteger(raw.build) || raw.build < 1) {
    throw new Error(`${where} does not hold a build number. Restore it from the last release; do not start again at 1.`);
  }
  return { build: raw.build, date: /^\d{8}$/.test(raw.date) ? raw.date : '00000000' };
}

/** build.json of every branch git knows about; empty outside a git checkout. */
function branchBuilds(root) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  let refs;
  try {
    if (fs.realpathSync(git('rev-parse', '--show-toplevel').trim()) !== fs.realpathSync(root)) return [];
    refs = git('for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes').split('\n').filter(Boolean);
  } catch { return []; }
  return [...new Set(refs)].flatMap((ref) => {
    try { return [parse(git('show', `${ref}:build.json`), ref)]; } catch { return []; } // branch without an app build
  });
}

function nextBuild(root, now = new Date(), wantedDate = process.env.RSL_BUILD_DATE) {
  const file = path.join(root, 'build.json');
  const last = parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', 'build.json');
  if (process.env.RSL_KEEP_BUILD === '1' && last.date !== '00000000') return { build: last.build, ymd: last.date, builtAt: now.toISOString() };
  const known = [last, ...branchBuilds(root)];
  const build = Math.max(...known.map((k) => k.build)) + 1;
  const lastDate = known.map((k) => k.date).sort().pop();
  const builtAt = now.toISOString();
  if (wantedDate && !/^\d{8}$/.test(wantedDate)) throw new Error('RSL_BUILD_DATE must be YYYYMMDD.');
  if (wantedDate && wantedDate < lastDate) throw new Error(`RSL_BUILD_DATE ${wantedDate} is before the last build (${lastDate}).`);
  const today = wantedDate || builtAt.slice(0, 10).replace(/-/g, '');
  const ymd = today < lastDate ? lastDate : today;
  fs.writeFileSync(file, JSON.stringify({ build, date: ymd }, null, 2) + '\n');
  return { build, ymd, builtAt };
}

module.exports = { nextBuild };
